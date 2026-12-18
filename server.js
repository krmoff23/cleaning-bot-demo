import dotenv from "dotenv";
import { fileURLToPath } from "node:url";
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
dotenv.config({ path: here("./.env") });
import express from "express";
import { randomUUID } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { reply, newSession } from "./lib/bot.js";
import { checkReply, collectNumbers, findAmounts } from "./lib/guard.js";
import { quote } from "./lib/pricing.js";

const app = express();
app.use(express.json({ limit: "20kb" }));
app.use(express.static(here("./public")));

const sessions = new Map();

app.post("/api/chat", async (req, res) => {
  const text = String(req.body?.message ?? "").slice(0, 1000).trim();
  if (!text) return res.status(400).json({ error: "Empty message" });

  let id = req.body?.sessionId;
  if (!id || !sessions.has(id)) {
    id = randomUUID();
    sessions.set(id, newSession());
  }
  const session = sessions.get(id);

  try {
    const out = await reply(session, text);
    res.json({ sessionId: id, reply: out.text, trace: out.trace });
  } catch (e) {
    const status = e instanceof Anthropic.APIError ? e.status ?? 502 : 500;
    console.error("chat error:", e.message);
    res.status(status).json({ sessionId: id, error: "The assistant is unavailable right now. Please call us or try again in a minute." });
  }
});

// Shows the guard on a draft that was NOT produced by the pricing tool.
// Used in the demo panel to show what happens to an invented price.
app.post("/api/guard-test", (req, res) => {
  const draft = String(req.body?.draft ?? "");
  const allowed = new Set(findAmounts(""));
  collectNumbers(quote({ service: "deep", bedrooms: "3" }), allowed);
  res.json({ draft, allowedFromTool: [...allowed], ...checkReply(draft, allowed) });
});

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log(`Demo on http://localhost:${port}`));
