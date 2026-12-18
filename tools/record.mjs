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

// Caption card and camera, added only for the recording.
// The camera scales <body>; the caption lives outside <body>, so it never zooms.
await js(`(() => {
  const s = document.createElement("style");
  s.textContent = \`
    .toggle { display: none !important; }
    html, body { height: 100%; overflow: hidden; }
    body { transform-origin: 0 0; transition: transform 1100ms cubic-bezier(0.65,0,0.35,1); }
    #cap { position: fixed; left: 48px; bottom: 48px; max-width: 540px; padding: 20px 24px; border-radius: 16px;
           background: rgba(255,255,255,0.94); box-shadow: 0 1px 2px rgba(0,0,0,0.06), 0 12px 32px rgba(0,0,0,0.12);
           font: 600 30px/1.25 ui-sans-serif, "Segoe UI", sans-serif; letter-spacing: -0.01em; color: #1d1f1c; z-index: 10;
           transition: opacity 220ms cubic-bezier(0.23,1,0.32,1), transform 220ms cubic-bezier(0.23,1,0.32,1); }
    #cap.hide { opacity: 0; transform: translateY(6px); }
    #cap small { display: block; font-weight: 400; font-size: 20px; line-height: 1.35; color: #5f635c; margin-top: 8px; }\`;
  document.head.appendChild(s);
  const d = document.createElement("div"); d.id = "cap"; d.className = "hide"; document.documentElement.appendChild(d);

  // Camera: frame an element (or its lower part) and keep the frame inside the page.
  let cur = { s: 1, x: 0, y: 0 };
  window.cam = (sel, opts = {}) => {
    const W = innerWidth, H = innerHeight, b = document.body;
    if (!sel) { cur = { s: 1, x: 0, y: 0 }; b.style.transform = ""; return; }
    const el = document.querySelector(sel);
    let r = el.getBoundingClientRect();
    if (opts.last) {
      const kids = [...el.children].slice(-opts.last).map((k) => k.getBoundingClientRect());
      const L = Math.min(...kids.map((k) => k.left)), T = Math.min(...kids.map((k) => k.top));
      r = { left: L, top: T, width: Math.max(...kids.map((k) => k.right)) - L, height: Math.max(...kids.map((k) => k.bottom)) - T };
    }
    // Undo the current transform to get page coordinates.
    let x0 = (r.left - cur.x) / cur.s, y0 = (r.top - cur.y) / cur.s, w = r.width / cur.s, h = r.height / cur.s;
    if (opts.bottom) { y0 += h - opts.bottom; h = opts.bottom; }
    const pad = opts.pad ?? 36;
    const sc = Math.min(W / (w + pad * 2), H / (h + pad * 2), opts.max ?? 1.8);
    let tx = W / 2 - sc * (x0 + w / 2), ty = H / 2 - sc * (y0 + h / 2);
    tx = Math.min(0, Math.max(W - sc * W, tx));
    ty = Math.min(0, Math.max(H - sc * H, ty));
    cur = { s: sc, x: tx, y: ty };
    b.style.transform = "translate(" + tx + "px," + ty + "px) scale(" + sc + ")";
  };
  window.caption = (t, sub) => new Promise((res) => {
    d.classList.add("hide");
    setTimeout(() => { d.innerHTML = ""; d.append(t); if (sub) { const s = document.createElement("small"); s.textContent = sub; d.append(s); } d.classList.remove("hide"); res(); }, 230);
  });
})()`);

await send("Page.startScreencast", { format: "jpeg", quality: 90, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
const t0 = Date.now();
const timeline = [];
// Waits for the model: each one is squeezed to at most MAX_WAIT seconds in the video.
const busy = [];
const MAX_WAIT = 2;

async function caption(text, sub = "") {
  timeline.push({ abs: Date.now() / 1000, text, sub });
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
  const busyFrom = Date.now() / 1000;
  for (let i = 0; i < 240 && (await js("demo.isBusy()")); i++) await sleep(250);
  busy.push([busyFrom, Date.now() / 1000]);
  const reply = await js(`[...document.querySelectorAll(".m.bot")].at(-1).textContent`);
  if (/unavailable/i.test(reply)) { chrome.kill(); throw new Error("bot returned an error, record again"); }
  return reply;
}

const tomorrow = new Date(Date.now() + 86400000);
const day = tomorrow.getDay() === 0 ? "on Monday" : "tomorrow";

// Camera shots: the chat while the customer types and the bot answers,
// then the lower part of the "inside" panel, where the newest tool calls are.
const CHAT = () => js(`cam("#chat")`);
const INSIDE = () => js(`cam("#log", { last: 2, max: 1.9, pad: 48 })`);
const WIDE = () => js(`cam()`);

async function scene(title, sub, text, insideHold = 3200) {
  await caption(title, sub);
  await CHAT();
  await sleep(1200);
  const r = await typeAndSend(text);
  await sleep(2600);
  await INSIDE();
  await sleep(insideHold);
  return r;
}

await sleep(800);
await caption("Website chat for a cleaning company", "Answers from the FAQ and price list, checks free slots, books, sends leads to n8n.");
await sleep(2600);
await js("demo.openChat()");
await sleep(900);
await js("demo.setInside(true)");
await caption("Dark panel: what happens inside", "Every price is calculated by code. The model only repeats it.");
await sleep(2800);

await scene("1. A price question", "",
  "How much is a deep clean for a 3-bedroom, 2 bathrooms? And the oven too.");

await scene("2. Follow-up: weekly discount", "The discount is computed by the same pricing function.",
  "What if I book it weekly?");

await scene("3. Free slots from the booking system", "In production this is a call to their PHP booking API.",
  `Any free time ${day} in Denver?`, 2600);

await caption("4. Booking request + lead to n8n", "n8n then adds the contact to HubSpot, notifies a manager, sends a follow-up email.");
await CHAT();
await sleep(1200);
let r = await typeAndSend("The earliest one works. I'm Anna Lee, 512-555-0143. Deep clean as above.");
if (!/REQ-\d+/.test(r)) {
  await sleep(2200);
  r = await typeAndSend("Yes, please book it.");
}
await sleep(2600);
await INSIDE();
await sleep(3600);

await scene("5. Something the price list doesn't cover", "No guessing: it goes to a manager.",
  "And how much for a 6-bedroom house?", 2400);

await caption("6. If the model ever invents a price", "The check compares every $ amount with what the tools returned. A wrong number never reaches the customer.");
await js("demo.fake()");
await sleep(5500);

await WIDE();
await caption("Covered by tests", "Pricing and the price check run as unit tests on every change.");
await sleep(3800);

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
