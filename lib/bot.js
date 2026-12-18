import Anthropic from "@anthropic-ai/sdk";
import { readFileSync } from "node:fs";
import { priceList, quote } from "./pricing.js";
import { getFreeSlots, createBookingRequest, CITIES } from "./booking.js";
import { checkReply, collectNumbers, findAmounts, SAFE_REPLY } from "./guard.js";

let client;
const getClient = () => (client ??= new Anthropic());
const MODEL = () => process.env.CLAUDE_MODEL || "claude-opus-5-5";
const FAQ = readFileSync(new URL("../data/faq.md", import.meta.url), "utf8");
const MAX_STEPS = 6;

const SYSTEM = `You are the website assistant of Sparrow Cleaning, a home cleaning company (demo).
Answer briefly and warmly, like a helpful person at the front desk. Plain text, no markdown headings.

Prices:
- You do not know any prices yourself. For any price, call get_quote (or get_price_list for an overview) and repeat the numbers it returns exactly.
- Never estimate, round, add up or invent a price. If the tool can't price something (more than 4 bedrooms, a custom job), say a manager will give a quote and offer to take the customer's contact.
- To quote, you need the service and the number of bedrooms. Ask for what is missing. Assume 1 bathroom, no add-ons and a one-time visit unless the customer says otherwise.

Booking:
- Check free slots with check_free_slots before offering times. We work in ${CITIES.join(", ")}.
- To create a booking request you need name, phone, city, date, time, service and bedrooms. Confirm the details with the customer before calling create_booking_request.

Company FAQ (the only facts you may state besides tool results):
${FAQ}`;

const TOOLS = [
  {
    name: "get_price_list",
    description: "Returns the current price list: services with prices by number of bedrooms, add-ons, and pricing rules.",
    input_schema: { type: "object", properties: {}, required: [], additionalProperties: false },
    strict: true,
  },
  {
    name: "get_quote",
    description: "Calculates the exact price for one cleaning. Use this for every price you tell the customer.",
    input_schema: {
      type: "object",
      properties: {
        service: { type: "string", enum: ["standard", "deep", "move_out"] },
        bedrooms: { type: "string", enum: ["studio", "1", "2", "3", "4", "5+"] },
        bathrooms: { type: "integer", description: "Total number of bathrooms, 1 if unknown." },
        addons: { type: "array", items: { type: "string", enum: ["oven", "fridge", "windows", "laundry"] } },
        frequency: { type: "string", enum: ["one_time", "weekly", "biweekly"] },
      },
      required: ["service", "bedrooms", "bathrooms", "addons", "frequency"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "check_free_slots",
    description: "Returns free start times for a city and date from the booking system.",
    input_schema: {
      type: "object",
      properties: {
        city: { type: "string", enum: CITIES },
        date: { type: "string", description: "YYYY-MM-DD" },
      },
      required: ["city", "date"],
      additionalProperties: false,
    },
    strict: true,
  },
  {
    name: "create_booking_request",
    description: "Creates a booking request in the booking system. A manager confirms it by phone.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string" },
        phone: { type: "string" },
        city: { type: "string", enum: CITIES },
        date: { type: "string", description: "YYYY-MM-DD" },
        time: { type: "string", description: "HH:MM, one of the free slots" },
        service: { type: "string", enum: ["standard", "deep", "move_out"] },
        bedrooms: { type: "string", enum: ["studio", "1", "2", "3", "4", "5+"] },
        notes: { type: "string" },
      },
      required: ["name", "phone", "city", "date", "time", "service", "bedrooms", "notes"],
      additionalProperties: false,
    },
    strict: true,
  },
];

async function sendLead(lead, trace) {
  const url = process.env.N8N_WEBHOOK_URL;
  if (!url) {
    trace.push({ type: "lead", detail: "n8n webhook not set: lead logged only", lead });
    return;
  }
  try {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(lead) });
    trace.push({ type: "lead", detail: `sent to n8n (${r.status})`, lead });
  } catch (e) {
    trace.push({ type: "lead", detail: `n8n webhook failed: ${e.message}`, lead });
  }
}

async function runTool(name, input, trace) {
  switch (name) {
    case "get_price_list": return priceList();
    case "get_quote": return quote(input);
    case "check_free_slots": return getFreeSlots(input);
    case "create_booking_request": {
      const res = createBookingRequest(input);
      if (res.ok) await sendLead({ source: "website_chat", request_id: res.request_id, ...input }, trace);
      return res;
    }
    default: return { ok: false, error: `Unknown tool ${name}` };
  }
}

// Fixed fees written in the FAQ are allowed too (e.g. the $25 late cancellation fee).
const FAQ_AMOUNTS = findAmounts(FAQ);

export function newSession() {
  return { messages: [], allowed: new Set(FAQ_AMOUNTS) };
}

async function callModel(messages) {
  return getClient().beta.messages.create({
    model: MODEL(),
    max_tokens: 16000,
    output_config: { effort: "low" },
    // If Claude declines a request, the API retries it on a fallback model in the same call.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: `${SYSTEM}\n\nToday is ${new Date().toISOString().slice(0, 10)}.`,
    tools: TOOLS,
    tool_choice: { type: "auto" },
    messages,
  });
}

// One customer message in, one checked reply out.
export async function reply(session, text) {
  const trace = [];
  session.messages.push({ role: "user", content: text });
  let retried = false;

  for (let step = 0; step < MAX_STEPS; step++) {
    const res = await callModel(session.messages);

    if (res.stop_reason === "refusal") {
      trace.push({ type: "refusal", detail: res.stop_details?.category ?? "unknown" });
      return finish(session, SAFE_REPLY, trace);
    }

    const toolUses = res.content.filter((b) => b.type === "tool_use");
    if (res.stop_reason === "tool_use" && toolUses.length) {
      session.messages.push({ role: "assistant", content: res.content });
      const results = [];
      for (const t of toolUses) {
        const out = await runTool(t.name, t.input, trace);
        collectNumbers(out, session.allowed);
        trace.push({ type: "tool", name: t.name, input: t.input, output: out });
        results.push({ type: "tool_result", tool_use_id: t.id, content: JSON.stringify(out), is_error: out.ok === false && !out.needs_manager });
      }
      session.messages.push({ role: "user", content: results });
      continue;
    }

    const draft = res.content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();
    const check = checkReply(draft, session.allowed);
    trace.push({ type: "guard", ok: check.ok, amounts: check.amounts, unknown: check.unknown, draft: check.ok ? undefined : draft });

    if (check.ok) {
      session.messages.push({ role: "assistant", content: res.content });
      return finish(session, draft, trace);
    }

    // The draft named a price no tool returned. It never reaches the customer.
    // Ask the model once to redo it with the tools; if it fails again, hand off.
    if (!retried) {
      retried = true;
      session.messages.push({
        role: "system",
        content: `Price check failed: your draft reply contained ${check.unknown.map((a) => `$${a}`).join(", ")}, which no tool returned. Get the price with get_quote, or say a manager will quote it.`,
      });
      continue;
    }
    return finish(session, SAFE_REPLY, trace, true);
  }
  return finish(session, SAFE_REPLY, trace, true);
}

function finish(session, text, trace, handoff = false) {
  // Keep the history valid: a safe reply we wrote ourselves goes in as plain assistant text.
  if (session.messages.at(-1)?.role !== "assistant") {
    session.messages.push({ role: "assistant", content: text });
  }
  if (handoff) trace.push({ type: "handoff", detail: "sent to manager instead of guessing a price" });
  return { text, trace };
}
