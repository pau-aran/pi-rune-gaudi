import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { callAddin } from "../extensions/gaudi/client.ts";
import type { AggregateResult, ProtocolImage, QueryResult } from "../extensions/gaudi/protocol.ts";
import { createFakeAddinServer, type FakeAddinServer } from "../fake-addin/server.ts";
import { createExtensionHarness } from "./harness.ts";

describe("Phase 1: query, aggregate, show, snapshot, and selection events", () => {
  let server: FakeAddinServer;
  const prevUrl = process.env.GAUDI_ADDIN_URL;
  const prevToken = process.env.GAUDI_ADDIN_TOKEN;

  beforeAll(() => {
    server = createFakeAddinServer({ token: "phase1-token" });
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
    server.setSelection([]);
    server.drawing.highlighted.clear();
  });

  test("gaudi_query filters by type, layer, block, within, text, handles, selection, and pages", async () => {
    const h = createExtensionHarness();

    const partitions = await h.callTool("gaudi_query", { types: ["line"], layers: ["TABIQUES"] });
    expect(partitions.isError).toBeUndefined();
    const pq = (partitions.details as { query: QueryResult }).query;
    expect(pq.total).toBe(5);
    expect(pq.entities.every((e) => e.type === "line" && e.layer === "TABIQUES")).toBe(true);

    const paged = await h.callTool("gaudi_query", { types: ["line"], layers: ["TABIQUES"], offset: 2, limit: 2 });
    const pagedRes = (paged.details as { query: QueryResult }).query;
    expect(pagedRes.total).toBe(5);
    expect(pagedRes.offset).toBe(2);
    expect(pagedRes.entities).toHaveLength(2);
    expect(pagedRes.entities.map((e) => e.handle)).toEqual(["104", "105"]);

    const doors = await h.callTool("gaudi_query", { block: "PUERTA_80" });
    expect((doors.details as { query: QueryResult }).query.total).toBe(3);

    // Case-insensitive text match covers text entity + insert attribute value ("Cocina")
    const cocina = await h.callTool("gaudi_query", { text: "cocina" });
    const cocinaHandles = (cocina.details as { query: QueryResult }).query.entities.map((e) => e.handle).sort();
    expect(cocinaHandles).toEqual(["108", "114"]);

    // Within bounding box of Baño (4500..6100, 3500..6500)
    const bano = await h.callTool("gaudi_query", {
      types: ["text"],
      within: [4500, 3500, 6100, 6500],
    });
    expect((bano.details as { query: QueryResult }).query.entities.map((e) => e.handle)).toEqual(["116"]);

    // Current user selection
    server.setSelection(["102", "103"]);
    const sel = await h.callTool("gaudi_query", { selection: true });
    expect((sel.details as { query: QueryResult }).query.entities.map((e) => e.handle)).toEqual(["102", "103"]);

    // Protocol rejects limit > 500
    const badLimit = await callAddin("query", { limit: 501 });
    expect(badLimit.ok).toBe(false);
    if (!badLimit.ok && badLimit.error._tag === "AddinProtocolError") {
      expect(badLimit.error.code).toBe("invalid");
      expect(badLimit.error.message).toContain("limit");
    }
  });

  test("gaudi_aggregate computes counts, lengths, and areas by layer, type, and block", async () => {
    const h = createExtensionHarness();

    const byLayer = await h.callTool("gaudi_aggregate", { groupBy: "layer", layers: ["TABIQUES", "ZONAS"] });
    const groups = (byLayer.details as { aggregate: AggregateResult }).aggregate.groups;
    expect(groups).toHaveLength(2);

    const tabiques = groups.find((g) => g.key === "TABIQUES")!;
    // 2200 + 3000 + 4200 + 4200 + 3000 = 16600 mm
    expect(tabiques.count).toBe(5);
    expect(tabiques.length).toBe(16600);
    expect(tabiques.area).toBe(0);

    const zonas = groups.find((g) => g.key === "ZONAS")!;
    // 5 rooms totaling 52.08 m² = 52_080_000 mm²
    expect(zonas.count).toBe(5);
    expect(zonas.area).toBe(52_080_000);

    const byBlock = await h.callTool("gaudi_aggregate", { groupBy: "block" });
    const blockGroups = (byBlock.details as { aggregate: AggregateResult }).aggregate.groups;
    expect(blockGroups.find((g) => g.key === "PUERTA_80")?.count).toBe(3);
    expect(blockGroups.find((g) => g.key === "CAJETIN_A1")?.count).toBe(1);

    const byType = await h.callTool("gaudi_aggregate", { groupBy: "type", layers: ["CARPINTERIA"] });
    const typeGroups = (byType.details as { aggregate: AggregateResult }).aggregate.groups;
    expect(typeGroups.map((g) => [g.key, g.count])).toEqual([
      ["arc", 1],
      ["insert", 6],
    ]);
  });

  test("gaudi_show highlights and zooms entities, clears on empty, and errors on missing handle", async () => {
    const h = createExtensionHarness();

    const show = await h.callTool("gaudi_show", { handles: ["102", "103"] });
    expect(show.isError).toBeUndefined();
    expect([...server.drawing.highlighted]).toEqual(["102", "103"]);
    expect(server.drawing.lastZoom).toEqual([4500, 300, 4500, 6500]);

    const clear = await h.callTool("gaudi_show", { handles: [] });
    expect(clear.isError).toBeUndefined();
    expect(server.drawing.highlighted.size).toBe(0);

    const missing = await h.callTool("gaudi_show", { handles: ["DEAD"] });
    expect(missing.isError).toBe(true);
    expect((missing.details as { error: { code: string } }).error.code).toBe("not_found");
  });

  test("gaudi_snapshot returns ProtocolImage + PNG block, serves signed GET /v1/images, and emits WS snapshot event", async () => {
    const h = createExtensionHarness();
    const wsUrl = `${server.url.replace("http://", "ws://")}/v1/events?token=${server.token}`;
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("WS open timeout")), 3000);
      ws.onmessage = (ev) => {
        const msg = JSON.parse(String(ev.data)) as { type: string };
        if (msg.type === "status") {
          clearTimeout(timer);
          resolve();
        }
      };
      ws.onerror = reject;
    });

    const snapEventPromise = new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Timed out waiting for snapshot event")), 3000);
      ws.onmessage = (ev) => {
        const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
        if (msg.type === "snapshot") {
          clearTimeout(timer);
          resolve(msg);
        }
      };
    });

    await h.emit("agent_start");
    const activeTurn = (h.sentMessages[0]!.details as { turn: string }).turn;

    const full = await h.callTool("gaudi_snapshot", { width: 320 });
    expect(full.isError).toBeUndefined();
    const image = (full.details as { image: ProtocolImage }).image;
    expect(image.id).toMatch(/^img-\d+$/);
    expect(image.width).toBe(320);
    expect(image.height).toBeGreaterThan(0);
    expect(image.url.startsWith(`${server.url}/v1/images/${image.id}?exp=`)).toBe(true);

    const imgBlock = full.content.find((c) => c.type === "image");
    expect(imgBlock).toBeDefined();
    let base64Bytes = Buffer.alloc(0);
    if (imgBlock && imgBlock.type === "image") {
      expect(imgBlock.mimeType).toBe("image/png");
      base64Bytes = Buffer.from(imgBlock.data, "base64");
      expect([...base64Bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
      expect(base64Bytes.readUInt32BE(16)).toBe(320);
      expect(base64Bytes.readUInt32BE(20)).toBe(image.height);
    }

    // Signed URL fetches PNG with NO Authorization header
    const httpRes = await fetch(image.url);
    expect(httpRes.status).toBe(200);
    expect(httpRes.headers.get("content-type")).toBe("image/png");
    expect(Buffer.compare(Buffer.from(await httpRes.arrayBuffer()), base64Bytes)).toBe(0);

    // WS snapshot event carries active turn and identical ProtocolImage
    const snapEv = await snapEventPromise;
    expect(snapEv).toEqual({ type: "snapshot", turn: activeTurn, image });
    ws.close();

    // Custom window
    const cropped = await h.callTool("gaudi_snapshot", { window: [4500, 300, 8700, 2500], width: 256 });
    expect(cropped.isError).toBeUndefined();
    expect((cropped.details as { image: ProtocolImage }).image.window).toEqual([4500, 300, 8700, 2500]);
  });

  test("GET /v1/images rejects bad or expired signatures with 401 and evicts beyond 100 images with 404", async () => {
    const h = createExtensionHarness();
    const first = await h.callTool("gaudi_snapshot", { width: 32 });
    const firstImg = (first.details as { image: ProtocolImage }).image;

    // Tampered signature -> 401 unauthorized
    const badSigUrl = new URL(firstImg.url);
    badSigUrl.searchParams.set("sig", "0".repeat(64));
    const badSigRes = await fetch(badSigUrl);
    expect(badSigRes.status).toBe(401);
    expect(await badSigRes.json()).toMatchObject({ ok: false, error: { code: "unauthorized" } });

    // Expired signature (valid HMAC but exp in the past) -> 401 unauthorized
    const expiredExp = Math.floor(Date.now() / 1000) - 10;
    const expiredSig = createHmac("sha256", server.token).update(`${firstImg.id}:${expiredExp}`).digest("hex");
    const expiredRes = await fetch(`${server.url}/v1/images/${firstImg.id}?exp=${expiredExp}&sig=${expiredSig}`);
    expect(expiredRes.status).toBe(401);
    expect(await expiredRes.json()).toMatchObject({ ok: false, error: { code: "unauthorized" } });

    // Generate 100 more images to evict the first image
    let latestImg = firstImg;
    for (let i = 0; i < 100; i++) {
      const snap = await h.callTool("gaudi_snapshot", { width: 32 });
      latestImg = (snap.details as { image: ProtocolImage }).image;
    }

    const evictedRes = await fetch(firstImg.url);
    expect(evictedRes.status).toBe(404);
    expect(await evictedRes.json()).toMatchObject({ ok: false, error: { code: "not_found" } });

    const latestRes = await fetch(latestImg.url);
    expect(latestRes.status).toBe(200);
  });

  test("WebSocket emits selection events capped at 100 handles with full count", async () => {
    const wsUrl = `${server.url.replace("http://", "ws://")}/v1/events?token=${server.token}`;
    const received: Array<Record<string, unknown>> = [];

    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error("Timed out waiting for selection event"));
      }, 3000);

      ws.onmessage = (ev) => {
        const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
        received.push(msg);
        if (msg.type === "status") {
          const many = Array.from({ length: 120 }, (_, i) => i.toString(16).toUpperCase());
          server.setSelection(many);
        } else if (msg.type === "selection") {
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

    const sel = received.find((m) => m.type === "selection") as { handles: string[]; count: number } | undefined;
    expect(sel?.count).toBe(120);
    expect(sel?.handles).toHaveLength(100);
  });
});
