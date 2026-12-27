// Runs the app on a computer with Node: npm run dev.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import { openApp } from './app.js';
import { setup } from './setup.js';

console.log('Checking testnet accounts and contract (the first run takes about a minute)');
const env = await setup((m) => console.log(`- ${m}`));
const PORT = Number(env.PORT) || 3000;
const WEB = fileURLToPath(new URL('../web', import.meta.url));
const { app, connect, keepReady } = openApp({
  env,
  sample: JSON.parse(readFileSync(new URL('../company.json', import.meta.url), 'utf8')),
  widget: () => readFileSync(`${WEB}/widget.js`, 'utf8'),
  endpoint: `http://127.0.0.1:${PORT}/api/ai-escalate`,
});
app.get('/widget', (_req, res) => res.sendFile('index.html', { root: WEB }));
app.use(express.static(WEB));

const http = createServer(app);
// Only pages served by this server may connect. Other websites go through the widget's frame.
const wss = new WebSocketServer({
  server: http,
  path: '/ws',
  maxPayload: 512 * 1024,
  verifyClient: ({ origin, req }) => !origin || new URL(origin).host === req.headers.host,
});
wss.on('connection', (ws) => {
  const { message, close } = connect(ws);
  ws.on('message', (raw) => message(String(raw)));
  ws.on('close', close);
});

http.listen(PORT, () => console.log(`\nHuman on Call is running: http://localhost:${PORT}\n`));
keepReady();
