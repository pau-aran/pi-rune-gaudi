import type { AgentToolResult, ExtensionAPI, ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { callAddin, formatClientError, type AddinClientError } from "./client.ts";
import type { InfoResult, StatusResult } from "./protocol.ts";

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
