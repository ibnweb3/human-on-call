// One private AI chat per visitor, kept in memory only. The session id is a random value
// made by the visitor's browser, and it is the only way to reach that chat.
import { caseOf } from './assistant.js';

const SESSION = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const MAX_CHATS = 2000;
const MAX_QUESTIONS = 40;
const IDLE_MS = 2 * 60 * 60 * 1000;

const pause = (ms) => new Promise((done) => { setTimeout(done, ms); });
const clean = (value, max) => String(value ?? '').trim().slice(0, max);

export class Chats {
  constructor({ company, assistant, notify, now = Date.now, pauseMs = 0 }) {
    Object.assign(this, { company, assistant, notify, now, pauseMs });
    this.all = new Map();
  }

  /**
   * The company changed its settings. Chats nobody has written in yet get the new greeting, and a
   * customer's own chat is never touched. `restart` is for the first setup, when the sample company's chats end.
   */
  use(company, { restart = false } = {}) {
    this.company = company;
    for (const chat of this.all.values()) {
      if (restart) {
        chat.messages = [{ from: 'assistant', text: company.greeting, at: this.now() }];
        chat.handoff = null;
        chat.thinking = false;
        chat.questions = 0;
        this.notify(chat);
        continue;
      }
      if (chat.messages.length > 1) continue;
      chat.messages[0].text = company.greeting;
      this.notify(chat);
    }
  }

  /** Opens or resumes a chat. `who` comes from the website, so treat it as a label, not as proof. */
  join(session, who = {}) {
    if (!SESSION.test(session)) throw new Error('Unknown visitor.');
    let chat = this.all.get(session);
    if (!chat) {
      this.#makeRoom();
      chat = {
        session, thinking: false, handoff: null, questions: 0,
        messages: [{ from: 'assistant', text: this.company.greeting, at: this.now() }],
      };
      this.all.set(session, chat);
    }
    const reference = clean(who?.reference, 40);
    if (!chat.customer || reference || who?.name) {
      const ticket = Object.hasOwn(this.company.sampleTickets, reference) ? this.company.sampleTickets[reference] : null;
      chat.customer = {
        name: clean(who?.name, 60) || ticket?.customer || 'Guest',
        reference, summary: ticket?.summary ?? clean(who?.summary, 120), photo: ticket?.photo ?? null,
      };
    }
    chat.seen = this.now();
    return chat;
  }

  async ask(session, text) {
    const chat = this.#get(session);
    const question = clean(text, 500);
    if (!question) throw new Error('Write a message first.');
    if (chat.thinking) throw new Error('One moment, the assistant is still answering.');
    if (++chat.questions > MAX_QUESTIONS) throw new Error('This chat is too long for the assistant. Ask for a specialist instead.');
    chat.thinking = true;
    this.#add(chat, 'customer', question);
    const { reply, handoff, reason, case: kind } = (await Promise.all([this.assistant(chat), pause(this.pauseMs)]))[0];
    chat.thinking = false;
    if (handoff) chat.handoff = { reason, case: kind };
    this.#add(chat, 'assistant', reply);
  }

  /** The website's own AI hands over: bring its chat along and offer the specialist. */
  handOver(session, { reason, messages, case: kind } = {}) {
    const chat = this.#get(session);
    if (Array.isArray(messages) && messages.length) {
      chat.messages = messages.slice(-30).map((m) => ({
        from: m?.from === 'customer' ? 'customer' : 'assistant', text: clean(m?.text, 1500), at: this.now(),
      })).filter((m) => m.text);
    }
    chat.handoff = { reason: clean(reason, 300), case: clean(kind, 40) };
    this.notify(chat);
  }

  /** Everything the specialist sees before accepting. Internal facts never go to the visitor. */
  ticket(session) {
    const chat = this.#get(session);
    if (!chat.handoff) throw new Error('Tell the assistant what you need first.');
    const { name, reference, summary, photo } = chat.customer;
    const { id: caseId, title, steps, action, maxWords, maxCallSecs } = caseOf(this.company, chat.handoff.case);
    return {
      session, mode: 'chat', // always a chat first. It can become a call if both sides agree
      case: { id: caseId, title, steps, action, maxWords, maxCallSecs },
      id: reference || `HC-${session.slice(0, 4).toUpperCase()}`,
      customer: name, summary, photo, reason: chat.handoff.reason,
      facts: this.company.sampleTickets[reference]?.facts ?? [],
      messages: chat.messages.slice(-30),
    };
  }

  /** After the specialist leaves, their messages stay in the visitor's chat, with who wrote them. */
  finish(session, messages, note, by) {
    const chat = this.all.get(session);
    if (!chat) return;
    if (messages) chat.messages = messages.map((m) => (m.from === 'expert' ? { by, ...m } : m));
    if (messages) chat.handoff = null;
    this.#add(chat, 'event', note);
  }

  #get(session) {
    const chat = this.all.get(session);
    if (!chat) throw new Error('This chat has expired. Reload the page to start again.');
    chat.seen = this.now();
    return chat;
  }

  #add(chat, from, text) {
    chat.messages.push({ from, text, at: this.now() });
    if (chat.messages.length > 120) chat.messages.splice(0, chat.messages.length - 120);
    this.notify(chat);
  }

  #makeRoom() {
    for (const [id, chat] of this.all) if (this.now() - chat.seen > IDLE_MS) this.all.delete(id);
    if (this.all.size >= MAX_CHATS) throw new Error('Support chat is full right now. Please try again soon.');
  }
}
