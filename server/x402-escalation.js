// AI-to-human handover. The support AI pays a small x402 fee to page the specialist.
// If they accept, the escrow contract bills the call or chat against the AI's own daily cap.
import { HTTPFacilitatorClient } from '@x402/core/server';
import { decodePaymentResponseHeader, wrapFetchWithPaymentFromConfig } from '@x402/fetch';
import { paymentMiddleware, x402ResourceServer } from '@x402/express';
import { createEd25519Signer } from '@x402/stellar';
import { ExactStellarScheme as ClientScheme } from '@x402/stellar/exact/client';
import { ExactStellarScheme as ServerScheme } from '@x402/stellar/exact/server';

const NETWORK = 'stellar:testnet';
const FACILITATOR = 'https://x402.org/facilitator';
export const SUMMON_FEE = 0.1;

const handoffIn = (url) => new URL(url, 'http://local').searchParams.get('handoff');

/**
 * Adds POST /api/ai-escalate, which answers 402 until the fee is paid on Stellar.
 * @param tickets  Map of one-time handover ids to { ticket, desk, payTo }: what the specialist will see, and who is paid
 */
export function mountEscalation(app, { tickets }) {
  const resourceServer = new x402ResourceServer(new HTTPFacilitatorClient({ url: FACILITATOR }))
    .register(NETWORK, new ServerScheme());

  // Every company pays its own expert, so an unknown handover has nobody to pay and stops here.
  app.post('/api/ai-escalate', (req, res, next) => (tickets.has(req.query.handoff) ? next() : res.status(404).json({ error: 'Unknown handover.' })));
  app.use(paymentMiddleware({
    'POST /api/ai-escalate': {
      accepts: [{ scheme: 'exact', price: `$${SUMMON_FEE}`, network: NETWORK, payTo: ({ adapter }) => tickets.get(handoffIn(adapter.getUrl()))?.payTo ?? '' }],
      description: 'Page a specialist',
      mimeType: 'application/json',
    },
  }, resourceServer));

  app.post('/api/ai-escalate', async (req, res) => {
    const { handoff } = req.query;
    const { ticket, desk } = tickets.get(handoff) ?? {};
    if (!ticket) return res.status(404).json({ error: 'Unknown handover.' }); // an error status means no charge
    try {
      tickets.delete(handoff); // one use only
      await desk.reserve('bot', ticket);
    } catch (e) {
      return res.status(409).json({ error: e.message });
    }
    const reserved = desk.call.ticket;
    // The middleware holds this response until the payment settles, so only ring once a
    // 200 really goes out. If the payment fails, the caller decides what to do next.
    res.on('close', () => {
      if (desk.call.phase !== 'checking' || desk.call.ticket !== reserved) return;
      const header = res.getHeader('PAYMENT-RESPONSE');
      if (res.statusCode === 200 && header) {
        const { transaction } = decodePaymentResponseHeader(String(header));
        desk.ring({ summon: { fee: SUMMON_FEE, tx: transaction } });
      }
    });
    res.json({ status: 'paging', next: 'Billed by the escrow contract once accepted: calls by the second, chats by the word' });
  });
}

/** Say why paging failed. x402 puts its reason in a header, not in the body. */
async function explain(res) {
  const body = await res.json().catch(() => ({}));
  if ([404, 409].includes(res.status)) return Object.assign(new Error(body.error), { refused: true }); // before any payment
  const read = (name) => {
    try { return JSON.parse(Buffer.from(res.headers.get(name) ?? '', 'base64').toString()); } catch { return {}; }
  };
  const settled = read('PAYMENT-RESPONSE');
  const reason = settled.errorMessage ?? settled.errorReason ?? read('PAYMENT-REQUIRED').error ?? `HTTP ${res.status}`;
  return new Error(`The x402 payment did not go through (${reason}).`);
}

/** The support AI's wallet. Pages the specialist, or throws (`refused` = we said no before payment). */
export function pager({ secret, endpoint, reach }) {
  const payingFetch = wrapFetchWithPaymentFromConfig(reach, {
    schemes: [{ network: 'stellar:*', client: new ClientScheme(createEd25519Signer(secret, NETWORK)) }],
  });
  return async function page(handoff) {
    const res = await payingFetch(`${endpoint}?handoff=${handoff}`, {
      method: 'POST',
      signal: AbortSignal.timeout(20_000), // then the support desk pays instead
    });
    if (!res.ok) throw await explain(res);
  };
}
