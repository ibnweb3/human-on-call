// One specialist, one live call or chat at a time. Owns the call's state and decides who
// may do what. Chain access and the clock are passed in, so it can be tested offline.
import { cost } from '../web/js/pay.js';
import { countWords } from '../web/js/words.js';

// A call is paid by the second and a chat by the word the specialist writes.
// The price comes from the hourly rate the company and the expert agreed. These are the outer limits. Each kind of case sets a lower limit of its own, and
// that is all that gets locked, so an expert earns nothing by dragging a case out.
export const TERMS = {
  call: { per: 'second', maxUnits: 500, maxSecs: 500 },
  chat: { per: 'word', maxUnits: 300, maxSecs: 1800 },
};

const FINISH_SECS = 600; // unpaid time to finish a call after its limit, so nobody is cut off mid-sentence

const IDLE = {
  phase: 'idle', ticket: null, source: null, perHour: 0, caseId: null, callId: null, deposit: 0, startTx: null, endTx: null, receipt: null,
  messages: [], words: 0, cleared: false, clearedAt: 0, callOffer: null, askedAt: 0, joinedAt: 0, chatPart: null, solved: null, note: null, disputed: false, disputeTx: null, summon: null, error: null,
};
const MAX_MESSAGES = 100;
const MAX_PHOTO_CHARS = 400_000; // about 300 KB
const PHOTO = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/;

export class CallDesk {
  /**
   * @param rate    returns the agreed hourly rate, or 0 if there is none
   * @param chain   escrow functions: checkStart, prepareStart, endCall, endChat, claimTimeout, flagDispute, getCall
   * @param notify  called with (eventName, state) after every change
   * @param save    called with a history row when a call starts, settles or is flagged
   */
  constructor({ chain, rate, notify, save = () => {}, now = () => performance.now() }) {
    Object.assign(this, { chain, rate, notify, save, now });
    this.call = { ...IDLE };
    this.liveSince = null;
    this.timer = null;
  }

  get terms() {
    const { ticket, perHour } = this.call;
    if (ticket?.mode === 'chat') return { ...TERMS.chat, perHour, maxUnits: ticket.case?.maxWords ?? TERMS.chat.maxUnits };
    const secs = ticket?.case?.maxCallSecs ?? TERMS.call.maxUnits;
    return { ...TERMS.call, perHour, maxUnits: secs, maxSecs: secs };
  }

  state() {
    const { call } = this;
    const elapsed = call.phase === 'active' || call.phase === 'settling' ? (this.now() - this.liveSince) / 1000 : 0;
    return { ...call, terms: this.terms, elapsed };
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
    const perHour = this.rate();
    if (!perHour) throw new Error('The company and the specialist have not agreed a rate yet.');
    this.#set('PAGING', { ...IDLE, phase: 'checking', source, perHour, ticket, messages });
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
    const { ticket } = this.call;
    try {
      await this.chain.checkStart(source, this.terms);
    } catch (e) {
      if (this.call.ticket !== ticket) throw e; // cancelled meanwhile, so leave whoever is on the desk now
      this.#set('CALL_BLOCKED', { ...IDLE, error: e.message });
      throw e;
    }
  }

  ring(extra = {}) {
    this.#need('checking');
    // Sign the deposit while David reads the case. Nothing is sent unless he accepts.
    this.sendStart = this.chain.prepareStart(this.call.source, this.terms);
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

  /** David accepts: lock the deposit on Stellar. A call is billed from that ledger's timestamp. */
  async accept() {
    this.#need('ringing');
    this.#set('CALL_CONNECTING', { phase: 'connecting' });
    await this.#start();
  }

  async #start() {
    const { chatPart } = this.call;
    try {
      const { hash, result, closedAt } = await this.sendStart();
      this.liveSince = this.now();
      const callId = Number(result);
      const { maxUnits, maxSecs, perHour } = this.terms;
      const deposit = cost(maxUnits, this.terms);
      const caseId = this.call.caseId ?? callId; // a chat and the call it became are one case
      this.save({ callId, caseId, perHour, source: this.call.source, mode: this.call.ticket.mode, case: this.call.ticket.case?.title, status: 'active', startTx: hash, startedAt: closedAt });
      this.timer = setTimeout(() => this.#timeout(), (maxSecs + (this.terms.per === 'second' ? FINISH_SECS : 10)) * 1000);
      this.timer.unref?.();
      if (!chatPart) this.call.askedAt = this.call.messages.length; // everything before this is how the customer described it
      this.#set('CALL_ACCEPTED', { phase: 'active', caseId, callId, startTx: hash, deposit, joinedAt: this.call.messages.length });
    } catch (e) {
      // If this was a chat turning into a call, the chat is already settled. End there.
      if (chatPart) this.#file();
      if (chatPart) this.#set('CALL_SETTLED', { phase: 'settled', ticket: { ...this.call.ticket, mode: 'chat' }, endTx: chatPart.endTx, receipt: chatPart, chatPart: null, error: `The call could not start. ${e.message}` });
      else this.#set('CALL_FAILED', { ...IDLE, error: e.message });
    }
  }

  /** Suggest moving the chat to a call. Only once both have written, so chatting really was tried. */
  offerCall(from) {
    this.#need('active');
    const { ticket, callOffer, messages, joinedAt } = this.call;
    if (ticket.mode !== 'chat') throw new Error('You are already on a call.');
    if (callOffer) throw new Error('Someone has already asked for a call.');
    const wrote = (who) => messages.some((m, i) => i >= joinedAt && m.from === who);
    if (!wrote('customer') || !wrote('expert')) throw new Error('Try by chat first. You can ask for a call once you have both written.');
    this.#set('CALL_OFFERED', { callOffer: from });
  }

  /** Only the other side can answer. Yes settles the chat, then opens a call with its own limit. */
  async answerCall(from, yes) {
    this.#need('active');
    const { callOffer, source, callId, words, ticket } = this.call;
    if (!callOffer || callOffer === from) throw new Error('There is no call to answer.');
    if (!yes) return this.#set('CALL_OFFER_DECLINED', { callOffer: null });
    this.#set('CALL_CONNECTING', { phase: 'connecting', callOffer: null });
    let chatPart;
    try {
      chatPart = await this.#pay(() => this.chain.endChat(source, callId, words));
    } catch (e) {
      return this.#set('SETTLE_FAILED', { phase: 'active', error: 'The call could not start. Please try again.' });
    }
    this.call = { ...this.call, chatPart, perHour: this.rate(), ticket: { ...ticket, mode: 'call' } };
    this.sendStart = this.chain.prepareStart(source, this.terms);
    await this.#start();
  }

  /**
   * Hang up. David's key signs if he ends the call. If the customer does, whoever is paying
   * (the support desk or its bot) signs for them: customers have no key.
   * A chat needs both signatures, because the contract cannot count the words itself.
   */
  async end(role) {
    this.#need('active');
    const { source, callId, words } = this.call;
    const caller = role === 'expert' ? 'david' : source;
    await this.#settle(() => (this.terms.per === 'word'
      ? this.chain.endChat(source, callId, words) : this.chain.endCall(caller, callId)));
  }

  async #timeout() {
    if (this.call.phase !== 'active') return;
    if (this.terms.per === 'word') await this.end('expert');
    else await this.#settle(() => this.chain.claimTimeout(this.call.callId));
  }

  /** Settles what is open now and returns the receipt, read back from the contract. */
  async #pay(send) {
    const { callId } = this.call;
    const { hash, closedAt } = await send();
    const receipt = { callId, ...receiptFrom(await this.chain.getCall(callId)), endTx: hash };
    clearTimeout(this.timer);
    this.save({ status: 'settled', settledAt: closedAt, ...receipt });
    return receipt;
  }

  /** Keep the case for the founder: what the customer said, and the conversation without photos. */
  #file() {
    const { caseId, ticket, messages, askedAt } = this.call;
    const said = messages.slice(0, askedAt).filter((m) => m.from === 'customer' && m.text).at(-1)?.text ?? ticket.reason ?? '';
    this.save({
      callId: caseId, customer: ticket.customer, said,
      messages: messages.map(({ from, text, at }) => ({ from, at, text: text ?? 'Sent a photo (not saved)' })),
    });
  }

  async #settle(send) {
    this.#set('CALL_SETTLING', { phase: 'settling', error: null, callOffer: null });
    try {
      const receipt = await this.#pay(send);
      this.#file();
      this.#set('CALL_SETTLED', { phase: 'settled', endTx: receipt.endTx, receipt });
    } catch (e) {
      // Still open on chain, so let either side try again. The deposit limit caps the cost.
      this.#set('SETTLE_FAILED', { phase: 'active', error: 'The payment did not go through. Please end it again.' });
      console.error('Could not settle:', e.message);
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
    // Only the specialist's words are paid. Saved each time, so a restart cannot lose them.
    const words = this.call.words + (from === 'expert' ? countWords(message.text) : 0);
    if (this.terms.per === 'word' && words !== this.call.words) this.save({ callId: this.call.callId, words });
    this.#set('MESSAGE', { words, messages: [...this.call.messages, message].slice(-MAX_MESSAGES) });
  }

  /** The specialist's one-click fix. The company system is mocked: this only updates the case. */
  approve() {
    this.#need('active');
    if (!this.call.ticket.case?.action) throw new Error('There is nothing to approve for this case.');
    if (this.call.cleared) throw new Error('That is already done.');
    this.#set('HOLD_CLEARED', { cleared: true, clearedAt: Date.now() });
  }

  /** The specialist tells the company what caused the problem. Not paid, and never shown to the customer. */
  addNote(caseId, text) {
    const note = String(text ?? '').trim().slice(0, 300);
    if (!note) throw new Error('Write a note first.');
    this.save({ callId: caseId, note });
    if (this.call.caseId === caseId) this.#set('NOTED', { note });
  }

  /** The customer says whether it was solved. "No" also flags it on chain for the company to review. */
  async verdict(solved) {
    this.#need('settled');
    if (this.call.solved !== null) throw new Error('You have already answered.');
    const { callId, chatPart } = this.call;
    for (const id of [chatPart?.callId, callId]) if (id !== undefined) this.save({ callId: id, solved });
    this.#set('RATED', { solved });
    if (!solved) await this.dispute();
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
    units: Number(onChain.units), // seconds of a call, words of a chat
    seconds: Number(onChain.elapsed_secs),
    earned: usd(onChain.payout), // waits in the contract until the company approves it
    pay: String(onChain.status).toLowerCase(),
    reviewBy: Number(onChain.review_by),
    deposit: usd(onChain.max_deposit),
    refund: usd(onChain.max_deposit - onChain.payout),
  };
}
