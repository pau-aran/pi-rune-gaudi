import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ProtocolErrorCode, ProtocolResponse } from "./protocol.ts";

export interface AddinEndpoint {
  readonly url: string;
  readonly token: string;
}

export class AddinNotFoundError extends Error {
  readonly _tag = "AddinNotFoundError" as const;

  constructor(message: string, cause?: unknown) {
    super(message, cause !== undefined ? { cause } : undefined);
  }
}

export class AddinProtocolError extends Error {
  readonly _tag = "AddinProtocolError" as const;

  constructor(
    readonly operation: string,
    readonly code: ProtocolErrorCode,
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export class AddinTransportError extends Error {
  readonly _tag = "AddinTransportError" as const;

  constructor(
    readonly operation: string,
    message: string,
    cause?: unknown,
  ) {
    super(message, cause !== undefined ? { cause } : undefined);
  }
}

export type AddinClientError = AddinNotFoundError | AddinProtocolError | AddinTransportError;

export type ClientResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: AddinClientError };

export interface CallOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  env?: Record<string, string | undefined>;
}

const DEFAULT_TIMEOUT_MS = 15_000;

export async function discoverAddin(
  env: Record<string, string | undefined> = process.env,
): Promise<ClientResult<AddinEndpoint>> {
  const envUrl = env.GAUDI_ADDIN_URL?.trim();
  const envToken = env.GAUDI_ADDIN_TOKEN?.trim();
  if (envUrl && envToken) {
    return { ok: true, value: { url: envUrl.replace(/\/+$/, ""), token: envToken } };
  }

  const localAppData = env.LOCALAPPDATA?.trim();
  if (!localAppData) {
    return {
      ok: false,
      error: new AddinNotFoundError(
        "Gaudi add-in not configured: set GAUDI_ADDIN_URL and GAUDI_ADDIN_TOKEN, or run on Windows with AutoCAD and the Gaudi add-in loaded.",
      ),
    };
  }

  const discoveryPath = join(localAppData, "Gaudi", "addin.json");
  let raw: string;
  try {
    raw = await readFile(discoveryPath, "utf8");
  } catch (cause) {
    return {
      ok: false,
      error: new AddinNotFoundError(
        `Gaudi add-in is not running (could not read ${discoveryPath}). Open AutoCAD with the Gaudi add-in loaded.`,
        cause,
      ),
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (cause) {
    return {
      ok: false,
      error: new AddinNotFoundError(`Invalid JSON in ${discoveryPath}.`, cause),
    };
  }

  if (typeof parsed !== "object" || parsed === null) {
    return { ok: false, error: new AddinNotFoundError(`Invalid discovery object in ${discoveryPath}.`) };
  }

  const rec = parsed as Record<string, unknown>;
  if (rec.protocol !== 1) {
    return {
      ok: false,
      error: new AddinNotFoundError(`Unsupported Gaudi add-in protocol version: ${String(rec.protocol)} (expected 1).`),
    };
  }
  if (typeof rec.port !== "number" || !Number.isInteger(rec.port) || rec.port <= 0 || rec.port > 65535) {
    return { ok: false, error: new AddinNotFoundError(`Invalid port in ${discoveryPath}.`) };
  }
  if (typeof rec.token !== "string" || rec.token.length === 0) {
    return { ok: false, error: new AddinNotFoundError(`Missing token in ${discoveryPath}.`) };
  }

  return {
    ok: true,
    value: { url: `http://127.0.0.1:${rec.port}`, token: rec.token },
  };
}

export async function callAddin<T>(
  operation: string,
  body: Record<string, unknown> = {},
  options: CallOptions = {},
): Promise<ClientResult<T>> {
  const endpoint = await discoverAddin(options.env);
  if (!endpoint.ok) return endpoint;

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal;

  let response: Response;
  try {
    response = await fetch(`${endpoint.value.url}/v1/${operation}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${endpoint.value.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (cause) {
    if (options.signal?.aborted) {
      return { ok: false, error: new AddinTransportError(operation, `Request ${operation} cancelled.`, cause) };
    }
    if (timeoutSignal.aborted) {
      return {
        ok: false,
        error: new AddinTransportError(
          operation,
          `Request ${operation} timed out after ${timeoutMs} ms. AutoCAD may be busy or unresponsive.`,
          cause,
        ),
      };
    }
    return {
      ok: false,
      error: new AddinTransportError(
        operation,
        `Could not reach Gaudi add-in at ${endpoint.value.url}: ${cause instanceof Error ? cause.message : String(cause)}`,
        cause,
      ),
    };
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch (cause) {
    return {
      ok: false,
      error: new AddinTransportError(
        operation,
        `Gaudi add-in returned non-JSON response (HTTP ${response.status}) for ${operation}.`,
        cause,
      ),
    };
  }

  if (typeof payload !== "object" || payload === null || typeof (payload as { ok?: unknown }).ok !== "boolean") {
    return {
      ok: false,
      error: new AddinTransportError(operation, `Malformed response envelope from Gaudi add-in for ${operation}.`),
    };
  }

  const envelope = payload as ProtocolResponse<T>;
  if (!envelope.ok) {
    const code = envelope.error?.code ?? "internal";
    const message = envelope.error?.message ?? `HTTP ${response.status}`;
    return {
      ok: false,
      error: new AddinProtocolError(operation, code, response.status, message),
    };
  }

  return { ok: true, value: envelope.result };
}

export function formatClientError(error: AddinClientError): string {
  if (error._tag === "AddinProtocolError") {
    return `[${error.code}] ${error.message}`;
  }
  return error.message;
}
