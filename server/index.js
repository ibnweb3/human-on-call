// Serves the web app, relays WebRTC signaling and pushes live call state.
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import { CallDesk, receiptFrom } from './call-desk.js';
import { openHistory } from './history.js';
import { setup } from './setup.js';
import { escrow, explorer, usdcBalance } from './stellar.js';
import { mountEscalation, supportBot, SUMMON_FEE } from './x402-escalation.js';

console.log('Checking testnet accounts and contract (the first run takes about a minute)');
const env = await setup((m) => console.log(`- ${m}`));
const PORT = Number(env.PORT) || 3000;
const chain = escrow(env);
const history = openHistory(chain.contractId);

const app = express();
const http = createServer(app);
// Only pages served by this server may connect, so other websites cannot start calls.
const wss = new WebSocketServer({
  server: http,
  path: '/ws',
  maxPayload: 512 * 1024,
  verifyClient: ({ origin, req }) => !origin || new URL(origin).host === req.headers.host,
});

const broadcast = (message) => {
  const text = JSON.stringify(message);
  wss.clients.forEach((c) => c.readyState === c.OPEN && c.send(text));
};

const desk = new CallDesk({
  chain,
  save: (row) => {
    history.upsert(row);
    if (treasury) broadcast({ type: 'TREASURY', treasury: treasury = { ...treasury, calls: history.rows() } });
  },
  notify: (event, state) => {
    broadcast({ type: event, state });
    if (['CALL_ACCEPTED', 'CALL_SETTLED', 'CALL_DISPUTED', 'INCOMING_CALL'].includes(event)) pushTreasury();
  },
});

let treasury = null;
async function pushTreasury() {
  try {
    const [balance, expertBalance, support, bot] = await Promise.all([
      usdcBalance(chain.address.treasury), usdcBalance(chain.address.david),
      chain.getLimit('support'), chain.getLimit('bot'),
    ]);
    treasury = { balance, expertBalance, limits: { support, bot }, calls: history.rows() };
    broadcast({ type: 'TREASURY', treasury });
  } catch (e) {
    console.error('Could not read the treasury:', e.message);
  }
}

mountEscalation(app, { desk, payTo: chain.address.david });
const runBot = supportBot({ secret: env.BOT_SECRET, endpoint: `http://127.0.0.1:${PORT}/api/ai-escalate` });

app.use(express.static(fileURLToPath(new URL('../web', import.meta.url))));

// Which browser holds each end of the audio call. Signaling goes only to that browser.
const audioEnd = { customer: null, expert: null };

// Demo roles: this local app has no login, so a browser may act as either person.
const actions = {
  async escalate(ws) { audioEnd.customer = ws; await desk.escalate('support'); },
  async askBot(ws) { audioEnd.customer = ws; await runBot(); },
  async accept(ws) { audioEnd.expert = ws; await desk.accept(); },
  async decline() { desk.cancel('CALL_DECLINED'); },
  async cancel() { desk.cancel(); },
  async end(_ws, { role }) { await desk.end(role); },
  async say(_ws, { role, text, photo }) { desk.say(role, { text, photo }); },
  async approve() { desk.approve(); },
  async dispute() { await desk.dispute(); },
  async reset() { desk.reset(); },
  async setCap(_ws, { cap }) {
    const value = Number(cap);
    if (!(value >= 0 && value <= 500)) throw new Error('Enter a cap between $0 and $500.');
    const { maxRate } = await chain.getLimit('support');
    const { hash } = await chain.setLimit('support', value, maxRate);
    broadcast({ type: 'CAP_CHANGED', cap: value, tx: hash });
    await pushTreasury();
  },
};

wss.on('connection', (ws) => {
  ws.send(JSON.stringify({
    type: 'HELLO',
    state: desk.state(),
    treasury,
    config: { contractId: chain.contractId, summonFee: SUMMON_FEE, explorer: explorer.tx(''), contractUrl: explorer.contract(chain.contractId) },
  }));
  ws.on('message', async (raw) => {
    let message;
    try { message = JSON.parse(raw); } catch { return; }
    if (message?.type === 'rtc') {
      const target = Object.hasOwn(audioEnd, message.to) ? audioEnd[message.to] : null;
      if (target?.readyState === ws.OPEN) target.send(JSON.stringify(message));
      return;
    }
    if (!Object.hasOwn(actions, message?.type)) return;
    try {
      await actions[message.type](ws, message);
    } catch (e) {
      ws.send(JSON.stringify({ type: 'ACTION_FAILED', action: message.type, error: e.message }));
    }
  });
  ws.on('close', () => {
    for (const role of ['customer', 'expert']) if (audioEnd[role] === ws) audioEnd[role] = null;
  });
});

/** If the server stopped mid-call, finish that call once its time limit has passed. */
async function recoverOpenCalls() {
  for (const { callId } of history.rows().filter((r) => r.status === 'active')) {
    if (desk.call.callId === callId) continue;
    try {
      const { hash, closedAt } = await chain.claimTimeout(callId);
      history.upsert({ callId, status: 'settled', endTx: hash, settledAt: closedAt, ...receiptFrom(await chain.getCall(callId)) });
      await pushTreasury();
    } catch (e) {
      if (e.code === 10) history.upsert({ callId, status: 'settled', ...receiptFrom(await chain.getCall(callId)) });
      else if (e.code === 11) setTimeout(recoverOpenCalls, 30_000).unref();
      else console.error(`Could not settle call ${callId}:`, e.message);
    }
  }
}

await pushTreasury();
http.listen(PORT, () => console.log(`\nHuman on Call is running: http://localhost:${PORT}\n`));
recoverOpenCalls();
