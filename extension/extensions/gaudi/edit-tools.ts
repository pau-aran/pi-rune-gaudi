import { StringEnum } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { callAddin } from "./client.ts";
import type { CommandResult, EditOp, EditResult, UndoResult } from "./protocol.ts";
import { boxSchema, errorResult } from "./tools.ts";

export interface GaudiSessionState {
  currentTurnId: string | null;
  lastTurnId: string | null;
  allowEditsInSession: boolean;
  ensureTurnId(): string;
}

export function createSessionState(): GaudiSessionState {
  return {
    currentTurnId: null,
    lastTurnId: null,
    allowEditsInSession: false,
    ensureTurnId() {
      if (!this.currentTurnId) {
        this.currentTurnId = crypto.randomUUID();
        this.lastTurnId = this.currentTurnId;
      }
      return this.currentTurnId;
    },
  };
}

const pointSchema = Type.Array(Type.Number(), {
  minItems: 2,
  maxItems: 2,
  description: "2D point [x, y] in drawing units.",
});

const baseAddProps = {
  layer: Type.String({ description: "Target layer name." }),
  color: Type.Optional(Type.Integer({ description: "AutoCAD color index (256 = ByLayer)." })),
  linetype: Type.Optional(Type.String({ description: "Linetype name (default ByLayer)." })),
};

const addEntitySchema = Type.Union([
  Type.Object({ type: Type.Literal("line"), ...baseAddProps, start: pointSchema, end: pointSchema }),
  Type.Object({
    type: Type.Literal("polyline"),
    ...baseAddProps,
    points: Type.Array(pointSchema, { minItems: 2 }),
    bulges: Type.Optional(Type.Array(Type.Number())),
    closed: Type.Optional(Type.Boolean()),
  }),
  Type.Object({ type: Type.Literal("circle"), ...baseAddProps, center: pointSchema, radius: Type.Number() }),
  Type.Object({
    type: Type.Literal("arc"),
    ...baseAddProps,
    center: pointSchema,
    radius: Type.Number(),
    startAngle: Type.Number(),
    endAngle: Type.Number(),
  }),
  Type.Object({
    type: StringEnum(["text", "mtext"] as const),
    ...baseAddProps,
    position: pointSchema,
    text: Type.String(),
    height: Type.Number(),
    rotation: Type.Optional(Type.Number()),
    style: Type.Optional(Type.String()),
  }),
  Type.Object({
    type: Type.Literal("insert"),
    ...baseAddProps,
    name: Type.String(),
    position: pointSchema,
    rotation: Type.Optional(Type.Number()),
    scale: Type.Optional(Type.Union([Type.Number(), pointSchema])),
    attributes: Type.Optional(Type.Record(Type.String(), Type.String())),
  }),
  Type.Object({
    type: Type.Literal("dimension"),
    ...baseAddProps,
    kind: StringEnum(["linear", "aligned"] as const),
    points: Type.Array(pointSchema, { minItems: 2 }),
    text: Type.Optional(Type.String()),
    style: Type.Optional(Type.String()),
  }),
  Type.Object({
    type: Type.Literal("hatch"),
    ...baseAddProps,
    pattern: Type.String(),
    boundary: Type.Array(Type.String(), { minItems: 1, description: "Handles of closed boundary entities." }),
  }),
]);

const editOpSchema = Type.Union([
  Type.Object({ op: Type.Literal("add"), entity: addEntitySchema }),
  Type.Object({ op: Type.Literal("move"), handles: Type.Array(Type.String(), { minItems: 1 }), delta: pointSchema }),
  Type.Object({ op: Type.Literal("copy"), handles: Type.Array(Type.String(), { minItems: 1 }), delta: pointSchema }),
  Type.Object({
    op: Type.Literal("rotate"),
    handles: Type.Array(Type.String(), { minItems: 1 }),
    base: pointSchema,
    angle: Type.Number({ description: "Rotation angle in degrees counter-clockwise." }),
  }),
  Type.Object({
    op: Type.Literal("scale"),
    handles: Type.Array(Type.String(), { minItems: 1 }),
    base: pointSchema,
    factor: Type.Number({ description: "Positive scale factor." }),
  }),
  Type.Object({
    op: Type.Literal("mirror"),
    handles: Type.Array(Type.String(), { minItems: 1 }),
    line: Type.Array(pointSchema, { minItems: 2, maxItems: 2, description: "Mirror axis [p1, p2]." }),
    keep: Type.Optional(Type.Boolean({ description: "Keep source entities (default false)." })),
  }),
  Type.Object({
    op: Type.Literal("offset"),
    handle: Type.String(),
    distance: Type.Number({ description: "Positive offset distance." }),
    side: pointSchema,
  }),
  Type.Object({ op: Type.Literal("stretch"), window: boxSchema, delta: pointSchema }),
  Type.Object({ op: Type.Literal("delete"), handles: Type.Array(Type.String(), { minItems: 1 }) }),
  Type.Object({
    op: Type.Literal("set"),
    handles: Type.Array(Type.String(), { minItems: 1 }),
    props: Type.Object({
      layer: Type.Optional(Type.String()),
      color: Type.Optional(Type.Integer()),
      linetype: Type.Optional(Type.String()),
      text: Type.Optional(Type.String()),
      height: Type.Optional(Type.Number()),
      attributes: Type.Optional(Type.Record(Type.String(), Type.String())),
    }),
  }),
  Type.Object({
    op: Type.Literal("layer"),
    action: StringEnum(["create", "rename", "delete", "set"] as const),
    name: Type.String(),
    props: Type.Optional(
      Type.Object({
        newName: Type.Optional(Type.String()),
        color: Type.Optional(Type.Integer()),
        linetype: Type.Optional(Type.String()),
        on: Type.Optional(Type.Boolean()),
        frozen: Type.Optional(Type.Boolean()),
        locked: Type.Optional(Type.Boolean()),
      }),
    ),
  }),
]);

function summarizeOps(ops: EditOp[]): string {
  return ops
    .slice(0, 5)
    .map((o) => {
      switch (o.op) {
        case "add":
          return `add ${o.entity.type} on ${o.entity.layer}`;
        case "layer":
          return `layer ${o.action} ${o.name}`;
        case "offset":
          return `offset ${o.handle} by ${o.distance}`;
        case "stretch":
          return `stretch by [${o.delta[0]}, ${o.delta[1]}]`;
        default:
          return `${o.op} (${o.handles.length})`;
      }
    })
    .join(", ") + (ops.length > 5 ? `, +${ops.length - 5} more` : "");
}

function formatEditResult(label: string, result: EditResult): string {
  const counts = { added: 0, modified: 0, deleted: 0 };
  for (const c of result.changes) counts[c.kind]++;
  const lines = [
    `Applied "${label}" as batch #${result.batch} (+${counts.added} added, ~${counts.modified} modified, -${counts.deleted} deleted):`,
    ...result.changes.slice(0, 30).map((c) => `- [${c.kind}] ${c.handle} (${c.type} on ${c.layer})`),
  ];
  if (result.changes.length > 30) {
    lines.push(`...and ${result.changes.length - 30} more change(s).`);
  }
  return lines.join("\n");
}

const CHOICE_APPLY = "Apply";
const CHOICE_ALLOW_SESSION = "Allow edits for this session";
const CHOICE_CANCEL = "Cancel";

export function registerPhase2Tools(pi: ExtensionAPI, state: GaudiSessionState): void {
  pi.registerTool({
    name: "gaudi_edit",
    label: "Gaudi Edit",
    description:
      "Apply an atomic batch of edits to the active AutoCAD drawing as a single undo group (add, move, copy, rotate, scale, mirror, offset, stretch, delete, set properties, or layer operations). Asks user confirmation unless allowed for this session.",
    promptSnippet: "Apply an atomic batch of drawing edits as one AutoCAD undo group (asks confirmation)",
    promptGuidelines: [
      "Group related changes into one atomic gaudi_edit call with a short descriptive label, and check the result with gaudi_snapshot afterwards.",
    ],
    executionMode: "sequential",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    parameters: Type.Object({
      label: Type.String({ description: "Short human-readable label for this edit batch (e.g. 'Mover tabique')." }),
      ops: Type.Array(editOpSchema, { minItems: 1, description: "Operations to execute atomically." }),
    }),
    async execute(_toolCallId, params, signal, _onUpdate, ctx: ExtensionToolContext) {
      const ops = params.ops as EditOp[];
      if (!state.allowEditsInSession) {
        if (!ctx.hasUI) {
          return {
            content: [{ type: "text", text: "Edit blocked: no UI available to confirm drawing changes." }],
            details: { cancelled: true },
            isError: true,
          };
        }
        const prompt = `Apply "${params.label}" (${ops.length} op${ops.length === 1 ? "" : "s"}: ${summarizeOps(ops)})?`;
        const choice = await ctx.ui.select(prompt, [CHOICE_APPLY, CHOICE_ALLOW_SESSION, CHOICE_CANCEL], {
          blockedKind: "permission",
        });
        if (choice === CHOICE_ALLOW_SESSION) {
          state.allowEditsInSession = true;
        } else if (choice !== CHOICE_APPLY) {
          return {
            content: [{ type: "text", text: `Edit "${params.label}" cancelled by user.` }],
            details: { cancelled: true },
            isError: true,
          };
        }
      }

      const turn = state.ensureTurnId();
      const res = await callAddin<EditResult>("edit", { turn, label: params.label, ops }, { signal });
      if (!res.ok) return errorResult(res.error);
      return {
        content: [{ type: "text", text: formatEditResult(params.label, res.value) }],
        details: { turn, label: params.label, ...res.value },
      };
    },
  });

  pi.registerTool({
    name: "gaudi_undo",
    label: "Gaudi Undo",
    description:
      "Undo the agent's last edit batch or every batch of a turn. Fails if the user edited the drawing directly since the last agent batch.",
    promptSnippet: "Undo the agent's last edit batch or whole turn in AutoCAD",
    executionMode: "sequential",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    parameters: Type.Object({
      scope: StringEnum(["batch", "turn"] as const, { description: "'batch' for last batch or 'turn' for all batches in the turn." }),
      turn: Type.Optional(Type.String({ description: "Turn ID to undo (defaults to current/last turn)." })),
    }),
    async execute(_toolCallId, params, signal) {
      const turn = params.turn ?? state.currentTurnId ?? state.lastTurnId ?? "";
      const res = await callAddin<UndoResult>("undo", { scope: params.scope, turn }, { signal });
      if (!res.ok) return errorResult(res.error);
      return {
        content: [{ type: "text", text: `Undone batch(es): ${res.value.undone.join(", ")}` }],
        details: { scope: params.scope, turn, undone: res.value.undone },
      };
    },
  });

  pi.registerTool({
    name: "gaudi_command",
    label: "Gaudi Command",
    description:
      "Run a raw AutoCAD command or AutoLISP expression as an escape hatch when structured tools are insufficient. Always asks the user for confirmation.",
    promptSnippet: "Run a raw AutoCAD command or AutoLISP expression (escape hatch; always asks)",
    promptGuidelines: [
      "Prefer structured gaudi_* tools over gaudi_command; use gaudi_command only as an escape hatch.",
    ],
    executionMode: "sequential",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    parameters: Type.Object({
      command: Type.Optional(Type.String({ description: "AutoCAD command string (mutually exclusive with lisp)." })),
      lisp: Type.Optional(Type.String({ description: "AutoLISP expression (mutually exclusive with command)." })),
    }),
    async execute(_toolCallId, params, signal, _onUpdate, ctx: ExtensionToolContext) {
      const hasCommand = typeof params.command === "string" && params.command.trim().length > 0;
      const hasLisp = typeof params.lisp === "string" && params.lisp.trim().length > 0;
      if (hasCommand === hasLisp) {
        return {
          content: [{ type: "text", text: "Provide exactly one of 'command' or 'lisp'." }],
          details: { invalid: true },
          isError: true,
        };
      }

      if (!ctx.hasUI) {
        return {
          content: [{ type: "text", text: "Command blocked: no UI available to confirm execution." }],
          details: { cancelled: true },
          isError: true,
        };
      }

      const kind = hasCommand ? "AutoCAD command" : "AutoLISP expression";
      const expr = hasCommand ? params.command! : params.lisp!;
      const approved = await ctx.ui.confirm(`Run ${kind}?`, expr);
      if (!approved) {
        return {
          content: [{ type: "text", text: "Command cancelled by user." }],
          details: { cancelled: true },
          isError: true,
        };
      }

      const body = hasCommand ? { command: params.command! } : { lisp: params.lisp! };
      const res = await callAddin<CommandResult>("command", body, { signal, timeoutMs: 30_000 });
      if (!res.ok) return errorResult(res.error);
      return {
        content: [{ type: "text", text: res.value.output || "(no output)" }],
        details: { ...body, output: res.value.output },
      };
    },
  });
}
