// Cloudflare's free plan allows 50 outside requests per job, and watching a Stellar payment can
// need more. So each request goes out through a tiny job of its own. Import this first.
const direct = globalThis.fetch;
let door = null;
globalThis.fetch = (...args) => (door ? door(new Request(...args)) : direct(...args));

export const goOut = (request) => direct(request);
export const useDoor = (open) => { door = open; };
