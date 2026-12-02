import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { callAddin, discoverAddin } from "../extensions/gaudi/client.ts";
import type { InfoResult, StatusResult } from "../extensions/gaudi/protocol.ts";
import { createFakeAddinServer, type FakeAddinServer } from "../fake-addin/server.ts";
import { createExtensionHarness } from "./harness.ts";

describe("Phase 0: discovery, transport, status, info, and WS status events", () => {
  let server: FakeAddinServer;
  const prevUrl = process.env.GAUDI_ADDIN_URL;
  const prevToken = process.env.GAUDI_ADDIN_TOKEN;

  beforeAll(() => {
    server = createFakeAddinServer({ token: "test-secret-token" });
    process.env.GAUDI_ADDIN_URL = server.url;
    process.env.GAUDI_ADDIN_TOKEN = server.token;
  });

  afterAll(() => {
    server.stop();
    if (prevUrl === undefined) delete process.env.GAUDI_ADDIN_URL;
    else process.env.GAUDI_ADDIN_URL = prevUrl;
    if (prevToken === undefined) delete process.env.GAUDI_ADDIN_TOKEN;
    else process.env.GAUDI_ADDIN_TOKEN = prevToken;
  });

  beforeEach(() => {
    server.setBusy(false);
    server.setDocumentOpen(true);
    process.env.GAUDI_ADDIN_URL = server.url;
    process.env.GAUDI_ADDIN_TOKEN = server.token;
  });

  test("discoverAddin prefers GAUDI_ADDIN_URL + GAUDI_ADDIN_TOKEN over LOCALAPPDATA", async () => {
    const res = await discoverAddin({
      GAUDI_ADDIN_URL: "http://127.0.0.1:51234/",
      GAUDI_ADDIN_TOKEN: "tok-1",
      LOCALAPPDATA: "/nonexistent",
    });
    expect(res).toEqual({ ok: true, value: { url: "http://127.0.0.1:51234", token: "tok-1" } });
  });

  test("discoverAddin reads %LOCALAPPDATA%/Gaudi/addin.json and rejects bad protocol versions", async () => {
    const dir = await mkdtemp(join(tmpdir(), "gaudi-disc-"));
    try {
      await mkdir(join(dir, "Gaudi"), { recursive: true });
      await writeFile(
        join(dir, "Gaudi", "addin.json"),
        JSON.stringify({ protocol: 1, port: 54321, token: "file-tok", pid: 100, autocad: "2026" }),
      );
      const ok = await discoverAddin({ LOCALAPPDATA: dir });
      expect(ok).toEqual({ ok: true, value: { url: "http://127.0.0.1:54321", token: "file-tok" } });

      await writeFile(
        join(dir, "Gaudi", "addin.json"),
        JSON.stringify({ protocol: 2, port: 54321, token: "file-tok", pid: 100, autocad: "2026" }),
      );
      const bad = await discoverAddin({ LOCALAPPDATA: dir });
      expect(bad.ok).toBe(false);
      if (!bad.ok) {
        expect(bad.error._tag).toBe("AddinNotFoundError");
        expect(bad.error.message).toContain("protocol version");
        expect(bad.error.message).not.toContain("file-tok");
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("gaudi_status returns connected AutoCAD, active drawing, units, and layout", async () => {
    const h = createExtensionHarness();
    const res = await h.callTool("gaudi_status");
    expect(res.isError).toBeUndefined();
    const status = (res.details as { status: StatusResult }).status;
    expect(status.autocad).toBe("2026");
    expect(status.units).toBe("mm");
    expect(status.layout).toBe("Model");
    expect(status.busy).toBe(false);
    expect(status.documents).toHaveLength(1);
    expect(status.documents[0]?.name).toBe("vivienda-tipo.dwg");
    expect(status.documents[0]?.active).toBe(true);
  });

  test("gaudi_status works with no open document, while gaudi_info returns no_document", async () => {
    server.setDocumentOpen(false);
    const h = createExtensionHarness();

    const st = await h.callTool("gaudi_status");
    expect(st.isError).toBeUndefined();
    expect((st.details as { status: StatusResult }).status.documents).toEqual([]);

    const info = await h.callTool("gaudi_info");
    expect(info.isError).toBe(true);
    expect((info.details as { error: { code: string } }).error.code).toBe("no_document");
  });

  test("gaudi_info returns layers with counts, blocks, layouts, styles, and extents", async () => {
    const h = createExtensionHarness();
    const res = await h.callTool("gaudi_info");
    expect(res.isError).toBeUndefined();
    const info = (res.details as { info: InfoResult }).info;

    const tabiques = info.layers.find((l) => l.name === "TABIQUES");
    expect(tabiques).toMatchObject({ name: "TABIQUES", color: 3, count: 5, on: true, frozen: false, locked: false });

    const puerta80 = info.blocks.find((b) => b.name === "PUERTA_80");
    expect(puerta80).toEqual({ name: "PUERTA_80", count: 3 });

    expect(info.layouts.map((l) => l.name)).toEqual(["Model", "A1-Planta", "A3-Planta"]);
    expect(info.textStyles).toContain("ARIAL_25");
    expect(info.dimStyles).toContain("COTA_1_50");
    expect(info.extents[0]).toBe(-500);
    expect(info.extents[1]).toBe(-500);
    expect(info.extents[2]).toBeGreaterThanOrEqual(9600);
    expect(info.extents[3]).toBeGreaterThanOrEqual(6800);
  });

  test("rejects wrong token with unauthorized and reports busy state", async () => {
    const unauth = await callAddin("status", {}, { env: { GAUDI_ADDIN_URL: server.url, GAUDI_ADDIN_TOKEN: "wrong" } });
    expect(unauth.ok).toBe(false);
    if (!unauth.ok) {
      expect(unauth.error._tag).toBe("AddinProtocolError");
      if (unauth.error._tag === "AddinProtocolError") {
        expect(unauth.error.code).toBe("unauthorized");
        expect(unauth.error.status).toBe(401);
      }
    }

    server.setBusy(true);
    const busy = await callAddin("info", {});
    expect(busy.ok).toBe(false);
    if (!busy.ok && busy.error._tag === "AddinProtocolError") {
      expect(busy.error.code).toBe("busy");
      expect(busy.error.status).toBe(409);
    }
  });

  test("WebSocket /v1/events requires token and streams status on connect and change", async () => {
    const badRes = await fetch(`${server.url}/v1/events?token=wrong`);
    expect(badRes.status).toBe(401);

    const wsUrl = `${server.url.replace("http://", "ws://")}/v1/events?token=${server.token}`;
    const events: Array<Record<string, unknown>> = [];

    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error("Timed out waiting for WS events"));
      }, 3000);

      ws.onmessage = (ev) => {
        events.push(JSON.parse(String(ev.data)) as Record<string, unknown>);
        if (events.length === 1) {
          server.setBusy(true);
        } else if (events.length === 2) {
          clearTimeout(timer);
          ws.close();
          resolve();
        }
      };
      ws.onerror = (err) => {
        clearTimeout(timer);
        reject(err);
      };
    });

    expect(events[0]).toMatchObject({ type: "status", autocad: "2026", busy: false });
    expect(events[1]).toMatchObject({ type: "status", autocad: "2026", busy: true });
  });
});
