// The fake add-in with the demo's drawing. Its images are crops of the mock's AutoCAD (views.sh)
// instead of its own wireframe render, so the panel shows the same plan as the AutoCAD window.
import { FakeDrawing } from "../extension/fake-addin/drawing.ts";
import { createFakeAddinServer } from "../extension/fake-addin/server.ts";
import { seed } from "./seed.ts";

const views = `${import.meta.dir}/out/views`;
const png = (name: string) => new Uint8Array(require("node:fs").readFileSync(`${views}/${name}.png`));
// Width and height from the PNG header.
const size = (data: Uint8Array) => {
  const view = new DataView(data.buffer, data.byteOffset);
  return { width: view.getUint32(16), height: view.getUint32(20) };
};

type Entities = Map<string, { points?: number[][] }>;
const proto = FakeDrawing.prototype as unknown as { renderRegion: (e: Entities, l: unknown, w: number[]) => unknown };
proto.renderRegion = function (entities, _layers, window) {
  const moved = entities.get("1F4C")?.points?.[0]?.[0] !== 5400;
  const whole = window[2] - window[0] > 10000;
  const data = png(`${whole ? "plan" : "zone"}-${moved ? "after" : "before"}`);
  return { png: data, ...size(data) };
};

// Each operation on stdout, so the recorder switches the AutoCAD window when the drawing changes.
const methods = FakeDrawing.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
for (const op of ["query", "show", "edit", "undo", "snapshot"]) {
  const original = methods[op]!;
  methods[op] = function (this: unknown, ...args: unknown[]) {
    const result = original.apply(this, args);
    console.log(`op ${op}`);
    return result;
  };
}

const server = createFakeAddinServer({ port: Number(process.env.GAUDI_FAKE_PORT ?? 47702), token: "gaudi-dev-token", seed });
// The mock's batch number ("lote 7").
(server.drawing as unknown as { nextBatch: number }).nextBatch = 7;
console.log(`fake add-in on ${server.url}`);
