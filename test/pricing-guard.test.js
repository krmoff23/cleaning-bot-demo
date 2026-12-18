import { test } from "node:test";
import assert from "node:assert/strict";
import { quote, priceList } from "../lib/pricing.js";
import { checkReply, collectNumbers, findAmounts } from "../lib/guard.js";

test("quote: base price comes from the price list", () => {
  const q = quote({ service: "deep", bedrooms: "3" });
  assert.equal(q.total, 279);
});

test("quote: extra bathrooms, add-ons and weekly discount", () => {
  const q = quote({ service: "standard", bedrooms: "2", bathrooms: 2, addons: ["oven", "fridge"], frequency: "weekly" });
  // 139 + 20 + 35 + 30 = 224, minus 15% (34) = 190
  assert.equal(q.subtotal, 224);
  assert.equal(q.discount, 34);
  assert.equal(q.total, 190);
});

test("quote: more than 4 bedrooms goes to a manager, no number", () => {
  const q = quote({ service: "standard", bedrooms: "5+" });
  assert.equal(q.ok, false);
  assert.equal(q.needs_manager, true);
  assert.equal(q.total, undefined);
});

test("quote: unknown service or add-on is an error, not a guess", () => {
  assert.equal(quote({ service: "carpet", bedrooms: "1" }).ok, false);
  assert.equal(quote({ service: "standard", bedrooms: "1", addons: ["pool"] }).ok, false);
});

test("guard: finds amounts in several formats", () => {
  assert.deepEqual(findAmounts("From $89 to $1,250.50, or 139 USD, or 20 dollars").sort((a, b) => a - b), [20, 89, 139, 1250.5]);
});

test("guard: passes a reply that repeats tool numbers", () => {
  const allowed = collectNumbers(quote({ service: "deep", bedrooms: "3", addons: ["oven"] }));
  assert.ok(checkReply("Deep cleaning for 3 bedrooms is $279, plus $35 for the oven: $314 total.", allowed).ok);
});

test("guard: blocks a price the tool never returned", () => {
  const allowed = collectNumbers(quote({ service: "deep", bedrooms: "3" }));
  const r = checkReply("That would be about $250.", allowed);
  assert.equal(r.ok, false);
  assert.deepEqual(r.unknown, [250]);
});

test("guard: a discount percentage does not make the same dollar amount valid", () => {
  const allowed = collectNumbers(quote({ service: "standard", bedrooms: "1", frequency: "weekly" }));
  assert.equal(checkReply("Only $15 per visit!", allowed).ok, false);
});

test("guard: every price in the price list is reachable through the tools", () => {
  const allowed = collectNumbers(priceList());
  for (const s of priceList().services) for (const p of Object.values(s.by_bedrooms)) assert.ok(allowed.has(p));
});
