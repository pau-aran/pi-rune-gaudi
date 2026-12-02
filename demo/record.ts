// Plays the demo's story on Pi Rune through OpenCode Drive and records it: the app's frames
// (ui.captureImage), and a timeline of the pointer, the clicks and the AutoCAD window's view.
// usage: record.ts <session id> <frames dir>
import { mkdirSync, rmSync } from "node:fs";

const [session, dir] = process.argv.slice(2) as [string, string];
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });

// ── Drive ────────────────────────────────────────────────────────────────────────────────────
const ws = new WebSocket("ws://127.0.0.1:47700");
const replies = new Map<number, (m: { result?: any; error?: { message: string } }) => void>();
let nextId = 0;
ws.onmessage = (e) => {
  const m = JSON.parse(String(e.data));
  replies.get(m.id)?.(m);
  replies.delete(m.id);
};
await new Promise((r) => (ws.onopen = r));
async function call(method: string, params: object = {}): Promise<any> {
  const id = ++nextId;
  const m = await new Promise<{ result?: any; error?: { message: string } }>((r) => {
    replies.set(id, r);
    ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
  });
  if (m.error) throw new Error(`${method}: ${m.error.message}`);
  return m.result;
}
await call("simulation.handshake", { client: { name: "gaudi-demo", version: "1" }, offeredVersions: [1], expectedRole: "ui", requiredCapabilities: [] });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Element = { id: string; x: number; y: number; width: number; height: number };

// The first element whose id is `id`, or contains it; waits for it to show.
async function find(id: string, timeout = 20_000): Promise<Element> {
  for (const end = Date.now() + timeout; Date.now() < end; await sleep(100)) {
    const { elements } = (await call("ui.state")) as { elements: Element[] };
    const el = elements.find((e) => e.id === id) ?? elements.find((e) => e.id.includes(id));
    if (el) return el;
  }
  throw new Error(`no element ${id}`);
}
async function waitText(text: string, timeout = 30_000) {
  for (const end = Date.now() + timeout; Date.now() < end; await sleep(100)) if (await call("ui.matches", { text })) return;
  throw new Error(`no text ${text}`);
}

// ── Timeline ─────────────────────────────────────────────────────────────────────────────────
let t0 = 0;
const now = () => (performance.now() - t0) / 1000;
const timeline = {
  pointer: [] as Array<[t: number, x: number, y: number]>,
  clicks: [] as number[],
  typing: [] as Array<[start: number, end: number]>,
  views: [] as Array<[t: number, view: string]>,
  frames: [] as Array<[t: number, file: string]>,
};
let pointer = { x: 520, y: 520 };
let view = "desconectado";
const show = (name: string) => {
  view = name;
  timeline.views.push([now(), name]);
};

let recording = false;
async function captureLoop() {
  for (let n = 0; recording; n++) {
    const t = now();
    const { data } = await call("ui.captureImage");
    const file = `${dir}/${String(n).padStart(5, "0")}.png`;
    await Bun.write(file, Buffer.from(data, "base64"));
    timeline.frames.push([t, file]);
  }
}

// ── The pointer and the keyboard, at human speed ─────────────────────────────────────────────
const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);
async function moveTo(x: number, y: number) {
  const from = { ...pointer };
  if (Math.hypot(x - from.x, y - from.y) < 2) return;
  const ms = Math.min(1100, 350 + Math.hypot(x - from.x, y - from.y) * 0.9);
  const start = performance.now();
  for (let k = 0; k < 1; ) {
    k = Math.min(1, (performance.now() - start) / ms);
    const e = ease(k);
    // A slight arc, as a hand moves.
    const arc = Math.sin(Math.PI * k) * Math.min(40, Math.hypot(x - from.x, y - from.y) * 0.08);
    pointer = { x: from.x + (x - from.x) * e, y: from.y + (y - from.y) * e - arc };
    timeline.pointer.push([now(), pointer.x, pointer.y]);
    call("ui.mouse", { action: "move", x: Math.round(pointer.x), y: Math.round(pointer.y) });
    await sleep(30);
  }
}
async function click(el: Element, dx = 0.5, dy = 0.5) {
  await moveTo(el.x + el.width * dx, el.y + el.height * dy);
  await sleep(180);
  const at = { x: Math.round(pointer.x), y: Math.round(pointer.y) };
  timeline.clicks.push(now());
  await call("ui.mouse", { action: "down", ...at });
  await sleep(90);
  await call("ui.mouse", { action: "up", ...at });
}
async function type(text: string) {
  const start = now();
  for (const c of text) {
    await call("ui.type", { text: c });
    await sleep(55 + Math.random() * 70 + (c === " " ? 40 : 0) + (/[,.?]/.test(c) ? 180 : 0));
  }
  timeline.typing.push([start, now()]);
}

// ── The AutoCAD window follows the add-in's operations ───────────────────────────────────────
let turn = "connect";
let listening = () => {};
async function follow(addin: Bun.Subprocess<"ignore", "pipe", "inherit">) {
  const decoder = new TextDecoder();
  for await (const chunk of addin.stdout) {
    for (const line of decoder.decode(chunk).split("\n")) {
      if (line.startsWith("fake add-in on")) listening();
      if (line === "op query" && turn === "areas" && view === "conectado") show("consulta");
      if (line === "op show" && turn === "areas") show("superficies");
      if (line === "op edit") show("aplicado");
      if (line === "op show" && turn === "edit") show("zoom");
      if (line === "op undo") show("deshecho");
    }
  }
}

// ── Before recording: the session open, its Gaudi panel showing, AutoCAD not found yet ───────
await click(await find("search"));
await click(await find(`palette-row-session:${session}`));
await click(await find("side-toggle"));
await click(await find("side-launch-gaudi-main"));
await waitText("Buscar AutoCAD");
await moveTo(520, 560);
await sleep(1500);

// ── The story ────────────────────────────────────────────────────────────────────────────────
t0 = performance.now();
timeline.pointer.length = 0;
timeline.clicks.length = 0;
recording = true;
const capturing = captureLoop();
show("desconectado");
timeline.pointer.push([0, pointer.x, pointer.y]);
await sleep(2600);

// The architect loads the add-in in AutoCAD, then asks Pi Rune to look for it. The add-in starts
// once the pointer is on the button, so the panel's own retry doesn't find it first.
show("conectando");
const search = await find("gaudi-search");
await moveTo(search.x + search.width / 2, search.y + search.height / 2);
await sleep(300);
const started = new Promise<void>((r) => (listening = r));
const addin = Bun.spawn(["bun", "run", `${import.meta.dir}/addin.ts`], { stdout: "pipe", stderr: "inherit" });
void follow(addin);
await started;
await click(search);
await waitText("Unidades");
show("conectado");
await sleep(2200);

// Scene 2: the useful area of each room.
turn = "areas";
await click(await find("prompt"));
await sleep(300);
await type("¿Cuántos m² útiles tiene cada estancia? Hazme una tabla.");
await sleep(400);
await call("ui.press", { key: "enter" });
await waitText("63,76 m²");
await moveTo(560, 620);
await sleep(4500);

// Scene 3: move the tabique, confirm, see the changes, show one in AutoCAD, undo the turn.
turn = "edit";
await click(await find("prompt"));
await sleep(300);
await type("Mueve el tabique entre cocina y salón 20 cm hacia el salón y actualiza las cotas.");
await sleep(400);
await call("ui.press", { key: "enter" });
await find("q-opt-0", 30_000);
show("propuesta");
await sleep(2500);
await click(await find("q-opt-0"), 0.15);
await sleep(400);
await click(await find("q-next"));
await moveTo(1010, 520);
await waitText("¿los actualizo?");
await sleep(2500);
await click(await find("batch-7/#0/#1"));
await sleep(1600);
await click(await find("batch-7/#0/#2"));
await sleep(1200);
await click(await find("change-1F4C/#2/#0"));
await sleep(3000);
await click(await find("gaudi-undo"));
await sleep(3500);

recording = false;
await capturing;
addin.kill();
await Bun.write(`${dir}/timeline.json`, JSON.stringify(timeline));
console.log(`recorded ${timeline.frames.length} frames over ${now().toFixed(1)} s`);
process.exit(0);
