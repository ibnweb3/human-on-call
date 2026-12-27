// Serves the widget and the web app, and connects each browser to the right company's space.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import { inData } from './files.js';
import { openKits } from './kits.js';
import { setup } from './setup.js';
import { openSpaces } from './spaces.js';
import { mountEscalation } from './x402-escalation.js';

console.log('Checking testnet accounts and contract (the first run takes about a minute)');
const env = await setup((m) => console.log(`- ${m}`));
const PORT = Number(env.PORT) || 3000;
const WEB = fileURLToPath(new URL('../web', import.meta.url));
const sample = JSON.parse(readFileSync(new URL('../company.json', import.meta.url), 'utf8'));
const tickets = new Map(); // one-time handover ids
const kits = openKits(env, inData(env.CONTRACT_ID, 'kits.json'));
const spaces = openSpaces({
  folder: env.CONTRACT_ID, env, sample, kits, tickets, endpoint: `http://127.0.0.1:${PORT}/api/ai-escalate`,
});

const app = express();
const http = createServer(app);
// Only pages served by this server may connect. Other websites go through the widget's frame.
const wss = new WebSocketServer({
  server: http,
  path: '/ws',
  maxPayload: 512 * 1024,
  verifyClient: ({ origin, req }) => !origin || new URL(origin).host === req.headers.host,
});

// The widget may be framed by other websites (all of them, or only ALLOWED_SITES).
// Every other page may not, so nobody can disguise the specialist's buttons.
app.use((req, res, next) => {
  const sites = req.path === '/widget' ? (env.ALLOWED_SITES || '*') : '';
  res.setHeader('Content-Security-Policy', `frame-ancestors 'self' ${sites}`.trim());
  next();
});
mountEscalation(app, { tickets });

/** The one line companies paste. The button's text and colour are filled in here, so changing them never needs a new line. */
const widget = readFileSync(`${WEB}/widget.js`, 'utf8');
app.get('/widget.js', (req, res) => {
  const { c } = req.query;
  res.type('js').set({ 'Cache-Control': 'no-cache', 'Cross-Origin-Resource-Policy': 'cross-origin' });
  if (c === undefined) return res.send(widget); // our own sample page
  const space = spaces.get(String(c));
  if (!space) return res.send('console.warn("Human on Call: this line has an unknown ID. Copy it again from your setup page.");');
  try {
    const { host } = new URL(req.headers.referer);
    if (host !== req.headers.host) space.seen(host);
  } catch { /* the site hides where it is, which is fine */ }
  res.send(widget.replace('const SPACE = {};', () => `const SPACE = ${JSON.stringify(space.button()).replaceAll('<', '\\u003c')};`));
});
app.get('/health', (_req, res) => res.json({ ok: true }));
app.get('/widget', (_req, res) => res.sendFile('index.html', { root: WEB }));
app.use(express.static(WEB));

const send = (ws, message) => ws.send(JSON.stringify(message));

function join(ws, message) {
  let space = spaces.get(message.c);
  let keys;
  if (!space) {
    // Someone's own browser gets a new space. A line or a link with a wrong ID gets an answer instead.
    if (message.c && !message.own) return send(ws, { type: 'UNKNOWN_SPACE' });
    ({ space, keys } = spaces.create());
    send(ws, { type: 'SPACE', keys });
  }
  if (ws.space && ws.space !== space) ws.space.leave(ws);
  ws.space = space;
  space.join(ws, keys ? { ...message, key: ['company', 'setup'].includes(message.view) ? keys.owner : keys.staff } : message);
}

wss.on('connection', (ws) => {
  ws.on('message', async (raw) => {
    let message;
    try { message = JSON.parse(raw); } catch { return; }
    if (typeof message?.type !== 'string') return;
    try {
      if (message.type === 'join') join(ws, message);
      else await ws.space?.handle(ws, message);
    } catch (e) {
      if (ws.readyState === ws.OPEN) send(ws, { type: 'ACTION_FAILED', action: message.type, error: e.message });
    }
  });
  ws.on('close', () => ws.space?.leave(ws));
});

http.listen(PORT, () => console.log(`\nHuman on Call is running: http://localhost:${PORT}\n`));
kits.keepReady();
