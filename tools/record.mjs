// Records the portfolio video from public/video.html (real model, real tool calls).
// Usage: node tools/record.mjs [chromePath]
// Needs the server running on http://localhost:3000 with API access.
// Output: recording/demo.mp4 (silent) and recording/timeline.json
// (when each scene starts, to record a voice-over against).
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const OUT = `${ROOT}recording`;
const FRAMES = `${OUT}/frames`;
const CHROME = process.argv[2] || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL_ = process.env.DEMO_URL || "http://localhost:3000/video.html";
const W = 1920, H = 1080, PORT = 9341;

rmSync(FRAMES, { recursive: true, force: true });
mkdirSync(FRAMES, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const chrome = spawn(CHROME, [
  "--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${OUT}/chrome-profile`,
  "--hide-scrollbars", "--no-first-run", `--window-size=${W},${H}`, "about:blank",
]);

let targets;
for (let i = 0; i < 40 && !targets; i++) {
  try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); } catch { await sleep(250); }
}
const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));

let seq = 0;
const pending = new Map();
const frames = [];
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === "Page.screencastFrame") {
    const { data, metadata, sessionId } = m.params;
    const file = `${FRAMES}/${String(frames.length).padStart(5, "0")}.jpg`;
    writeFileSync(file, Buffer.from(data, "base64"));
    frames.push({ file, t: metadata.timestamp });
    send("Page.screencastFrameAck", { sessionId });
  }
});
function send(method, params = {}) {
  return new Promise((r) => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
}
async function js(expr) {
  const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.text + " in: " + expr);
  return r.result?.result?.value;
}

await send("Page.enable");
await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: URL_ });
await sleep(1500);

await send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
const t0 = Date.now();
const timeline = [];
// Model waits are squeezed to at most MAX_WAIT seconds in the video.
const MAX_WAIT = 1.6;

async function scene(n, title, sub, extra = "") {
  timeline.push({ abs: Date.now() / 1000, text: title, sub });
  await js(`studio.scene(${n}, ${JSON.stringify(title)}, ${JSON.stringify(sub)}, ${JSON.stringify(extra)})`);
}
async function say(text) {
  const r = await js(`studio.send(${JSON.stringify(text)})`);
  if (r?.error) { chrome.kill(); throw new Error("bot returned an error, record again"); }
  return r.reply;
}
const clear = () => js("studio.clearCards()");

const tomorrow = new Date(Date.now() + 86400000);
const day = tomorrow.getDay() === 0 ? "on Monday" : "tomorrow";

await sleep(600);
await scene(0, "A chat assistant for a cleaning company",
  "It quotes exact prices, finds free time and books cleanings. Here is a real conversation.");
await sleep(3400);

await scene(1, "An exact price, not a guess", "The model has no price list. It calls the pricing code and repeats the result.");
await sleep(1200);
await say("How much is a deep clean for a 3-bedroom, 2 bathrooms? And the oven too.");
await sleep(4200);

await clear();
await scene(2, "Discounts come from the same code", "A weekly plan is recalculated, not estimated.");
await sleep(1000);
await say("What if I book it weekly?");
await sleep(3800);

await clear();
await scene(3, "Real free time slots", "The assistant asks the booking system. In production this is the company's own booking API.");
await sleep(1000);
await say(`Any free time ${day} in Denver?`);
await sleep(3600);

await clear();
await scene(4, "A booking request in one message", "The request goes to the booking system, and the lead goes to the CRM through n8n.");
await sleep(1000);
let r = await say("The earliest one works. I'm Anna Lee, 512-555-0143. Deep clean as above, one time.");
if (!/REQ-\d+/.test(r)) {
  await sleep(1800);
  r = await say("Yes, please book it.");
}
await sleep(4200);

await clear();
await scene(5, "No rule, no guess", "Prices cover homes up to 4 bedrooms. For a bigger house the assistant hands the quote to a manager.");
await sleep(1000);
await say("And how much for a 6-bedroom house?");
await sleep(3800);

await clear();
await scene(6, "A made-up price never reaches the customer",
  "Every dollar amount in a reply is compared with what the code returned. If one does not match, the reply is blocked.");
await sleep(1400);
await js("studio.fake()");
await sleep(5600);

await clear();
await scene(0, "Built with Node.js and the Claude API",
  "Tool use for prices and booking, a price check on every reply, unit tests for both.",
  `<div class="stack"><span>Node.js</span><span>Express</span><span>Claude API</span><span>Tool use</span><span>n8n webhook</span><span>Unit tests</span></div>`);
await sleep(4200);

const busy = await js("studio.waits()");
const tEnd = Date.now() / 1000;
await send("Page.stopScreencast");
await sleep(300);
ws.close();
chrome.kill();

// Video time: real time with every long model wait squeezed to MAX_WAIT seconds.
function vt(t) {
  let cut = 0;
  for (const [a, b] of busy) {
    const len = b - a;
    if (len <= MAX_WAIT || t <= a) continue;
    cut += (Math.min(t, b) - a) * (1 - MAX_WAIT / len);
  }
  return t - cut;
}
// Frames arrive only when something changes: give each its (squeezed) duration.
const list = frames.map((f, i) => {
  const next = frames[i + 1]?.t ?? tEnd;
  return `file '${f.file.replace(/\\/g, "/")}'\nduration ${Math.max(0.001, vt(next) - vt(f.t)).toFixed(3)}`;
});
const v0 = vt(frames[0].t);
for (const c of timeline) { c.at = +(vt(c.abs) - v0).toFixed(2); delete c.abs; }
list.push(`file '${frames.at(-1).file.replace(/\\/g, "/")}'`);
writeFileSync(`${OUT}/frames.txt`, list.join("\n"));
writeFileSync(`${OUT}/timeline.json`, JSON.stringify(timeline, null, 2));

execFileSync("ffmpeg", [
  "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", `${OUT}/frames.txt`,
  "-vf", "fps=30,format=yuv420p", "-c:v", "libx264", "-crf", "18", "-preset", "medium", "-movflags", "+faststart",
  `${OUT}/demo.mp4`,
], { stdio: "inherit" });
console.log(`frames: ${frames.length}, length: ${((Date.now() - t0) / 1000).toFixed(1)} s -> ${OUT}/demo.mp4`);
