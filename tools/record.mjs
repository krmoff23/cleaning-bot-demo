// Records the demo video from the running app (real model, real tool calls).
// Usage: node tools/record.mjs [chromePath]
// Needs the server running on http://localhost:3000 with API access.
// Output: recording/demo.mp4 (silent, with captions) and recording/timeline.json
// (when each caption appears, to record a voice-over against).
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const OUT = `${ROOT}recording`;
const FRAMES = `${OUT}/frames`;
const CHROME = process.argv[2] || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL_ = process.env.DEMO_URL || "http://localhost:3000";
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

// Caption bar, added only for the recording.
await js(`(() => {
  const s = document.createElement("style");
  s.textContent = \`
    .toggle { display: none !important; }
    #cap { position: fixed; left: 48px; bottom: 56px; width: 900px; font: 600 30px/1.3 ui-sans-serif, "Segoe UI", sans-serif;
           letter-spacing: -0.01em; color: #1d1f1c; transition: opacity 220ms cubic-bezier(0.23,1,0.32,1), transform 220ms cubic-bezier(0.23,1,0.32,1); }
    #cap.hide { opacity: 0; transform: translateY(6px); }
    #cap small { display: block; font-weight: 400; font-size: 20px; color: #6b6f68; margin-top: 6px; }\`;
  document.head.appendChild(s);
  const d = document.createElement("div"); d.id = "cap"; d.className = "hide"; document.body.appendChild(d);
  window.caption = (t, sub) => new Promise((res) => {
    d.classList.add("hide");
    setTimeout(() => { d.innerHTML = ""; d.append(t); if (sub) { const s = document.createElement("small"); s.textContent = sub; d.append(s); } d.classList.remove("hide"); res(); }, 230);
  });
})()`);

await send("Page.startScreencast", { format: "jpeg", quality: 90, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
const t0 = Date.now();
const timeline = [];

async function caption(text, sub = "") {
  timeline.push({ at: +((Date.now() - t0) / 1000).toFixed(2), text, sub });
  await js(`caption(${JSON.stringify(text)}, ${JSON.stringify(sub)})`);
}

async function typeAndSend(text) {
  await js(`(() => { const i = document.getElementById("input"); i.value = ""; i.focus(); })()`);
  for (const ch of text) {
    await js(`(() => { const i = document.getElementById("input"); i.value += ${JSON.stringify(ch)}; })()`);
    await sleep(28 + Math.random() * 30);
  }
  await sleep(350);
  await js(`document.getElementById("form").requestSubmit()`);
  await sleep(300);
  for (let i = 0; i < 240 && (await js("demo.isBusy()")); i++) await sleep(250);
  return js(`[...document.querySelectorAll(".m.bot")].at(-1).textContent`);
}

const tomorrow = new Date(Date.now() + 86400000);
const day = tomorrow.getDay() === 0 ? "on Monday" : "tomorrow";

await sleep(800);
await caption("Website chat for a cleaning company", "Answers from the FAQ and price list, checks free slots, books, sends leads to n8n.");
await sleep(2600);
await js("demo.openChat()");
await sleep(900);
await js("demo.setInside(true)");
await caption("Left: what happens inside", "Every price is calculated by code. The model only repeats it.");
await sleep(2600);

await caption("1. A price question");
await typeAndSend("How much is a deep clean for a 3-bedroom, 2 bathrooms? And the oven too.");
await sleep(3500);

await caption("2. Follow-up: weekly discount", "The discount is computed by the same pricing function.");
await typeAndSend("What if I book it weekly?");
await sleep(3500);

await caption("3. Free slots from the booking system", "In production this is a call to their PHP booking API.");
await typeAndSend(`Any free time ${day} in Denver?`);
await sleep(3000);

await caption("4. Booking request + lead to n8n", "n8n then adds the contact to HubSpot, notifies a manager, sends a follow-up email.");
let r = await typeAndSend("The earliest one works. I'm Anna Lee, 512-555-0143. Deep clean as above.");
if (!/REQ-\d+/.test(r)) {
  await sleep(2200);
  r = await typeAndSend("Yes, please book it.");
}
await sleep(3500);

await caption("5. Something the price list doesn't cover", "No guessing: it goes to a manager.");
await typeAndSend("And how much for a 6-bedroom house?");
await sleep(3500);

await caption("6. If the model ever invents a price", "The check compares every $ amount with what the tools returned. A wrong number never reaches the customer.");
await js("demo.fake()");
await sleep(5500);

await caption("Covered by tests", "Pricing and the price check run as unit tests on every change.");
await sleep(3500);

const tEnd = Date.now() / 1000;
await send("Page.stopScreencast");
await sleep(300);
ws.close();
chrome.kill();

// Frames arrive only when something changes: give each its real duration.
const list = frames.map((f, i) => {
  const next = frames[i + 1]?.t ?? tEnd;
  return `file '${f.file.replace(/\\/g, "/")}'\nduration ${Math.max(0.001, next - f.t).toFixed(3)}`;
});
list.push(`file '${frames.at(-1).file.replace(/\\/g, "/")}'`);
writeFileSync(`${OUT}/frames.txt`, list.join("\n"));
writeFileSync(`${OUT}/timeline.json`, JSON.stringify(timeline, null, 2));

execFileSync("ffmpeg", [
  "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", `${OUT}/frames.txt`,
  "-vf", "fps=30,format=yuv420p", "-c:v", "libx264", "-crf", "18", "-preset", "medium", "-movflags", "+faststart",
  `${OUT}/demo.mp4`,
], { stdio: "inherit" });
console.log(`frames: ${frames.length}, length: ${((Date.now() - t0) / 1000).toFixed(1)} s -> ${OUT}/demo.mp4`);
