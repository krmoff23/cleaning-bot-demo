# Cleaning company chat assistant (demo)

A website chat assistant for a home cleaning company. It answers questions
from the FAQ, gives exact prices, checks free time slots, creates booking
requests and sends each new lead to an n8n webhook.

Built with Node.js, Express and the Claude API (tool use).

## How the bot avoids wrong prices

1. **The model has no prices.** The system prompt contains the FAQ, not the
   price list. Prices exist only in `data/prices.json`.
2. **Prices are calculated in code.** The model calls `get_quote`
   (`lib/pricing.js`), which computes the base price, extra bathrooms,
   add-ons and discounts. The model repeats the result and does no arithmetic.
3. **Every reply is checked before it is sent.** `lib/guard.js` finds every
   dollar amount in the draft reply and compares it with the numbers the tools
   returned in this conversation. If an amount came from nowhere, the reply is
   not sent: the model gets one retry with the tool, then the question goes
   to a manager.
4. **Unknown cases go to a person.** More than 4 bedrooms, unknown services:
   the tool returns "needs manager" instead of a number.
5. **Tests.** `npm test` checks the pricing rules and the guard.

## Run

```
npm install
cp .env.example .env     # set ANTHROPIC_API_KEY (or sign in with `ant auth login`)
npm start                # http://localhost:3000
npm test
```

Tick "Show what happens inside" on the page to see tool calls and the price
check for each reply.

## Connecting the real systems

| Demo | Production |
| --- | --- |
| `lib/booking.js` mock slots | HTTP calls to the PHP booking API (`GET /slots`, `POST /bookings`) |
| `data/prices.json` | Exported from the Google Doc price list (or read via the Google Docs API) |
| `N8N_WEBHOOK_URL` | n8n workflow: HubSpot contact + deal, manager notification, follow-up email |

## Files

```
server.js            HTTP API for the widget
lib/bot.js           Claude tool-use loop and the price check retry
lib/pricing.js       price calculation
lib/guard.js         price check
lib/booking.js       booking API stand-in
data/                price list and FAQ
public/index.html    demo site with the chat widget
tools/record.mjs     records the demo video
```
