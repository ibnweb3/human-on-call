// Runs the app on Cloudflare's free plan. The web pages are plain files. Everything else
// (chats, payments, saved data) lives in one Durable Object, so nothing needs a server.
import { goOut, useDoor } from './outside.js';
import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers';
import { handleAsNodeRequest } from 'cloudflare:node';
import { openApp } from '../server/app.js';
import { useStore } from '../server/files.js';
import sample from '../company.json';

// Only a name for the app inside this object. After a sleep, Cloudflare may start a new object next
// to what is left of the old one, so every start needs a new number.
let nextPort = 8080;
const CHECK_MS = 60_000;

/** One outside request, in a job of its own. */
export class Outside extends WorkerEntrypoint {
  fetch(request) { return goOut(request); }
}

export class Desk extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const { kv } = ctx.storage;
    useDoor((request) => ctx.exports.Outside.fetch(request));
    useStore({
      read: (name) => kv.get(name),
      write: (name, text) => kv.put(name, text),
      list: (within) => [...kv.list({ prefix: `${within}/` })].map(([name]) => name.slice(within.length + 1)),
    });
    this.port = nextPort;
    nextPort += 1;
    this.desk = openApp({
      env, sample,
      widget: () => env.ASSETS.fetch('http://files/widget.js').then((res) => res.text()),
      endpoint: `http://localhost:${this.port}/api/ai-escalate`,
      reach: (...args) => handleAsNodeRequest(this.port, new Request(...args)),
    });
    this.desk.app.listen(this.port);
    this.desk.keepReady();
  }

  async fetch(request) {
    if (request.headers.get('Upgrade') !== 'websocket') return handleAsNodeRequest(this.port, request);
    const [theirs, socket] = Object.values(new WebSocketPair());
    socket.accept();
    const { message, close } = this.desk.connect({
      OPEN: WebSocket.OPEN,
      get readyState() { return socket.readyState; },
      send: (text) => socket.send(text),
    });
    let left = false;
    const leave = () => {
      if (left) return;
      left = true;
      close();
      this.ctx.storage.setAlarm(Date.now() + CHECK_MS);
    };
    socket.addEventListener('message', (e) => message(typeof e.data === 'string' ? e.data : ''));
    socket.addEventListener('close', () => { try { socket.close(); } catch { /* already closed */ } leave(); });
    socket.addEventListener('error', leave);
    return new Response(null, { status: 101, webSocket: theirs });
  }

  /** Cloudflare puts an object with no visitors to sleep. Wake up until every open case is settled. */
  alarm() {
    if (this.desk.openCases()) this.ctx.storage.setAlarm(Date.now() + CHECK_MS);
  }
}

export default {
  async fetch(request, env) {
    const { pathname, host } = new URL(request.url);
    if (pathname === '/widget') {
      const page = await env.ASSETS.fetch(new URL('/', request.url));
      const res = new Response(page.body, page);
      res.headers.set('Content-Security-Policy', `frame-ancestors 'self' ${env.ALLOWED_SITES || '*'}`);
      return res;
    }
    if (pathname === '/ws') {
      const origin = request.headers.get('Origin');
      if (request.headers.get('Upgrade') !== 'websocket') return new Response('This address is for the app itself.', { status: 426 });
      if (origin && new URL(origin).host !== host) return new Response('Not allowed.', { status: 403 });
    } else if (!['/widget.js', '/health'].includes(pathname)) return new Response('Not found.', { status: 404 });
    return env.DESK.getByName('desk').fetch(request);
  },
};
