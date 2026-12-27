// One support desk, one live call at a time. Owns the call's state and decides who
// may do what. Chain access and the clock are passed in, so it can be tested offline.

export const TERMS = { ratePerSec: 0.03, minFee: 1.5, maxSecs: 300 };

export const TICKET = {
  id: 'TX-8841',
  title: '$5,000 cross-border transfer stuck',
  hold: 'Compliance hold',
  customer: 'Tomás Rivera',
  route: 'US to Colombia',
  facts: [
    'The $5,000 transfer has been on hold for 26 hours. The customer is on the line.',
    'The sender\u2019s bank name has one middle name. The ID on file has two.',
    'No sanctions match. Maya can\u2019t tell if a name mismatch needs a new ID or a note.',
  ],
};

const IDLE = {
  phase: 'idle', source: null, callId: null, deposit: 0, startTx: null, endTx: null, receipt: null,
  ruling: null, disputed: false, disputeTx: null, summon: null, error: null,
};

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
    return { ...call, ticket: TICKET, terms: TERMS, elapsed };
  }

  #set(event, patch) {
    this.call = { ...this.call, ...patch };
    this.notify(event, this.state());
  }

  #need(...phases) {
    if (!phases.includes(this.call.phase)) throw new Error('That is not possible right now. The call has moved on.');
  }

  /** Hold the desk for a new request. Fails with the contract's reason if the cap would block it. */
  async reserve(source) {
    this.#need('idle', 'settled');
    this.call = { ...IDLE, phase: 'checking', source };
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

  async escalate(source) {
    await this.reserve(source);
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
      this.save({ callId, source: this.call.source, status: 'active', startTx: hash, startedAt: closedAt });
      this.timer = setTimeout(() => this.#timeout(), (TERMS.maxSecs + 10) * 1000);
      this.timer.unref?.();
      this.#set('CALL_ACCEPTED', { phase: 'active', callId, startTx: hash, deposit });
    } catch (e) {
      this.#set('CALL_FAILED', { ...IDLE, error: e.message });
    }
  }

  /** Hang up. `role` is who clicked: the agent side or David. Their key signs the settlement. */
  async end(role) {
    this.#need('active');
    const caller = role === 'david' ? 'david' : this.call.source;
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

  /** David's written answer, for calls where the other side is a bot with no ears. */
  async answerBot(text) {
    this.#need('active');
    if (this.call.source !== 'bot') throw new Error('Written answers are only for bot calls.');
    const ruling = String(text ?? '').trim().slice(0, 500);
    if (!ruling) throw new Error('Write an answer for the bot first.');
    this.#set('BOT_ANSWERED', { ruling });
    await this.end('bot');
  }

  async dispute() {
    this.#need('settled');
    if (this.call.disputed) throw new Error('This call is already flagged for review.');
    const { callId, source } = this.call;
    this.call.disputed = true;
    try {
      const { hash } = await this.chain.flagDispute(source, callId);
      if (this.call.callId !== callId) return;
      this.save({ callId, disputed: true, disputeTx: hash });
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
