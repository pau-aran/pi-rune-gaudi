import type { ServerWebSocket } from "bun";
import { createHmac, timingSafeEqual } from "node:crypto";
import type {
  AggregateRequest,
  Box,
  CommandRequest,
  EditRequest,
  PlotRequest,
  ProtocolErrorCode,
  ProtocolEvent,
  ProtocolImage,
  QueryRequest,
  SaveRequest,
  ShowRequest,
  SnapshotRequest,
  UndoRequest,
} from "../extensions/gaudi/protocol.ts";
import { FakeDrawing, FakeOpError, type DrawingSeed, type StoreImageFn } from "./drawing.ts";

export interface FakeAddinOptions {
  port?: number;
  token?: string;
  seed?: DrawingSeed;
}

export interface FakeAddinServer {
  readonly url: string;
  readonly port: number;
  readonly token: string;
  readonly drawing: FakeDrawing;
  setBusy(busy: boolean): void;
  setDocumentOpen(open: boolean): void;
  setSelection(handles: string[]): void;
  stop(): void;
}

const MAX_IMAGES = 100;
const IMAGE_TTL_SECONDS = 3600;

const ERROR_HTTP_STATUS: Record<ProtocolErrorCode, number> = {
  unauthorized: 401,
  invalid: 400,
  not_found: 404,
  no_document: 409,
  busy: 409,
  internal: 500,
};

function okResponse(result: unknown): Response {
  return Response.json({ ok: true, result }, { status: 200 });
}

function errorResponse(code: ProtocolErrorCode, message: string): Response {
  return Response.json({ ok: false, error: { code, message } }, { status: ERROR_HTTP_STATUS[code] });
}

function signImage(token: string, id: string, exp: number): string {
  return createHmac("sha256", token).update(`${id}:${exp}`).digest("hex");
}

function verifyImageSignature(token: string, id: string, expParam: string | null, sigParam: string | null): boolean {
  if (!expParam || !sigParam || !/^\d+$/.test(expParam) || !/^[0-9a-f]{64}$/i.test(sigParam)) {
    return false;
  }
  const exp = Number(expParam);
  if (!Number.isSafeInteger(exp) || exp < Math.floor(Date.now() / 1000)) {
    return false;
  }
  const expected = Buffer.from(signImage(token, id, exp), "hex");
  const actual = Buffer.from(sigParam, "hex");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function createFakeAddinServer(options: FakeAddinOptions = {}): FakeAddinServer {
  const token = options.token ?? crypto.randomUUID();
  const drawing = new FakeDrawing(options.seed);
  const savedDocument = drawing.document ? { ...drawing.document } : null;
  const sockets = new Set<ServerWebSocket<unknown>>();
  const images = new Map<string, Uint8Array>();
  let nextImageId = 1;
  let baseUrl = "";

  const storeImage: StoreImageFn = (png: Uint8Array, window: Box, width: number, height: number): ProtocolImage => {
    const id = `img-${nextImageId++}`;
    images.set(id, png);
    if (images.size > MAX_IMAGES) {
      const oldest = images.keys().next().value;
      if (oldest !== undefined) images.delete(oldest);
    }
    const exp = Math.floor(Date.now() / 1000) + IMAGE_TTL_SECONDS;
    const sig = signImage(token, id, exp);
    return {
      id,
      url: `${baseUrl}/v1/images/${id}?exp=${exp}&sig=${sig}`,
      window,
      width,
      height,
    };
  };

  const broadcast = (event: ProtocolEvent): void => {
    const payload = JSON.stringify(event);
    for (const ws of sockets) {
      ws.send(payload);
    }
  };

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: options.port ?? 0,
    fetch(req, srv) {
      const url = new URL(req.url);

      if (req.method === "GET" && url.pathname === "/v1/events") {
        if (url.searchParams.get("token") !== token) {
          return errorResponse("unauthorized", "Invalid or missing WebSocket token.");
        }
        if (srv.upgrade(req, { data: undefined })) {
          return undefined;
        }
        return errorResponse("internal", "WebSocket upgrade failed.");
      }

      if (req.method === "GET" && url.pathname.startsWith("/v1/images/")) {
        const id = url.pathname.slice("/v1/images/".length);
        if (!id || id.includes("/")) {
          return errorResponse("not_found", "Image ID is required.");
        }
        if (!verifyImageSignature(token, id, url.searchParams.get("exp"), url.searchParams.get("sig"))) {
          return errorResponse("unauthorized", "Invalid or expired image signature.");
        }
        const png = images.get(id);
        if (!png) {
          return errorResponse("not_found", `Image not found: ${id}`);
        }
        return new Response(png, {
          status: 200,
          headers: {
            "content-type": "image/png",
            "cache-control": "private, max-age=3600",
          },
        });
      }

      if (req.method !== "POST" || !url.pathname.startsWith("/v1/")) {
        return errorResponse("not_found", `Unknown route ${req.method} ${url.pathname}`);
      }

      const auth = req.headers.get("authorization");
      if (auth !== `Bearer ${token}`) {
        return errorResponse("unauthorized", "Missing or invalid Bearer token.");
      }

      const operation = url.pathname.slice("/v1/".length);
      return handleOperation(req, operation, drawing, storeImage, broadcast);
    },
    websocket: {
      open(ws) {
        sockets.add(ws);
        ws.send(JSON.stringify({ type: "status", ...drawing.status() }));
      },
      message() {},
      close(ws) {
        sockets.delete(ws);
      },
    },
  });

  const port = server.port ?? 0;
  baseUrl = `http://127.0.0.1:${port}`;

  return {
    url: baseUrl,
    port,
    token,
    drawing,
    setBusy(busy: boolean) {
      drawing.busy = busy;
      broadcast({ type: "status", ...drawing.status() });
    },
    setDocumentOpen(open: boolean) {
      drawing.document = open ? (savedDocument ? { ...savedDocument } : null) : null;
      broadcast({ type: "status", ...drawing.status() });
    },
    setSelection(handles: string[]) {
      drawing.selection = new Set(handles);
      broadcast({
        type: "selection",
        handles: handles.slice(0, 100),
        count: handles.length,
      });
    },
    stop() {
      server.stop(true);
    },
  };
}

async function handleOperation(
  req: Request,
  operation: string,
  drawing: FakeDrawing,
  storeImage: StoreImageFn,
  broadcast: (event: ProtocolEvent) => void,
): Promise<Response> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return errorResponse("invalid", "Request body must be valid JSON.");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return errorResponse("invalid", "Request body must be a JSON object.");
  }

  if (operation === "status") {
    return okResponse(drawing.status());
  }

  if (drawing.busy) {
    return errorResponse("busy", "AutoCAD is busy in a command or modal dialog.");
  }
  if (!drawing.document) {
    return errorResponse("no_document", "No drawing is open.");
  }

  try {
    switch (operation) {
      case "info":
        return okResponse(drawing.info());
      case "query":
        return okResponse(drawing.query(body as QueryRequest));
      case "aggregate":
        return okResponse(drawing.aggregate(body as AggregateRequest));
      case "show":
        return okResponse(drawing.show(body as ShowRequest));
      case "snapshot": {
        const snapReq = body as SnapshotRequest;
        const result = drawing.snapshot(snapReq, storeImage);
        broadcast({
          type: "snapshot",
          turn: typeof snapReq.turn === "string" && snapReq.turn.length > 0 ? snapReq.turn : null,
          image: result.image,
        });
        return okResponse(result);
      }
      case "edit": {
        const editReq = body as EditRequest;
        const result = drawing.edit(editReq, storeImage);
        broadcast({
          type: "changes",
          turn: editReq.turn,
          batch: result.batch,
          label: editReq.label,
          changes: result.changes,
          before: result.before,
          after: result.after,
        });
        return okResponse(result);
      }
      case "undo": {
        const { result, turn } = drawing.undo(body as UndoRequest);
        broadcast({ type: "undone", turn, batches: result.undone });
        return okResponse(result);
      }
      case "command":
        return okResponse(drawing.command(body as CommandRequest));
      case "plot":
        return okResponse(drawing.plot(body as PlotRequest));
      case "save":
        return okResponse(drawing.save(body as SaveRequest));
      default:
        return errorResponse("not_found", `Unknown operation: ${operation}`);
    }
  } catch (err) {
    if (err instanceof FakeOpError) {
      return errorResponse(err.code, err.message);
    }
    return errorResponse("internal", err instanceof Error ? err.message : String(err));
  }
}

if (import.meta.main) {
  const port = process.env.GAUDI_FAKE_PORT ? Number(process.env.GAUDI_FAKE_PORT) : 51234;
  const token = process.env.GAUDI_ADDIN_TOKEN ?? "gaudi-dev-token";
  const srv = createFakeAddinServer({ port, token });
  console.log(`Gaudi fake add-in listening on ${srv.url}`);
  console.log(`export GAUDI_ADDIN_URL=${srv.url}`);
  console.log(`export GAUDI_ADDIN_TOKEN=${srv.token}`);
}
