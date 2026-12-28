// The app itself, without knowing where it runs. index.js runs it on a computer with Node,
// cloudflare/worker.js runs it on Cloudflare.
import express from 'express';
import { whoAnswers } from './assistant.js';
import { inData } from './files.js';
import { openKits } from './kits.js';
import { openSpaces } from './spaces.js';
import { mountEscalation } from './x402-escalation.js';

const MAX_MESSAGE = 512 * 1024;

/**
 * @param env       keys and settings
 * @param sample    the sample company (company.json)
 * @param widget    returns the text of web/widget.js
 * @param endpoint  the address of our own paid paging route, and `reach` is the fetch that gets there
 */
export function openApp({ env, sample, widget, endpoint, reach = fetch }) {
  const tickets = new Map(); // one-time handover ids
  const kits = openKits(env, inData(env.CONTRACT_ID, 'kits.json'));
  const spaces = openSpaces({ folder: env.CONTRACT_ID, env, sample, kits, tickets, endpoint, reach });
  const app = express();

  // The widget may be framed by other websites (all of them, or only ALLOWED_SITES).
  // Every other page may not, so nobody can disguise the specialist's buttons.
  app.use((req, res, next) => {
    const sites = req.path === '/widget' ? (env.ALLOWED_SITES || '*') : '';
    res.setHeader('Content-Security-Policy', `frame-ancestors 'self' ${sites}`.trim());
    next();
  });
  mountEscalation(app, { tickets });

  /** The one line companies paste. The button's text and colour are filled in here, so changing them never needs a new line. */
  app.get('/widget.js', async (req, res) => {
    const { c } = req.query;
    const code = await widget();
    res.type('js').set({ 'Cache-Control': 'no-cache', 'Cross-Origin-Resource-Policy': 'cross-origin' });
    if (c === undefined) return res.send(code); // our own sample page
    const space = spaces.get(String(c));
    if (!space) return res.send('console.warn("Human on Call: this line has an unknown ID. Copy it again from your setup page.");');
    try {
      const { host } = new URL(req.headers.referer);
      if (host !== req.headers.host) space.seen(host);
    } catch { /* the site hides where it is, which is fine */ }
    res.send(code.replace('const SPACE = {};', () => `const SPACE = ${JSON.stringify(space.button()).replaceAll('<', '\\u003c')};`));
  });
  app.get('/health', (_req, res) => res.json({ ok: true, ai: whoAnswers(env) }));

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

  /** One browser. `ws` needs send, readyState and OPEN. */
  function connect(ws) {
    return {
      async message(raw) {
        let message;
        if (raw.length > MAX_MESSAGE) return;
        try { message = JSON.parse(raw); } catch { return; }
        if (typeof message?.type !== 'string') return;
        try {
          if (message.type === 'join') join(ws, message);
          else await ws.space?.handle(ws, message);
        } catch (e) {
          if (ws.readyState === ws.OPEN) send(ws, { type: 'ACTION_FAILED', action: message.type, error: e.message });
        }
      },
      close: () => ws.space?.leave(ws),
    };
  }

  return { app, connect, keepReady: kits.keepReady, openCases: spaces.openCases };
}
