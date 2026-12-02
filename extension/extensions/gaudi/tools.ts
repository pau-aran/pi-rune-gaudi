import { StringEnum } from "@earendil-works/pi-ai";
import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  truncateHead,
  type AgentToolResult,
  type ExtensionAPI,
  type ExtensionToolContext,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { callAddin, formatClientError, type AddinClientError } from "./client.ts";
import type {
  AggregateResult,
  InfoResult,
  QueryResult,
  ShowResult,
  SnapshotResult,
  StatusResult,
} from "./protocol.ts";

export interface GaudiToolDetails {
  error?: { tag: AddinClientError["_tag"]; code?: string; message: string };
  [key: string]: unknown;
}

export function errorResult(error: AddinClientError): AgentToolResult<GaudiToolDetails> {
  return {
    content: [{ type: "text", text: formatClientError(error) }],
    details: {
      error: {
        tag: error._tag,
        code: error._tag === "AddinProtocolError" ? error.code : undefined,
        message: error.message,
      },
    },
    isError: true,
  };
}

export const boxSchema = Type.Array(Type.Number(), {
  minItems: 4,
  maxItems: 4,
  description: "Bounding box [minX, minY, maxX, maxY] in drawing units.",
});

const entityTypeEnum = StringEnum([
  "line",
  "polyline",
  "circle",
  "arc",
  "text",
  "mtext",
  "insert",
  "dimension",
  "hatch",
  "other",
] as const);

const queryFilterProps = {
  types: Type.Optional(Type.Array(entityTypeEnum, { description: "Filter by entity types." })),
  layers: Type.Optional(Type.Array(Type.String(), { description: "Filter by layer names." })),
  block: Type.Optional(Type.String({ description: "Filter inserts by block name." })),
  within: Type.Optional(boxSchema),
  text: Type.Optional(
    Type.String({ description: "Case-insensitive substring matching text, mtext, dimension text, or block attributes." }),
  ),
  handles: Type.Optional(Type.Array(Type.String(), { description: "Filter by specific entity handles." })),
  selection: Type.Optional(Type.Boolean({ description: "Limit to the user's current selection in AutoCAD." })),
};

function compactBody(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

function formatStatus(status: StatusResult): string {
  const lines = [
    `AutoCAD ${status.autocad} (${status.busy ? "busy" : "ready"})`,
    `Units: ${status.units || "none"} | Layout: ${status.layout || "none"}`,
  ];
  if (status.documents.length === 0) {
    lines.push("Open documents: none");
  } else {
    lines.push("Open documents:");
    for (const doc of status.documents) {
      const flags = [doc.active ? "active" : null, doc.modified ? "modified" : null].filter(Boolean).join(", ");
      lines.push(`- ${doc.name}${flags ? ` [${flags}]` : ""} (${doc.path})`);
    }
  }
  return lines.join("\n");
}

function formatInfo(info: InfoResult): string {
  const [minX, minY, maxX, maxY] = info.extents;
  const lines = [
    `Extents: [${minX}, ${minY}] to [${maxX}, ${maxY}]`,
    `Layers (${info.layers.length}):`,
    ...info.layers.map((l) => {
      const state = [l.on ? "on" : "off", l.frozen ? "frozen" : null, l.locked ? "locked" : null]
        .filter(Boolean)
        .join(", ");
      return `- ${l.name}: ${l.count} entities (color ${l.color}, ${l.linetype}, ${state})`;
    }),
    `Blocks (${info.blocks.length}): ${info.blocks.map((b) => `${b.name} (${b.count})`).join(", ") || "none"}`,
    `Layouts (${info.layouts.length}): ${info.layouts.map((l) => `${l.name}${l.plotStyle ? ` [${l.plotStyle}]` : ""}`).join(", ") || "none"}`,
    `Text styles: ${info.textStyles.join(", ") || "none"}`,
    `Dim styles: ${info.dimStyles.join(", ") || "none"}`,
  ];
  return lines.join("\n");
}

function formatQuery(res: QueryResult): string {
  const header = `Found ${res.total} entities (showing ${res.entities.length} from offset ${res.offset}):`;
  const raw = `${header}\n${JSON.stringify(res.entities, null, 2)}`;
  const truncated = truncateHead(raw, { maxLines: DEFAULT_MAX_LINES, maxBytes: DEFAULT_MAX_BYTES });
  if (!truncated.truncated) return truncated.content;
  return `${truncated.content}\n\n[Output truncated. Narrow filters or page with offset/limit.]`;
}

function formatAggregate(res: AggregateResult): string {
  if (res.groups.length === 0) return "No matching entities.";
  const rows = res.groups.map(
    (g) => `- ${g.key}: count=${g.count}, length=${g.length}, area=${g.area}`,
  );
  return `Groups (${res.groups.length}):\n${rows.join("\n")}`;
}

export function registerPhase0Tools(pi: ExtensionAPI): void {
  pi.registerTool({
    name: "gaudi_status",
    label: "Gaudi Status",
    description: "Inspect connected AutoCAD version, open documents, active drawing, units, current layout, and busy state.",
    promptSnippet: "Check connected AutoCAD instance, open documents, units, and current layout",
    promptGuidelines: [
      "Call gaudi_status before querying or editing a drawing to confirm AutoCAD is connected and check drawing units and active layout.",
    ],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    parameters: Type.Object({}),
    async execute(_toolCallId, _params, signal, _onUpdate, _ctx: ExtensionToolContext) {
      const res = await callAddin<StatusResult>("status", {}, { signal });
      if (!res.ok) return errorResult(res.error);
      return {
        content: [{ type: "text", text: formatStatus(res.value) }],
        details: { status: res.value },
      };
    },
  });

  pi.registerTool({
    name: "gaudi_info",
    label: "Gaudi Info",
    description: "Inspect active drawing metadata: layers (with entity counts), blocks, layouts, text/dimension styles, and extents.",
    promptSnippet: "List layers, blocks, layouts, styles, and extents of the active AutoCAD drawing",
    promptGuidelines: [
      "Call gaudi_info after gaudi_status to discover existing layer names, blocks, layouts, and extents before querying or editing.",
    ],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    parameters: Type.Object({}),
    async execute(_toolCallId, _params, signal, _onUpdate, _ctx: ExtensionToolContext) {
      const res = await callAddin<InfoResult>("info", {}, { signal });
      if (!res.ok) return errorResult(res.error);
      return {
        content: [{ type: "text", text: formatInfo(res.value) }],
        details: { info: res.value },
      };
    },
  });
}

export function registerPhase1Tools(pi: ExtensionAPI): void {
  pi.registerTool({
    name: "gaudi_query",
    label: "Gaudi Query",
    description:
      "Query entities in the active AutoCAD drawing by type, layer, block, bounding box, text match, handles, or current selection (paged, max 500 per call).",
    promptSnippet: "Query drawing entities by type, layer, block, window, text, handles, or selection",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    parameters: Type.Object({
      ...queryFilterProps,
      offset: Type.Optional(Type.Integer({ minimum: 0, description: "Pagination offset (default 0)." })),
      limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 500, description: "Max entities to return (default 100, max 500)." })),
    }),
    async execute(_toolCallId, params, signal) {
      const res = await callAddin<QueryResult>("query", compactBody(params), { signal });
      if (!res.ok) return errorResult(res.error);
      return {
        content: [{ type: "text", text: formatQuery(res.value) }],
        details: { query: res.value },
      };
    },
  });

  pi.registerTool({
    name: "gaudi_aggregate",
    label: "Gaudi Aggregate",
    description: "Aggregate counts, lengths, and areas of matching drawing entities grouped by layer, type, or block.",
    promptSnippet: "Summarize entity counts, lengths, and areas grouped by layer, type, or block",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    parameters: Type.Object({
      ...queryFilterProps,
      groupBy: StringEnum(["layer", "type", "block"] as const, { description: "Grouping key." }),
    }),
    async execute(_toolCallId, params, signal) {
      const res = await callAddin<AggregateResult>("aggregate", compactBody(params), { signal });
      if (!res.ok) return errorResult(res.error);
      return {
        content: [{ type: "text", text: formatAggregate(res.value) }],
        details: { aggregate: res.value },
      };
    },
  });

  pi.registerTool({
    name: "gaudi_show",
    label: "Gaudi Show",
    description: "Zoom to and highlight entities in AutoCAD by handle. Pass an empty handles array to clear the highlight.",
    promptSnippet: "Zoom to and highlight entities in AutoCAD (or clear highlight with empty handles)",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    parameters: Type.Object({
      handles: Type.Array(Type.String(), { description: "Entity handles to show; empty clears highlight." }),
      zoom: Type.Optional(Type.Boolean({ description: "Zoom viewport to the entities (default true)." })),
      highlight: Type.Optional(Type.Boolean({ description: "Highlight the entities (default true)." })),
    }),
    async execute(_toolCallId, params, signal) {
      const body = {
        handles: params.handles,
        zoom: params.zoom ?? true,
        highlight: params.highlight ?? true,
      };
      const res = await callAddin<ShowResult>("show", body, { signal });
      if (!res.ok) return errorResult(res.error);
      const text = params.handles.length === 0
        ? "Cleared AutoCAD highlight."
        : `Shown ${params.handles.length} entity handle(s): ${params.handles.join(", ")}`;
      return {
        content: [{ type: "text", text }],
        details: { handles: params.handles, zoom: body.zoom, highlight: body.highlight },
      };
    },
  });

  pi.registerTool({
    name: "gaudi_snapshot",
    label: "Gaudi Snapshot",
    description: "Capture a PNG image of the drawing (full extents or a specific window) so you can visually inspect the plan before or after edits.",
    promptSnippet: "Capture a PNG snapshot of the drawing extents or a coordinate window",
    promptGuidelines: [
      "Use gaudi_snapshot before and after edits to visually verify geometry and placement.",
    ],
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    parameters: Type.Object({
      window: Type.Optional(boxSchema),
      width: Type.Optional(Type.Integer({ minimum: 16, maximum: 4096, description: "Image width in pixels (default 1024)." })),
    }),
    async execute(_toolCallId, params, signal) {
      const body: Record<string, unknown> = { width: params.width ?? 1024 };
      if (params.window !== undefined) body.window = params.window;
      const res = await callAddin<SnapshotResult>("snapshot", body, { signal });
      if (!res.ok) return errorResult(res.error);
      const [minX, minY, maxX, maxY] = res.value.window;
      return {
        content: [
          { type: "text", text: `Snapshot captured for window [${minX}, ${minY}, ${maxX}, ${maxY}] (${res.value.mime}).` },
          { type: "image", data: res.value.data, mimeType: res.value.mime },
        ],
        details: { window: res.value.window, mime: res.value.mime },
      };
    },
  });
}
