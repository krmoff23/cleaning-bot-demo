// Price guard: the last check before a reply reaches the customer.
// Every money amount in the reply must be a number that a pricing tool
// returned in this conversation (or a fixed fee from the FAQ).
// Anything else is treated as made up, and the reply does not go out.

const MONEY = [
  /\$\s?(\d[\d,]*(?:\.\d{1,2})?)/g, // $139, $ 1,250.00
  /(\d[\d,]*(?:\.\d{1,2})?)\s?(?:USD|usd|dollars?|bucks)\b/g, // 139 USD, 139 dollars
];

export function findAmounts(text) {
  const out = new Set();
  for (const re of MONEY) {
    for (const m of text.matchAll(re)) out.add(Number(m[1].replace(/,/g, "")));
  }
  return [...out];
}

// Collect every money amount from a tool result object (prices, totals,
// discounts). Percentages are skipped: "15%" must not make "$15" valid.
export function collectNumbers(value, into = new Set()) {
  if (typeof value === "number") into.add(value);
  else if (Array.isArray(value)) value.forEach((v) => collectNumbers(v, into));
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) if (!/percent/i.test(k)) collectNumbers(v, into);
  }
  return into;
}

export function checkReply(text, allowed) {
  const amounts = findAmounts(text);
  const unknown = amounts.filter((a) => !allowed.has(a));
  return { ok: unknown.length === 0, amounts, unknown };
}

export const SAFE_REPLY =
  "I don't want to give you a wrong number, so I've passed your question to a manager. " +
  "They will message you with an exact price shortly. Can I have your name and phone number?";
