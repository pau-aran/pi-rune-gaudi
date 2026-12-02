import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type {
  AggregateGroup,
  AggregateRequest,
  AggregateResult,
  Box,
  Change,
  CommandRequest,
  CommandResult,
  DocumentInfo,
  EditRequest,
  EditResult,
  Entity,
  InfoResult,
  LayerInfo,
  LayoutInfo,
  PlotRequest,
  PlotResult,
  Point,
  ProtocolErrorCode,
  ProtocolImage,
  QueryFilter,
  QueryRequest,
  QueryResult,
  SaveRequest,
  SaveResult,
  ShowRequest,
  ShowResult,
  SnapshotRequest,
  SnapshotResult,
  StatusResult,
  UndoRequest,
  UndoResult,
} from "../extensions/gaudi/protocol.ts";
import defaultFixture from "./fixture.json";
import { applyEditOp } from "./ops.ts";
import { renderDrawingPng } from "./png.ts";

export class FakeOpError extends Error {
  constructor(readonly code: ProtocolErrorCode, message: string) {
    super(message);
  }
}

export type StoreImageFn = (png: Uint8Array, window: Box, width: number, height: number) => ProtocolImage;

export interface LayerSeed {
  name: string;
  color: number;
  linetype: string;
  on: boolean;
  frozen: boolean;
  locked: boolean;
}

export interface DrawingSeed {
  autocad: string;
  units: string;
  layout: string;
  document: DocumentInfo | null;
  layers: LayerSeed[];
  layouts: LayoutInfo[];
  textStyles: string[];
  dimStyles: string[];
  entities: Array<Record<string, unknown>>;
}

export function pointDistance(a: Point, b: Point): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

export function polylineLength(points: Point[], closed: boolean): number {
  if (points.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += pointDistance(points[i - 1]!, points[i]!);
  }
  if (closed && points.length >= 2) {
    total += pointDistance(points[points.length - 1]!, points[0]!);
  }
  return total;
}

export function polygonArea(points: Point[]): number {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum) / 2;
}

export function bboxFromPoints(points: Point[]): Box {
  if (points.length === 0) return [0, 0, 0, 0];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return [minX, minY, maxX, maxY];
}

export function boxesIntersect(a: Box, b: Box): boolean {
  return !(a[2] < b[0] || a[0] > b[2] || a[3] < b[1] || a[1] > b[3]);
}

function isBox(v: unknown): v is Box {
  return (
    Array.isArray(v) &&
    v.length === 4 &&
    v.every((n) => typeof n === "number" && Number.isFinite(n)) &&
    (v[0] as number) <= (v[2] as number) &&
    (v[1] as number) <= (v[3] as number)
  );
}

function matchesText(e: Entity, needle: string): boolean {
  if (e.type === "text" || e.type === "mtext" || e.type === "dimension") {
    return e.text.toLowerCase().includes(needle);
  }
  if (e.type === "insert") {
    return Object.values(e.attributes).some((val) => val.toLowerCase().includes(needle));
  }
  return false;
}

function entityLength(e: Entity): number {
  switch (e.type) {
    case "line":
    case "polyline":
      return e.length;
    case "circle":
      return 2 * Math.PI * e.radius;
    case "arc": {
      let sweep = ((e.endAngle - e.startAngle) % 360 + 360) % 360;
      if (sweep === 0) sweep = 360;
      return e.radius * ((sweep * Math.PI) / 180);
    }
    default:
      return 0;
  }
}

function entityArea(e: Entity): number {
  switch (e.type) {
    case "polyline":
      return e.closed ? (e.area ?? 0) : 0;
    case "circle":
      return Math.PI * e.radius * e.radius;
    case "hatch":
      return e.area;
    default:
      return 0;
  }
}

export function hydrateEntity(raw: Record<string, unknown>): Entity {
  const base = {
    handle: String(raw.handle),
    layer: String(raw.layer ?? "0"),
    color: typeof raw.color === "number" ? raw.color : 256,
    linetype: typeof raw.linetype === "string" ? raw.linetype : "ByLayer",
  };
  const type = String(raw.type);
  switch (type) {
    case "line": {
      const start = raw.start as Point;
      const end = raw.end as Point;
      return {
        ...base,
        type: "line",
        start: [start[0], start[1]],
        end: [end[0], end[1]],
        length: pointDistance(start, end),
        bbox: bboxFromPoints([start, end]),
      };
    }
    case "polyline": {
      const points = (raw.points as Point[]).map(([x, y]): Point => [x, y]);
      const closed = Boolean(raw.closed);
      const bulges = Array.isArray(raw.bulges) && (raw.bulges as number[]).some((b) => b !== 0)
        ? [...(raw.bulges as number[])]
        : undefined;
      return {
        ...base,
        type: "polyline",
        points,
        ...(bulges ? { bulges } : {}),
        closed,
        length: polylineLength(points, closed),
        ...(closed ? { area: polygonArea(points) } : {}),
        bbox: bboxFromPoints(points),
      };
    }
    case "circle": {
      const center = raw.center as Point;
      const radius = Number(raw.radius);
      return {
        ...base,
        type: "circle",
        center: [center[0], center[1]],
        radius,
        bbox: [center[0] - radius, center[1] - radius, center[0] + radius, center[1] + radius],
      };
    }
    case "arc": {
      const center = raw.center as Point;
      const radius = Number(raw.radius);
      const startAngle = Number(raw.startAngle);
      const endAngle = Number(raw.endAngle);
      const rad = (deg: number) => (deg * Math.PI) / 180;
      const pts: Point[] = [
        [center[0] + radius * Math.cos(rad(startAngle)), center[1] + radius * Math.sin(rad(startAngle))],
        [center[0] + radius * Math.cos(rad(endAngle)), center[1] + radius * Math.sin(rad(endAngle))],
      ];
      for (const cardinal of [0, 90, 180, 270]) {
        const norm = (a: number) => ((a % 360) + 360) % 360;
        const s = norm(startAngle);
        const e = norm(endAngle);
        const inside = s <= e ? cardinal >= s && cardinal <= e : cardinal >= s || cardinal <= e;
        if (inside) {
          pts.push([center[0] + radius * Math.cos(rad(cardinal)), center[1] + radius * Math.sin(rad(cardinal))]);
        }
      }
      return {
        ...base,
        type: "arc",
        center: [center[0], center[1]],
        radius,
        startAngle,
        endAngle,
        bbox: bboxFromPoints(pts),
      };
    }
    case "text":
    case "mtext": {
      const position = raw.position as Point;
      const text = String(raw.text ?? "");
      const height = Number(raw.height ?? 200);
      const rotation = Number(raw.rotation ?? 0);
      const style = String(raw.style ?? "Standard");
      const width = Math.max(height, text.length * height * 0.6);
      return {
        ...base,
        type,
        position: [position[0], position[1]],
        text,
        height,
        rotation,
        style,
        bbox: [position[0], position[1], position[0] + width, position[1] + height],
      };
    }
    case "insert": {
      const position = raw.position as Point;
      const rotation = Number(raw.rotation ?? 0);
      const scale = Array.isArray(raw.scale)
        ? ([Number(raw.scale[0]), Number(raw.scale[1])] as [number, number])
        : Number(raw.scale ?? 1);
      const attributes = { ...((raw.attributes as Record<string, string>) ?? {}) };
      const size = Array.isArray(scale) ? Math.max(Math.abs(scale[0]), Math.abs(scale[1])) * 400 : Math.abs(scale) * 400;
      return {
        ...base,
        type: "insert",
        name: String(raw.name),
        position: [position[0], position[1]],
        rotation,
        scale,
        attributes,
        bbox: [position[0], position[1], position[0] + size, position[1] + size],
      };
    }
    case "dimension": {
      const points = (raw.points as Point[]).map(([x, y]): Point => [x, y]);
      const measurement = typeof raw.measurement === "number"
        ? raw.measurement
        : points.length >= 2
          ? pointDistance(points[0]!, points[1]!)
          : 0;
      return {
        ...base,
        type: "dimension",
        kind: (raw.kind as "linear" | "aligned" | "angular" | "radial" | "diameter") ?? "linear",
        points,
        measurement,
        text: String(raw.text ?? Math.round(measurement)),
        style: String(raw.style ?? "ISO-25"),
        associative: raw.associative !== false,
        bbox: bboxFromPoints(points),
      };
    }
    case "hatch": {
      const bbox = (raw.bbox as Box | undefined) ?? [0, 0, 0, 0];
      return {
        ...base,
        type: "hatch",
        pattern: String(raw.pattern ?? "SOLID"),
        area: Number(raw.area ?? 0),
        bbox: [bbox[0], bbox[1], bbox[2], bbox[3]],
      };
    }
    default: {
      const bbox = (raw.bbox as Box | undefined) ?? [0, 0, 0, 0];
      return {
        ...base,
        type: "other",
        className: String(raw.className ?? "AcDbEntity"),
        bbox: [bbox[0], bbox[1], bbox[2], bbox[3]],
      };
    }
  }
}

interface DrawingSnapshot {
  layers: Map<string, LayerSeed>;
  entities: Map<string, Entity>;
  nextHandleNum: number;
  modified: boolean;
}

interface UndoEntry {
  batch: number;
  turn: string;
  label: string;
  before: DrawingSnapshot;
}

function evalFakeLisp(expr: string): string {
  const trimmed = expr.trim();
  const arith = /^\(([+\-*/])\s+([-\d.\s]+)\)$/.exec(trimmed);
  if (arith) {
    const op = arith[1]!;
    const nums = arith[2]!.trim().split(/\s+/).map(Number);
    if (nums.length > 0 && nums.every(Number.isFinite)) {
      if (op === "+") return String(nums.reduce((a, b) => a + b, 0));
      if (op === "*") return String(nums.reduce((a, b) => a * b, 1));
      if (op === "-") return String(nums.length === 1 ? -nums[0]! : nums.slice(1).reduce((a, b) => a - b, nums[0]!));
      if (op === "/" && nums.slice(1).every((n) => n !== 0)) {
        return String(nums.slice(1).reduce((a, b) => a / b, nums[0]!));
      }
    }
  }
  return trimmed;
}

export class FakeDrawing {
  autocad: string;
  units: string;
  layout: string;
  busy = false;
  document: DocumentInfo | null;
  layers: Map<string, LayerSeed>;
  layouts: LayoutInfo[];
  textStyles: string[];
  dimStyles: string[];
  entities: Map<string, Entity>;
  selection: Set<string> = new Set();
  highlighted: Set<string> = new Set();
  lastZoom: Box | null = null;
  private nextHandleNum = 0x200;
  private nextBatch = 1;
  private undoStack: UndoEntry[] = [];
  private externalDirty = false;

  constructor(seed: DrawingSeed = structuredClone(defaultFixture) as DrawingSeed) {
    this.autocad = seed.autocad;
    this.units = seed.units;
    this.layout = seed.layout;
    this.document = seed.document ? { ...seed.document } : null;
    this.layers = new Map(seed.layers.map((l) => [l.name, { ...l }]));
    this.layouts = seed.layouts.map((l) => ({ ...l }));
    this.textStyles = [...seed.textStyles];
    this.dimStyles = [...seed.dimStyles];
    this.entities = new Map();
    let maxHandle = 0x1ff;
    for (const raw of seed.entities) {
      const entity = hydrateEntity(raw);
      this.entities.set(entity.handle, entity);
      const parsed = Number.parseInt(entity.handle, 16);
      if (Number.isFinite(parsed) && parsed > maxHandle) maxHandle = parsed;
    }
    this.nextHandleNum = maxHandle + 1;
  }

  private captureSnapshot(): DrawingSnapshot {
    return {
      layers: new Map([...this.layers.entries()].map(([k, v]) => [k, { ...v }])),
      entities: new Map([...this.entities.entries()].map(([k, v]) => [k, structuredClone(v)])),
      nextHandleNum: this.nextHandleNum,
      modified: this.document?.modified ?? false,
    };
  }

  private restoreSnapshot(snap: DrawingSnapshot): void {
    this.layers = snap.layers;
    this.entities = snap.entities;
    this.nextHandleNum = snap.nextHandleNum;
    if (this.document) this.document.modified = snap.modified;
  }

  markExternalUserEdit(): void {
    this.externalDirty = true;
    if (this.document) this.document.modified = true;
  }

  status(): StatusResult {
    return {
      autocad: this.autocad,
      documents: this.document ? [{ ...this.document }] : [],
      units: this.document ? this.units : "",
      layout: this.document ? this.layout : "",
      busy: this.busy,
    };
  }

  extents(): Box {
    if (this.entities.size === 0) return [0, 0, 0, 0];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const e of this.entities.values()) {
      if (e.bbox[0] < minX) minX = e.bbox[0];
      if (e.bbox[1] < minY) minY = e.bbox[1];
      if (e.bbox[2] > maxX) maxX = e.bbox[2];
      if (e.bbox[3] > maxY) maxY = e.bbox[3];
    }
    return [minX, minY, maxX, maxY];
  }

  info(): InfoResult {
    const layerCounts = new Map<string, number>();
    const blockCounts = new Map<string, number>();
    for (const e of this.entities.values()) {
      layerCounts.set(e.layer, (layerCounts.get(e.layer) ?? 0) + 1);
      if (e.type === "insert") {
        blockCounts.set(e.name, (blockCounts.get(e.name) ?? 0) + 1);
      }
    }

    const layers: LayerInfo[] = [...this.layers.values()].map((l) => ({
      ...l,
      count: layerCounts.get(l.name) ?? 0,
    }));

    const blocks = [...blockCounts.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, count]) => ({ name, count }));

    return {
      layers,
      blocks,
      layouts: this.layouts.map((l) => ({ ...l })),
      textStyles: [...this.textStyles],
      dimStyles: [...this.dimStyles],
      extents: this.extents(),
    };
  }

  private filterEntities(filter: QueryFilter): Entity[] {
    if (filter.within !== undefined && !isBox(filter.within)) {
      throw new FakeOpError("invalid", "within must be [minX, minY, maxX, maxY].");
    }
    const typeSet = filter.types ? new Set(filter.types) : null;
    const layerSet = filter.layers ? new Set(filter.layers) : null;
    const handleSet = filter.handles ? new Set(filter.handles) : null;
    const needle = filter.text !== undefined ? filter.text.toLowerCase() : null;

    const matched: Entity[] = [];
    for (const e of this.entities.values()) {
      if (typeSet && !typeSet.has(e.type)) continue;
      if (layerSet && !layerSet.has(e.layer)) continue;
      if (filter.block !== undefined && (e.type !== "insert" || e.name !== filter.block)) continue;
      if (filter.within && !boxesIntersect(e.bbox, filter.within)) continue;
      if (needle !== null && !matchesText(e, needle)) continue;
      if (handleSet && !handleSet.has(e.handle)) continue;
      if (filter.selection === true && !this.selection.has(e.handle)) continue;
      matched.push(structuredClone(e));
    }
    return matched;
  }

  query(req: QueryRequest): QueryResult {
    const offset = req.offset ?? 0;
    const limit = req.limit ?? 100;
    if (!Number.isInteger(offset) || offset < 0) {
      throw new FakeOpError("invalid", "offset must be a non-negative integer.");
    }
    if (!Number.isInteger(limit) || limit < 0 || limit > 500) {
      throw new FakeOpError("invalid", "limit must be an integer between 0 and 500.");
    }
    const matched = this.filterEntities(req);
    return {
      entities: matched.slice(offset, offset + limit),
      total: matched.length,
      offset,
    };
  }

  aggregate(req: AggregateRequest): AggregateResult {
    if (req.groupBy !== "layer" && req.groupBy !== "type" && req.groupBy !== "block") {
      throw new FakeOpError("invalid", "groupBy must be 'layer', 'type', or 'block'.");
    }
    const matched = this.filterEntities(req);
    const map = new Map<string, AggregateGroup>();

    for (const e of matched) {
      let key: string | null;
      if (req.groupBy === "layer") key = e.layer;
      else if (req.groupBy === "type") key = e.type;
      else key = e.type === "insert" ? e.name : null;

      if (key === null) continue;
      const g = map.get(key) ?? { key, count: 0, length: 0, area: 0 };
      g.count += 1;
      g.length += entityLength(e);
      g.area += entityArea(e);
      map.set(key, g);
    }

    const groups = [...map.values()]
      .map((g) => ({
        key: g.key,
        count: g.count,
        length: Math.round(g.length * 1000) / 1000,
        area: Math.round(g.area * 1000) / 1000,
      }))
      .sort((a, b) => a.key.localeCompare(b.key));

    return { groups };
  }

  show(req: ShowRequest): ShowResult {
    if (!Array.isArray(req.handles)) {
      throw new FakeOpError("invalid", "handles must be an array of entity handles.");
    }
    if (req.handles.length === 0) {
      this.highlighted.clear();
      return {};
    }
    const found: Entity[] = [];
    for (const h of req.handles) {
      const entity = this.entities.get(h);
      if (!entity) {
        throw new FakeOpError("not_found", `Entity handle not found: ${h}`);
      }
      found.push(entity);
    }
    if (req.highlight !== false) {
      this.highlighted = new Set(req.handles);
    }
    if (req.zoom !== false) {
      const pts: Point[] = found.flatMap((e): Point[] => [
        [e.bbox[0], e.bbox[1]],
        [e.bbox[2], e.bbox[3]],
      ]);
      this.lastZoom = bboxFromPoints(pts);
    }
    return {};
  }

  private renderRegion(
    entities: Map<string, Entity>,
    layers: Map<string, LayerSeed>,
    windowBox: Box,
    width: number,
  ) {
    const layerColors = new Map<string, number>();
    for (const l of layers.values()) {
      layerColors.set(l.name, l.color);
    }
    const visible = [...entities.values()].filter((e) => {
      const layer = layers.get(e.layer);
      if (layer && (!layer.on || layer.frozen)) return false;
      return boxesIntersect(e.bbox, windowBox);
    });
    return renderDrawingPng(visible, layerColors, this.highlighted, windowBox, width);
  }

  private editWindow(changes: Change[]): Box {
    const pts: Point[] = [];
    for (const c of changes) {
      if (c.before) {
        pts.push([c.before.bbox[0], c.before.bbox[1]], [c.before.bbox[2], c.before.bbox[3]]);
      }
      if (c.after) {
        pts.push([c.after.bbox[0], c.after.bbox[1]], [c.after.bbox[2], c.after.bbox[3]]);
      }
    }
    if (pts.length === 0) return this.extents();
    const [minX, minY, maxX, maxY] = bboxFromPoints(pts);
    const dx = maxX - minX;
    const dy = maxY - minY;
    const mx = dx > 0 ? dx * 0.1 : Math.max(dy * 0.1, 50);
    const my = dy > 0 ? dy * 0.1 : Math.max(dx * 0.1, 50);
    return [minX - mx, minY - my, maxX + mx, maxY + my];
  }

  snapshot(req: SnapshotRequest, storeImage: StoreImageFn): SnapshotResult {
    const width = req.width ?? 1024;
    if (!Number.isInteger(width) || width < 16 || width > 4096) {
      throw new FakeOpError("invalid", "width must be an integer between 16 and 4096.");
    }
    if (req.window !== undefined && !isBox(req.window)) {
      throw new FakeOpError("invalid", "window must be [minX, minY, maxX, maxY].");
    }
    const windowBox: Box = req.window ? [...req.window] : this.extents();
    const rendered = this.renderRegion(this.entities, this.layers, windowBox, width);
    const image = storeImage(rendered.png, windowBox, rendered.width, rendered.height);
    return {
      image,
      data: Buffer.from(rendered.png).toString("base64"),
    };
  }

  edit(req: EditRequest, storeImage: StoreImageFn): EditResult {
    if (typeof req.turn !== "string" || req.turn.length === 0) {
      throw new FakeOpError("invalid", "turn must be a non-empty string.");
    }
    if (typeof req.label !== "string" || req.label.length === 0) {
      throw new FakeOpError("invalid", "label must be a non-empty string.");
    }
    if (!Array.isArray(req.ops) || req.ops.length === 0) {
      throw new FakeOpError("invalid", "ops must be a non-empty array.");
    }

    const before = this.captureSnapshot();
    const state = {
      layers: this.layers,
      entities: this.entities,
      allocHandle: () => (this.nextHandleNum++).toString(16).toUpperCase(),
    };

    for (let i = 0; i < req.ops.length; i++) {
      try {
        applyEditOp(state, req.ops[i]!);
      } catch (err) {
        this.restoreSnapshot(before);
        if (err instanceof FakeOpError) {
          throw new FakeOpError(err.code, `op ${i}: ${err.message}`);
        }
        throw new FakeOpError("internal", `op ${i}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    const changes: Change[] = [];
    for (const [handle, afterEntity] of this.entities.entries()) {
      const prevEntity = before.entities.get(handle);
      if (!prevEntity) {
        changes.push({
          kind: "added",
          handle,
          type: afterEntity.type,
          layer: afterEntity.layer,
          after: structuredClone(afterEntity),
        });
      } else if (JSON.stringify(prevEntity) !== JSON.stringify(afterEntity)) {
        changes.push({
          kind: "modified",
          handle,
          type: afterEntity.type,
          layer: afterEntity.layer,
          before: structuredClone(prevEntity),
          after: structuredClone(afterEntity),
        });
      }
    }
    for (const [handle, prevEntity] of before.entities.entries()) {
      if (!this.entities.has(handle)) {
        changes.push({
          kind: "deleted",
          handle,
          type: prevEntity.type,
          layer: prevEntity.layer,
          before: structuredClone(prevEntity),
        });
      }
    }

    const batch = this.nextBatch++;
    this.undoStack.push({ batch, turn: req.turn, label: req.label, before });
    this.externalDirty = false;
    if (this.document) this.document.modified = true;

    const windowBox = this.editWindow(changes);
    const beforeRendered = this.renderRegion(before.entities, before.layers, windowBox, 1024);
    const afterRendered = this.renderRegion(this.entities, this.layers, windowBox, 1024);
    const beforeImage = storeImage(beforeRendered.png, windowBox, beforeRendered.width, beforeRendered.height);
    const afterImage = storeImage(afterRendered.png, windowBox, afterRendered.width, afterRendered.height);

    return { batch, changes, before: beforeImage, after: afterImage };
  }

  undo(req: UndoRequest): { result: UndoResult; turn: string } {
    if (req.scope !== "batch" && req.scope !== "turn") {
      throw new FakeOpError("invalid", "scope must be 'batch' or 'turn'.");
    }
    if (this.externalDirty) {
      throw new FakeOpError("invalid", "Cannot undo: drawing was modified outside Gaudi since the last agent batch.");
    }
    if (this.undoStack.length === 0) {
      throw new FakeOpError("invalid", "No agent batches to undo.");
    }

    if (req.scope === "batch") {
      const top = this.undoStack.pop()!;
      this.restoreSnapshot(top.before);
      return { result: { undone: [top.batch] }, turn: top.turn };
    }

    if (typeof req.turn !== "string" || req.turn.length === 0) {
      throw new FakeOpError("invalid", "turn is required when scope is 'turn'.");
    }
    const top = this.undoStack[this.undoStack.length - 1]!;
    if (top.turn !== req.turn) {
      throw new FakeOpError("invalid", `Top undo batch belongs to turn '${top.turn}', not '${req.turn}'.`);
    }

    const undone: number[] = [];
    let oldestSnap = top.before;
    while (this.undoStack.length > 0 && this.undoStack[this.undoStack.length - 1]!.turn === req.turn) {
      const entry = this.undoStack.pop()!;
      undone.push(entry.batch);
      oldestSnap = entry.before;
    }
    this.restoreSnapshot(oldestSnap);
    return { result: { undone }, turn: req.turn };
  }

  command(req: CommandRequest): CommandResult {
    const hasCommand = typeof req.command === "string" && req.command.trim().length > 0;
    const hasLisp = typeof req.lisp === "string" && req.lisp.trim().length > 0;
    if (hasCommand === hasLisp) {
      throw new FakeOpError("invalid", "Provide exactly one of 'command' or 'lisp'.");
    }
    if (hasLisp) {
      return { output: evalFakeLisp(req.lisp!) };
    }
    const cmd = req.command!.trim();
    if (cmd.toUpperCase().startsWith("_ZOOM")) {
      this.lastZoom = this.extents();
      return { output: `Command: ${cmd}\nRegenerating model.` };
    }
    return { output: `Command: ${cmd}\nOK` };
  }

  plot(req: PlotRequest): PlotResult {
    if (typeof req.layout !== "string" || req.layout.trim().length === 0) {
      throw new FakeOpError("invalid", "layout is required.");
    }
    const layout = this.layouts.find((l) => l.name === req.layout);
    if (!layout) {
      throw new FakeOpError("not_found", `Layout not found: ${req.layout}`);
    }
    if (typeof req.plotStyle !== "string" || req.plotStyle.trim().length === 0) {
      throw new FakeOpError("invalid", "plotStyle is required.");
    }
    if (typeof req.path !== "string" || req.path.trim().length === 0) {
      throw new FakeOpError("invalid", "path is required.");
    }

    const paper = req.paper ?? layout.paper;
    const label = `${this.document?.name ?? "drawing"} | ${layout.name} | ${req.plotStyle} | ${paper}`.replace(
      /[()\\]/g,
      " ",
    );
    const pdf = buildMinimalPdf(label);
    mkdirSync(dirname(req.path), { recursive: true });
    writeFileSync(req.path, pdf);
    return { path: req.path, pages: 1 };
  }

  save(req: SaveRequest): SaveResult {
    const rec = req as { copyTo?: unknown; format?: unknown };
    if (rec.copyTo !== undefined) {
      if (typeof rec.copyTo !== "string" || rec.copyTo.trim().length === 0) {
        throw new FakeOpError("invalid", "copyTo must be a non-empty path.");
      }
      if (rec.format !== "dwg" && rec.format !== "dxf") {
        throw new FakeOpError("invalid", "format must be 'dwg' or 'dxf'.");
      }
      mkdirSync(dirname(rec.copyTo), { recursive: true });
      const content = rec.format === "dxf"
        ? `0\nSECTION\n2\nHEADER\n0\nENDSEC\n0\nEOF\n`
        : JSON.stringify({ format: "dwg", document: this.document?.name, entities: this.entities.size });
      writeFileSync(rec.copyTo, content, "utf8");
      return { path: rec.copyTo };
    }

    if (!this.document) {
      throw new FakeOpError("no_document", "No drawing is open.");
    }
    this.document.modified = false;
    return { path: this.document.path };
  }
}

function buildMinimalPdf(title: string): Buffer {
  const stream = `BT /F1 12 Tf 40 760 Td (${title}) Tj ET`;
  const objects = [
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj\n",
    "4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
    `5 0 obj << /Length ${Buffer.byteLength(stream, "utf8")} >> stream\n${stream}\nendstream endobj\n`,
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(out, "utf8"));
    out += obj;
  }
  const xrefStart = Buffer.byteLength(out, "utf8");
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    out += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  out += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(out, "utf8");
}
