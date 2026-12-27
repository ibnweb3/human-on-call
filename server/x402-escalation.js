// AI-to-human escalation. A bot that is unsure pays a small x402 fee to page David,
// with no account or API key. If he accepts, the same escrow contract bills the time.
import { HTTPFacilitatorClient } from '@x402/core/server';
import { decodePaymentResponseHeader, wrapFetchWithPaymentFromConfig } from '@x402/fetch';
import { paymentMiddleware, x402ResourceServer } from '@x402/express';
import { createEd25519Signer } from '@x402/stellar';
import { ExactStellarScheme as ClientScheme } from '@x402/stellar/exact/client';
import { ExactStellarScheme as ServerScheme } from '@x402/stellar/exact/server';

const NETWORK = 'stellar:testnet';
const FACILITATOR = 'https://x402.org/facilitator';
export const SUMMON_FEE = 0.1;
const CONFIDENCE_FLOOR = 0.8;

/** Adds POST /api/ai-escalate, which answers 402 until the fee is paid on Stellar. */
export function mountEscalation(app, { desk, payTo }) {
  const resourceServer = new x402ResourceServer(new HTTPFacilitatorClient({ url: FACILITATOR }))
    .register(NETWORK, new ServerScheme());

  app.use(paymentMiddleware({
    'POST /api/ai-escalate': {
      accepts: [{ scheme: 'exact', price: `$${SUMMON_FEE}`, network: NETWORK, payTo }],
      description: 'Page a vetted compliance specialist',
      mimeType: 'application/json',
    },
  }, resourceServer));

  app.post('/api/ai-escalate', async (req, res) => {
    try {
      await desk.reserve('bot');
    } catch (e) {
      return res.status(409).json({ error: e.message }); // an error status means no charge
    }
    // The middleware holds this response until the payment settles, so only ring David
    // once a 200 really goes out.
    res.on('close', () => {
      if (desk.call.phase !== 'checking') return;
      const header = res.getHeader('PAYMENT-RESPONSE');
      if (res.statusCode === 200 && header) {
        const { transaction } = decodePaymentResponseHeader(String(header));
        desk.ring({ summon: { fee: SUMMON_FEE, tx: transaction } });
      } else {
        desk.cancel('SUMMON_UNPAID');
      }
    });
    res.json({ status: 'paging', specialist: 'David', next: 'Billed per second from accept, by the escrow contract' });
  });
}

/** Say why paging failed. x402 puts its reason in a header, not in the body. */
async function explain(res) {
  const body = await res.json().catch(() => ({}));
  if (res.status === 409) return body.error; // our own refusal, sent before any payment
  const read = (name) => {
    try { return JSON.parse(Buffer.from(res.headers.get(name) ?? '', 'base64').toString()); } catch { return {}; }
  };
  const settled = read('PAYMENT-RESPONSE');
  const reason = settled.errorMessage ?? settled.errorReason ?? read('PAYMENT-REQUIRED').error ?? `HTTP ${res.status}`;
  console.error('x402 payment failed:', reason);
  return `The paging payment did not go through (${reason}). David was not called. You can try again.`;
}

/** The demo bot. Its answer and confidence are scripted; its payment is real. */
export function supportBot({ secret, endpoint }) {
  const reply = {
    text: 'A name mismatch can mean a new ID is required, but I am not certain for this route.',
    confidence: 0.41,
  };
  const payingFetch = wrapFetchWithPaymentFromConfig(fetch, {
    schemes: [{ network: 'stellar:*', client: new ClientScheme(createEd25519Signer(secret, NETWORK)) }],
  });
  return async function escalateIfUnsure() {
    if (reply.confidence >= CONFIDENCE_FLOOR) return { escalated: false, reply };
    const res = await payingFetch(endpoint, { method: 'POST' });
    if (!res.ok) throw new Error(await explain(res));
    return { escalated: true, reply };
  };
}
