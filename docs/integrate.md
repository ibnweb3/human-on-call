# Connect your website, bot or code

## The customer chat

Copy your line from the last step of [creating your company](https://human-on-call.ibnweb3lab.workers.dev/#setup). For signed-in customers you can add who they are:

```html
<script src="https://YOUR-SERVER/widget.js?c=YOUR-ID" data-name="Ada" data-reference="ORDER-12" async></script>
```

If your site sets a Content-Security-Policy, allow your server in `script-src` and `frame-src`. To try it without your own site, open `/example.html`. Voice calls need your page to be on `https://` (or `localhost`), because browsers block the microphone otherwise.

| From your code | What it does |
|---|---|
| `HumanOnCall.open()`, `.close()` | Shows or hides the chat |
| `HumanOnCall.identify({ name, reference, summary })` | Says who is signed in |
| `HumanOnCall.handoff({ reason, case, messages })` | Your AI gives up: opens the chat with its conversation and offers the specialist |

The script loads `async`, so call these after a click or once `window.HumanOnCall` exists.

## Kinds of problem

The setup page writes these for you. `company.json` holds the sample company in the same shape, which is useful to read before you connect a bot. Each problem has:

- `maxWords` and `maxCallSecs`: the most a chat or a call can be paid for, at your agreed hourly rate. Only that much is locked.
- `steps`: what the specialist should do.
- `action`: an optional one-click fix. In this demo it only updates the app.
- `keywords`: how the built-in helper spots it. A model is shown them as examples and picks the `case` itself.

Problems from the setup page get the ids `p1`, `p2` and so on. Anything unknown becomes `other`, with a low limit.

## Your own bot

Set `BOT_URL` in `.env`. It answers for every company on that server. For each customer message we send:

```json
{ "messages": [{ "role": "user", "content": "Where is my order?" }], "customer": { "name": "Ada", "reference": "ORDER-12", "summary": "" } }
```

Answer within 15 seconds:

```json
{ "reply": "Let me get someone for you.", "handoff": true, "reason": "Lost parcel over $500", "case": "other" }
```

`handoff: true` offers a chat with the specialist. `case` is an `id` from `cases`, and sets the pay limit. The specialist sees `reason` and the conversation before accepting. If your bot fails, the customer is offered the specialist instead.

## A model

**On Cloudflare there is nothing to set up.** `gpt-oss-120b` answers, as it does on the live site. The free plan covers about 400 answers a day for your whole Cloudflare account. Past that, or if the model takes longer than 8 seconds, keyword matching answers instead.

**Anywhere else,** the quickest is a free Groq key from https://console.groq.com/keys: put it in `.env` as `AI_API_KEY` and restart. It uses `openai/gpt-oss-120b`.

For any other provider, also set `AI_BASE_URL` (ending in `/v1`) and `AI_MODEL`. The model must support JSON replies. It is told to take facts only from the answers the company wrote.

## Run your own copy, free, with no server

The app runs on Cloudflare's free plan. With a Cloudflare account and a `.env` made by `npm run dev`:

```bash
npx wrangler login
npx wrangler deploy --secrets-file .env
```

It prints your address. Later changes only need `npm run online`. Pages are plain files, and chats, payments and saved data live in one Durable Object.

## Before you put it online

- Keep the private links private. The owner's link can approve pay, and the expert's link opens the inbox.
- On your own server, `DATA_DIR`: a folder that survives restarts. Companies, their keys and saved conversations live there.
- The secrets in `.env` can be set as environment variables instead.
- `ALLOWED_SITES`: the websites that may show the chat, separated by spaces.
- Run it behind `https://`, with WebSockets allowed on `/ws`.
- Conversations with an expert are saved in Cloudflare's storage, or in `DATA_DIR` on your own server, so say so in your privacy notice.
