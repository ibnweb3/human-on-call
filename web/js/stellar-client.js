// The browser's only link to the server: sends actions, receives call state.
// No keys or signing happen here. The server holds the demo's session keys.

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export const usd = (n) => money.format(n);
export const clock = (secs) => `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(Math.floor(secs % 60)).padStart(2, '0')}`;
export const txLink = (hash) => `https://stellar.expert/explorer/testnet/tx/${encodeURIComponent(hash)}`;

/** Same rule as the contract: units used times the rate, within the minimum and the deposit. */
export const costSoFar = (units, { rate, minFee, maxUnits }) => Math.max(Math.min(units, maxUnits) * rate, minFee);

/** Connects, and keeps reconnecting if the connection drops. */
export function connect({ onMessage, onOpen, onClose }) {
  let socket;
  let delay = 500;
  const open = () => {
    socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    socket.onopen = () => { delay = 500; onOpen(); };
    socket.onmessage = (e) => onMessage(JSON.parse(e.data));
    socket.onclose = () => {
      onClose();
      setTimeout(open, delay);
      delay = Math.min(delay * 2, 8000);
    };
  };
  open();
  return (type, data = {}) => {
    if (socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify({ ...data, type }));
    return true;
  };
}
