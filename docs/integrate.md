# Add Human on Call to your product

## The widget

```html
<script src="https://YOUR-SERVER/widget.js" data-name="Ada" data-reference="ORDER-12" data-label="Need help?" data-color="#123a5e" async></script>
```

Everything except `src` is optional. Voice calls need your page to be on `https://` (or `localhost`), because browsers block the microphone otherwise.

| From your code | What it does |
|---|---|
| `HumanOnCall.open()`, `.close()` | Shows or hides the chat |
| `HumanOnCall.identify({ name, reference, summary })` | Says who is signed in |
| `HumanOnCall.handoff({ reason, case, messages })` | Your AI gives up: opens the chat with its conversation and offers the specialist |

The script loads `async`, so call these after a click or once `window.HumanOnCall` exists.

## Kinds of problem

`cases` in `company.json` lists what your specialist handles. Each one has:

- `maxWords` and `maxCallSecs`: the most a chat or a call can be paid for, at your agreed hourly rate. Only that much is locked.
- `steps`: what the specialist should do.
- `action`: an optional one-click fix. In this demo it only updates the app.
- `keywords`: how the built-in helper spots it. A model or your own bot picks the `case` itself.

Anything unknown becomes `other`, so keep that one, with a low limit.

## Your own bot

Set `BOT_URL` in `.env`. For each customer message we send:

```json
{ "messages": [{ "role": "user", "content": "Where is my order?" }], "customer": { "name": "Ada", "reference": "ORDER-12", "summary": "" } }
```

Answer within 15 seconds:

```json
{ "reply": "Let me get someone for you.", "handoff": true, "reason": "Lost parcel over $500", "case": "other" }
```

`handoff: true` offers a chat with the specialist. `case` is an `id` from `cases`, and sets the pay limit. The specialist sees `reason` and the conversation before accepting. If your bot fails, the customer is offered the specialist instead.

## Any OpenAI-compatible model

The quickest is a free Groq key from https://console.groq.com/keys: put it in `.env` as `AI_API_KEY` and restart. It uses `openai/gpt-oss-120b`.

For any other provider, also set `AI_BASE_URL` (ending in `/v1`) and `AI_MODEL`. The model must support JSON replies. It is told to take facts only from the articles in `company.json`.

## Before you put it online

- `OWNER_KEY`: password for the company page, where pay is approved. Without it, `STAFF_KEY` opens that page too.
- `STAFF_KEY`: password for the specialist's page.
- `ALLOWED_SITES`: the websites that may show the widget, separated by spaces.
- Run it behind `https://`, with WebSockets allowed on `/ws`.
- Conversations with an expert are saved in `server/.data`, so say so in your privacy notice.
