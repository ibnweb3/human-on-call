// Human on Call widget. Add it to any page:
//   <script src="https://YOUR-SERVER/widget.js?c=YOUR-ID" async></script>
// Copy yours from the setup page. Optional, for a signed-in customer: data-name, data-reference.
//
// From your own code:
//   HumanOnCall.open()
//   HumanOnCall.identify({ name, reference, summary })
//   HumanOnCall.handoff({ reason, case, messages: [{ from: 'customer' | 'assistant', text }] })
(() => {
  const script = document.currentScript;
  if (!script || window.HumanOnCall) return;
  const server = new URL(script.src).origin;
  const SPACE = {}; // the server fills in this company's ID, button text and color
  const { name, reference, label = SPACE.label ?? 'Need help?', color = SPACE.color } = script.dataset;
  let customer = { name, reference };
  let frame = null;
  let ready = false;
  const waiting = [];

  const host = document.createElement('div');
  const root = host.attachShadow({ mode: 'open' }); // keeps your site's styles and ours apart
  root.innerHTML = `
    <style>
      :host { all: initial; }
      button, .panel { position: fixed; right: 20px; bottom: 20px; z-index: 2147483000; }
      button { display: flex; align-items: center; gap: 9px; min-height: 48px; padding: 0 20px; border: 0; border-radius: 24px;
        background: var(--hoc, #171716); color: #fff; font: 500 15px/1 system-ui, sans-serif; cursor: pointer; box-shadow: 0 6px 20px rgb(0 0 0 / .22); }
      button:focus-visible { outline: 3px solid #2f6fd0; outline-offset: 3px; }
      .panel { width: 348px; height: min(540px, calc(100dvh - 40px)); border-radius: 18px; overflow: hidden; background: #f7f6f2;
        box-shadow: 0 16px 48px rgb(0 0 0 / .26); }
      iframe { width: 100%; height: 100%; border: 0; display: block; }
      [hidden] { display: none; }
      @media (max-width: 480px) { .panel { inset: 0; width: 100%; height: 100dvh; border-radius: 0; } }
    </style>
    <button type="button" aria-haspopup="dialog"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 4a8 8 0 0 0-6.900 12L4 20l4.100-1.100A8 8 0 1 0 12 4z"/></svg><span></span></button>
    <div class="panel" role="dialog" hidden></div>`;
  const button = root.querySelector('button');
  const panel = root.querySelector('.panel');
  root.querySelector('span').textContent = label;
  panel.setAttribute('aria-label', label);
  if (color) host.style.setProperty('--hoc', color);

  const tell = (message) => {
    if (ready) frame.contentWindow.postMessage({ hoc: true, ...message }, server);
    else waiting.push(message);
  };
  const remember = (open) => { try { sessionStorage.setItem('hoc-open', open ? '1' : ''); } catch { /* storage is off */ } };

  function open() {
    if (!frame) {
      frame = document.createElement('iframe');
      frame.src = `${server}/widget${SPACE.id ? `?c=${SPACE.id}` : ''}`;
      frame.title = label;
      frame.allow = 'microphone; autoplay';
      panel.append(frame);
    }
    panel.hidden = false;
    button.hidden = true;
    remember(true);
    if (ready) frame.focus();
  }
  function close() {
    panel.hidden = true; // the frame stays, so a live call keeps going
    button.hidden = false;
    remember(false);
    button.focus();
  }

  button.addEventListener('click', open);
  root.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  window.addEventListener('message', (e) => {
    if (e.origin !== server || !frame || e.source !== frame.contentWindow || !e.data?.hoc) return;
    if (e.data.type === 'close') close();
    if (e.data.type === 'ready') {
      ready = true;
      tell({ type: 'identify', customer });
      waiting.splice(0).forEach(tell);
      frame.focus();
    }
  });

  window.HumanOnCall = {
    open,
    close,
    identify(who) { customer = { ...customer, ...who }; if (ready) tell({ type: 'identify', customer }); },
    handoff({ reason, messages, case: kind } = {}) { open(); tell({ type: 'handOver', reason, messages, case: kind }); },
  };

  const start = () => {
    document.body.append(host);
    try { if (sessionStorage.getItem('hoc-open')) open(); } catch { /* storage is off */ }
  };
  if (document.body) start(); else addEventListener('DOMContentLoaded', start);
})();
