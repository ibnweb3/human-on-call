// One specialist, one live call or chat at a time. Owns the call's state and decides who
// may do what. Chain access and the clock are passed in, so it can be tested offline.

// $0.03 a second for up to 500 seconds, so the most a call can cost is $15.
export const TERMS = { ratePerSec: 0.03, minFee: 1.5, maxSecs: 500 };

const IDLE = {
  phase: 'idle', ticket: null, source: null, callId: null, deposit: 0, startTx: null, endTx: null, receipt: null,
  messages: [], cleared: false, disputed: false, disputeTx: null, summon: null, error: null,
};
const MAX_MESSAGES = 100;
const MAX_PHOTO_CHARS = 400_000; // about 300 KB
const PHOTO = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/;

export class CallDesk {
  /**
   * @param chain   escrow functions: checkStart, prepareStart, endCall, claimTimeout, flagDispute, getCall
   * @param notify  called with (eventName, state) after every change
   * @param save    called with a history row when a call starts, settles or is flagged
   */
  constructor({ chain, notify, save = () => {}, now = () => performance.now() }) {
    Object.assign(this, { chain, notify, save, now });
    this.call = { ...IDLE };
    this.liveSince = null;
    this.timer = null;
  }

  state() {
    const { call } = this;
    const elapsed = call.phase === 'active' || call.phase === 'settling' ? (this.now() - this.liveSince) / 1000 : 0;
    return { ...call, terms: TERMS, elapsed };
  }

  #set(event, patch) {
    this.call = { ...this.call, ...patch };
    this.notify(event, this.state());
  }

  #need(...phases) {
    if (!phases.includes(this.call.phase)) throw new Error('That is not possible right now. The call has moved on.');
  }

  /** Hold the desk for a new request. Fails with the contract's reason if the cap would block it. */
  async reserve(source, { messages = [], ...ticket } = {}) {
    if (!this.free()) throw new Error('The specialist is with another customer. Please try again in a few minutes.');
    this.#set('PAGING', { ...IDLE, phase: 'checking', source, ticket, messages });
    await this.#check(source);
  }

  free() { return ['idle', 'settled'].includes(this.call.phase); }

  /** The x402 payment failed, so the support desk's own budget pays instead. */
  async payFrom(source) {
    this.#need('checking');
    this.call.source = source;
    await this.#check(source);
    if (this.call.phase === 'checking') this.ring();
  }

  async #check(source) {
    try {
      await this.chain.checkStart(source, TERMS);
    } catch (e) {
      this.#set('CALL_BLOCKED', { ...IDLE, error: e.message });
      throw e;
    }
  }

  ring(extra = {}) {
    this.#need('checking');
    // Sign the deposit while David reads the case. Nothing is sent unless he accepts.
    this.sendStart = this.chain.prepareStart(this.call.source, TERMS);
    this.#set('INCOMING_CALL', { phase: 'ringing', ...extra });
  }

  async escalate(source, ticket) {
    await this.reserve(source, ticket);
    this.ring();
  }

  cancel(event = 'CALL_CANCELLED') {
    this.#need('checking', 'ringing');
    this.#set(event, IDLE);
  }

  /** David accepts: lock the deposit on Stellar. Billing starts at that ledger's timestamp. */
  async accept() {
    this.#need('ringing');
    this.#set('CALL_CONNECTING', { phase: 'connecting' });
    try {
      const { hash, result, closedAt } = await this.sendStart();
      this.liveSince = this.now();
      const callId = Number(result);
      const deposit = Math.max(TERMS.ratePerSec * TERMS.maxSecs, TERMS.minFee);
      this.save({ callId, source: this.call.source, mode: this.call.ticket.mode, status: 'active', startTx: hash, startedAt: closedAt });
      this.timer = setTimeout(() => this.#timeout(), (TERMS.maxSecs + 10) * 1000);
      this.timer.unref?.();
      this.#set('CALL_ACCEPTED', { phase: 'active', callId, startTx: hash, deposit });
    } catch (e) {
      this.#set('CALL_FAILED', { ...IDLE, error: e.message });
    }
  }

  /**
   * Hang up. David's key signs if he ends the call. If the customer does, whoever is paying
   * (the support desk or its bot) signs for them: customers have no key.
   */
  async end(role) {
    this.#need('active');
    const caller = role === 'expert' ? 'david' : this.call.source;
    await this.#settle(() => this.chain.endCall(caller, this.call.callId));
  }

  async #timeout() {
    if (this.call.phase === 'active') await this.#settle(() => this.chain.claimTimeout(this.call.callId));
  }

  async #settle(send) {
    const { callId } = this.call;
    this.#set('CALL_SETTLING', { phase: 'settling', error: null });
    try {
      const { hash, closedAt } = await send();
      const onChain = await this.chain.getCall(callId);
      const receipt = receiptFrom(onChain);
      clearTimeout(this.timer);
      this.save({ callId, status: 'settled', endTx: hash, settledAt: closedAt, ...receipt });
      this.#set('CALL_SETTLED', { phase: 'settled', endTx: hash, receipt });
    } catch (e) {
      // Still open on chain, so let either side try again. The deposit limit caps the cost.
      this.#set('SETTLE_FAILED', { phase: 'active', error: `Could not settle yet: ${e.message} Try again.` });
    }
  }

  /** A chat line or a photo. Kept in memory only, and gone once the desk is reset. */
  say(from, { text, photo }) {
    this.#need('active');
    if (!['customer', 'expert'].includes(from)) throw new Error('Unknown sender.');
    const message = { from, at: Date.now() };
    if (photo !== undefined) {
      if (typeof photo !== 'string' || photo.length > MAX_PHOTO_CHARS || !PHOTO.test(photo)) {
        throw new Error('That photo could not be sent. Try a smaller one.');
      }
      message.photo = photo;
    } else {
      message.text = String(text ?? '').trim().slice(0, 500);
      if (!message.text) throw new Error('Write a message first.');
    }
    this.#set('MESSAGE', { messages: [...this.call.messages, message].slice(-MAX_MESSAGES) });
  }

  /** The specialist's one-click fix. The company system is mocked: this only updates the ticket. */
  approve() {
    this.#need('active');
    if (this.call.cleared) throw new Error('That is already done.');
    this.#set('HOLD_CLEARED', { cleared: true });
  }

  async dispute() {
    this.#need('settled');
    if (this.call.disputed) throw new Error('This call is already flagged for review.');
    const { callId, source } = this.call;
    this.call.disputed = true;
    try {
      const { hash } = await this.chain.flagDispute(source, callId);
      this.save({ callId, disputed: true, disputeTx: hash }); // even if the call was closed meanwhile
      if (this.call.callId !== callId) return;
      this.#set('CALL_DISPUTED', { disputeTx: hash });
    } catch (e) {
      if (this.call.callId === callId) this.#set('DISPUTE_FAILED', { disputed: false, error: e.message });
    }
  }

  reset() {
    this.#need('settled');
    this.#set('DESK_READY', IDLE);
  }
}

/** Receipt figures come from the contract's stored result, never from our own timer. */
export function receiptFrom(onChain) {
  const usd = (units) => Number(units) / 1e7;
  return {
    seconds: Number(onChain.elapsed_secs),
    paid: usd(onChain.payout),
    deposit: usd(onChain.max_deposit),
    refund: usd(onChain.max_deposit - onChain.payout),
  };
}
