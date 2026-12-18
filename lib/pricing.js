// Prices are computed here, in code, from data/prices.json.
// The language model never does arithmetic on prices and never sees a price
// that did not come out of one of these functions.
import { readFileSync } from "node:fs";

const PRICES = JSON.parse(readFileSync(new URL("../data/prices.json", import.meta.url), "utf8"));

export function priceList() {
  const services = Object.entries(PRICES.services).map(([id, s]) => ({
    id,
    name: s.name,
    description: s.description,
    from: Math.min(...Object.values(s.by_bedrooms)),
    by_bedrooms: s.by_bedrooms,
  }));
  const addons = Object.entries(PRICES.addons).map(([id, a]) => ({ id, name: a.name, price: a.price }));
  return { currency: PRICES.currency, services, addons, rules: PRICES.rules };
}

export function quote({ service, bedrooms, bathrooms = 1, addons = [], frequency = "one_time" }) {
  const s = PRICES.services[service];
  if (!s) return { ok: false, error: `Unknown service "${service}". Known: ${Object.keys(PRICES.services).join(", ")}.` };

  const key = String(bedrooms).toLowerCase();
  if (!(key in s.by_bedrooms)) {
    return { ok: false, needs_manager: true, reason: PRICES.rules.over_4_bedrooms };
  }

  const lines = [{ label: `${s.name}, ${key === "studio" ? "studio" : `${key} bedroom(s)`}`, amount: s.by_bedrooms[key] }];

  const extraBaths = Math.max(0, Math.floor(Number(bathrooms) || 1) - 1);
  if (extraBaths > 0) {
    lines.push({ label: `Extra bathroom x${extraBaths}`, amount: extraBaths * PRICES.rules.bathroom_extra.price });
  }

  for (const id of addons) {
    const a = PRICES.addons[id];
    if (!a) return { ok: false, error: `Unknown add-on "${id}". Known: ${Object.keys(PRICES.addons).join(", ")}.` };
    lines.push({ label: a.name, amount: a.price });
  }

  const subtotal = lines.reduce((sum, l) => sum + l.amount, 0);
  const pct =
    frequency === "weekly" ? PRICES.rules.weekly_discount_percent :
    frequency === "biweekly" ? PRICES.rules.biweekly_discount_percent : 0;
  const discount = Math.round((subtotal * pct) / 100);
  const total = subtotal - discount;

  return {
    ok: true,
    currency: PRICES.currency,
    lines,
    subtotal,
    ...(pct ? { discount_percent: pct, discount } : {}),
    total,
    frequency,
    price_list_date: PRICES.updated,
  };
}
