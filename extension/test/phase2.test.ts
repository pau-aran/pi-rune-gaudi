import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { Change, LineEntity, TextEntity } from "../extensions/gaudi/protocol.ts";
import { createFakeAddinServer, type FakeAddinServer } from "../fake-addin/server.ts";
import { createExtensionHarness } from "./harness.ts";

describe("Phase 2: edit, undo, command, confirmations, turn messages, and WS events", () => {
  let server: FakeAddinServer;
  const prevUrl = process.env.GAUDI_ADDIN_URL;
  const prevToken = process.env.GAUDI_ADDIN_TOKEN;

  beforeEach(() => {
    server = createFakeAddinServer({ token: "phase2-token" });
    process.env.GAUDI_ADDIN_URL = server.url;
    process.env.GAUDI_ADDIN_TOKEN = server.token;
  });

  afterEach(() => {
    server.stop();
    if (prevUrl === undefined) delete process.env.GAUDI_ADDIN_URL;
    else process.env.GAUDI_ADDIN_URL = prevUrl;
    if (prevToken === undefined) delete process.env.GAUDI_ADDIN_TOKEN;
    else process.env.GAUDI_ADDIN_TOKEN = prevToken;
  });

  test("gaudi_edit confirmation: cancel, Apply once, Allow edits for this session, and no-UI block", async () => {
    const h = createExtensionHarness();

    // No UI blocks
    h.ui.hasUI = false;
    const blocked = await h.callTool("gaudi_edit", {
      label: "Mover tabique",
      ops: [{ op: "move", handles: ["102"], delta: [200, 0] }],
    });
    expect(blocked.isError).toBe(true);
    expect((server.drawing.entities.get("102") as LineEntity).start).toEqual([4500, 300]);

    // Cancel declines without mutating
    h.ui.hasUI = true;
    h.ui.selectResult = "Cancel";
    const cancelled = await h.callTool("gaudi_edit", {
      label: "Mover tabique",
      ops: [{ op: "move", handles: ["102"], delta: [200, 0] }],
    });
    expect(cancelled.isError).toBe(true);
    expect(h.ui.selectCalls).toHaveLength(1);
    expect((server.drawing.entities.get("102") as LineEntity).start).toEqual([4500, 300]);

    // Apply prompts again next time
    h.ui.selectResult = "Apply";
    const once = await h.callTool("gaudi_edit", {
      label: "Mover tabique 20 cm",
      ops: [{ op: "move", handles: ["102"], delta: [200, 0] }],
    });
    expect(once.isError).toBeUndefined();
    expect(h.ui.selectCalls).toHaveLength(2);
    expect((server.drawing.entities.get("102") as LineEntity).start).toEqual([4700, 300]);

    // Allow for this session skips subsequent prompts
    h.ui.selectResult = "Allow edits for this session";
    await h.callTool("gaudi_edit", {
      label: "Segundo ajuste",
      ops: [{ op: "move", handles: ["102"], delta: [-100, 0] }],
    });
    expect(h.ui.selectCalls).toHaveLength(3);

    const third = await h.callTool("gaudi_edit", {
      label: "Tercer ajuste",
      ops: [{ op: "move", handles: ["102"], delta: [-100, 0] }],
    });
    expect(third.isError).toBeUndefined();
    expect(h.ui.selectCalls).toHaveLength(3);
    expect((server.drawing.entities.get("102") as LineEntity).start).toEqual([4500, 300]);

    // session_start resets session approval
    await h.emit("session_start", { reason: "new" });
    h.ui.selectResult = "Cancel";
    const afterReset = await h.callTool("gaudi_edit", {
      label: "Post reset",
      ops: [{ op: "move", handles: ["102"], delta: [50, 0] }],
    });
    expect(afterReset.isError).toBe(true);
    expect(h.ui.selectCalls).toHaveLength(4);
  });

  test("gaudi_edit supports all 11 operations and enforces 'other' restrictions", async () => {
    const h = createExtensionHarness();
    h.ui.selectResult = "Allow edits for this session";

    // layer create, add line + hatch, move, copy, rotate, scale, mirror, offset, stretch, set, delete
    const res = await h.callTool("gaudi_edit", {
      label: "Batería de operaciones",
      ops: [
        { op: "layer", action: "create", name: "AUX", props: { color: 5 } },
        { op: "add", entity: { type: "line", layer: "AUX", start: [0, 0], end: [1000, 0] } },
        { op: "add", entity: { type: "hatch", layer: "SOMBRAS", pattern: "SOLID", boundary: ["112"] } },
        { op: "copy", handles: ["102"], delta: [100, 0] },
        { op: "rotate", handles: ["106"], base: [6100, 3500], angle: 90 },
        { op: "scale", handles: ["11A"], base: [2400, 4800], factor: 2 },
        { op: "mirror", handles: ["104"], line: [[4500, 0], [4500, 6800]], keep: true },
        { op: "offset", handle: "105", distance: 100, side: [6000, 4000] },
        { op: "stretch", window: [4400, 2400, 4600, 2600], delta: [0, 200] },
        { op: "set", handles: ["114"], props: { text: "COCINA REFORMADA", height: 220 } },
        { op: "set", handles: ["108"], props: { attributes: { MARCA: "P-02B" } } },
        { op: "move", handles: ["11D"], delta: [100, 50] },
        { op: "delete", handles: ["11D"] },
      ],
    });
    expect(res.isError).toBeUndefined();
    const changes = (res.details as { changes: Change[] }).changes;

    expect(server.drawing.layers.has("AUX")).toBe(true);
    expect(changes.some((c) => c.kind === "added" && c.type === "hatch")).toBe(true);
    expect(changes.some((c) => c.kind === "deleted" && c.handle === "11D")).toBe(true);
    expect((server.drawing.entities.get("114") as TextEntity).text).toBe("COCINA REFORMADA");
    expect((server.drawing.entities.get("102") as LineEntity).end).toEqual([4500, 2700]); // stretched endpoint
    expect((server.drawing.entities.get("106") as LineEntity).end).toEqual([3100, 3500]); // rotated 90° CCW

    // layer rename & delete
    const layerRes = await h.callTool("gaudi_edit", {
      label: "Renombrar y limpiar capa",
      ops: [
        { op: "layer", action: "rename", name: "AUX", props: { newName: "AUX2" } },
        { op: "layer", action: "set", name: "AUX2", props: { on: false } },
      ],
    });
    expect(layerRes.isError).toBeUndefined();
    expect(server.drawing.layers.has("AUX2")).toBe(true);
    expect(server.drawing.layers.get("AUX2")?.on).toBe(false);

    // Unsupported op on 'other' fails cleanly
    const otherServer = createFakeAddinServer({ token: "phase2-token" });
    process.env.GAUDI_ADDIN_URL = otherServer.url;
    try {
      const badOther = await h.callTool("gaudi_edit", {
        label: "Rotar spline",
        ops: [{ op: "rotate", handles: ["11D"], base: [0, 0], angle: 45 }],
      });
      expect(badOther.isError).toBe(true);
      expect((badOther.details as { error: { code: string; message: string } }).error.code).toBe("invalid");
      expect((badOther.details as { error: { message: string } }).error.message).toContain("op 0");
    } finally {
      otherServer.stop();
    }
  });

  test("gaudi_edit is atomic: failure on op 1 rolls back op 0 and reports op index", async () => {
    const h = createExtensionHarness();
    h.ui.selectResult = "Apply";

    const res = await h.callTool("gaudi_edit", {
      label: "Lote fallido",
      ops: [
        { op: "move", handles: ["102"], delta: [300, 0] },
        { op: "delete", handles: ["NONEXISTENT"] },
      ],
    });
    expect(res.isError).toBe(true);
    const err = (res.details as { error: { code: string; message: string } }).error;
    expect(err.code).toBe("not_found");
    expect(err.message).toContain("op 1");
    // Op 0 was rolled back
    expect((server.drawing.entities.get("102") as LineEntity).start).toEqual([4500, 300]);
  });

  test("gaudi_undo undoes single batch, full multi-batch turn, and rejects after external user edit", async () => {
    const h = createExtensionHarness();
    h.ui.selectResult = "Allow edits for this session";

    await h.emit("agent_start");
    await h.callTool("gaudi_edit", {
      label: "Paso 1",
      ops: [{ op: "move", handles: ["102"], delta: [100, 0] }],
    });
    await h.callTool("gaudi_edit", {
      label: "Paso 2",
      ops: [{ op: "move", handles: ["102"], delta: [200, 0] }],
    });
    await h.callTool("gaudi_edit", {
      label: "Paso 3",
      ops: [{ op: "move", handles: ["102"], delta: [50, 0] }],
    });
    expect((server.drawing.entities.get("102") as LineEntity).start).toEqual([4850, 300]);

    // Undo single batch (#3)
    const undoOne = await h.callTool("gaudi_undo", { scope: "batch" });
    expect(undoOne.isError).toBeUndefined();
    expect((undoOne.details as { undone: number[] }).undone).toEqual([3]);
    expect((server.drawing.entities.get("102") as LineEntity).start).toEqual([4800, 300]);

    // Undo rest of the turn (#2 and #1)
    const undoTurn = await h.callTool("gaudi_undo", { scope: "turn" });
    expect(undoTurn.isError).toBeUndefined();
    expect((undoTurn.details as { undone: number[] }).undone).toEqual([2, 1]);
    expect((server.drawing.entities.get("102") as LineEntity).start).toEqual([4500, 300]);

    // External user edit invalidates undo stack
    await h.callTool("gaudi_edit", {
      label: "Paso 4",
      ops: [{ op: "move", handles: ["102"], delta: [100, 0] }],
    });
    server.drawing.markExternalUserEdit();
    const undoFail = await h.callTool("gaudi_undo", { scope: "batch" });
    expect(undoFail.isError).toBe(true);
    expect((undoFail.details as { error: { code: string } }).error.code).toBe("invalid");
  });

  test("gaudi_command always asks confirmation even after session edit approval, and executes command/lisp", async () => {
    const h = createExtensionHarness();
    h.ui.selectResult = "Allow edits for this session";
    await h.callTool("gaudi_edit", {
      label: "Enable session",
      ops: [{ op: "move", handles: ["102"], delta: [0, 0] }],
    });

    // Reject both or neither
    const invalid = await h.callTool("gaudi_command", { command: "_ZOOM _E", lisp: "(+ 1 2)" });
    expect(invalid.isError).toBe(true);
    expect(h.ui.confirmCalls).toHaveLength(0);

    // Declined
    h.ui.confirmResult = false;
    const declined = await h.callTool("gaudi_command", { command: "_ZOOM _E " });
    expect(declined.isError).toBe(true);
    expect(h.ui.confirmCalls).toHaveLength(1);

    // Approved lisp
    h.ui.confirmResult = true;
    const lisp = await h.callTool("gaudi_command", { lisp: "(+ 1 2)" });
    expect(lisp.isError).toBeUndefined();
    expect((lisp.details as { output: string }).output).toBe("3");
    expect(h.ui.confirmCalls).toHaveLength(2);

    // Approved command still prompts again
    const cmd = await h.callTool("gaudi_command", { command: "_ZOOM _E " });
    expect(cmd.isError).toBeUndefined();
    expect((cmd.details as { output: string }).output).toContain("_ZOOM _E");
    expect(h.ui.confirmCalls).toHaveLength(3);
  });

  test("WebSocket broadcasts changes on edit and undone on undo, and extension emits gaudi.turn messages", async () => {
    const h = createExtensionHarness();
    h.ui.selectResult = "Allow edits for this session";

    const wsUrl = `${server.url.replace("http://", "ws://")}/v1/events?token=${server.token}`;
    const events: Array<Record<string, unknown>> = [];

    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("WS open timeout")), 3000);
      ws.onmessage = (ev) => {
        const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
        events.push(msg);
        if (msg.type === "status") {
          clearTimeout(timer);
          resolve();
        }
      };
      ws.onerror = reject;
    });

    const waitForEvent = (type: string) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${type}`)), 3000);
        ws.onmessage = (ev) => {
          const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
          events.push(msg);
          if (msg.type === type) {
            clearTimeout(timer);
            resolve(msg);
          }
        };
      });

    await h.emit("agent_start");
    const changesPromise = waitForEvent("changes");
    const editRes = await h.callTool("gaudi_edit", {
      label: "Mover tabique",
      ops: [{ op: "move", handles: ["102"], delta: [200, 0] }],
    });
    const changesEv = await changesPromise;
    expect(changesEv).toMatchObject({ type: "changes", batch: 1, label: "Mover tabique" });

    // Edit result and WS changes event both include before/after images sharing the same 10%-padded window
    const editDetails = editRes.details as {
      before: { id: string; url: string; window: number[]; width: number; height: number };
      after: { id: string; url: string; window: number[]; width: number; height: number };
    };
    expect(editDetails.before).toBeTruthy();
    expect(editDetails.after).toBeTruthy();
    expect(editDetails.before.window).toEqual(editDetails.after.window);
    // Handle 102 moved from x=4500 to x=4700, y=300..2500 -> dx=200 (10%=20), dy=2200 (10%=220)
    expect(editDetails.before.window).toEqual([4480, 80, 4720, 2720]);
    expect((changesEv as { before: unknown }).before).toEqual(editDetails.before);
    expect((changesEv as { after: unknown }).after).toEqual(editDetails.after);

    const beforeResp = await fetch(editDetails.before.url);
    const afterResp = await fetch(editDetails.after.url);
    expect(beforeResp.status).toBe(200);
    expect(afterResp.status).toBe(200);
    expect(beforeResp.headers.get("content-type")).toBe("image/png");
    const beforeBuf = Buffer.from(await beforeResp.arrayBuffer());
    const afterBuf = Buffer.from(await afterResp.arrayBuffer());
    expect([...beforeBuf.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    expect(Buffer.compare(beforeBuf, afterBuf)).not.toBe(0);

    const undonePromise = waitForEvent("undone");
    await h.callTool("gaudi_undo", { scope: "batch" });
    const undoneEv = await undonePromise;
    expect(undoneEv).toMatchObject({ type: "undone", batches: [1] });
    ws.close();

    await h.emit("agent_settled");
    expect(h.sentMessages.map((m) => ({ customType: m.customType, details: m.details }))).toEqual([
      { customType: "gaudi.turn", details: { phase: "start", turn: (changesEv as { turn: string }).turn } },
      { customType: "gaudi.turn", details: { phase: "end", turn: (changesEv as { turn: string }).turn } },
    ]);

    // context hook filters gaudi.turn messages without touching other messages
    const unchanged = await h.emit("context", {
      messages: [{ role: "user", content: "hola" }],
    });
    expect(unchanged).toBeUndefined();

    const filtered = await h.emit("context", {
      messages: [
        { role: "user", content: "hola" },
        { role: "custom", customType: "gaudi.turn", content: [], display: false },
      ],
    });
    expect(filtered).toEqual({ messages: [{ role: "user", content: "hola" }] });
  });
});
