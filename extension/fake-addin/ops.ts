import type {
  AddEntityInput,
  Box,
  EditOp,
  Entity,
  Point,
  SetEntityProps,
} from "../extensions/gaudi/protocol.ts";
import { bboxFromPoints, boxesIntersect, FakeOpError, hydrateEntity, type LayerSeed } from "./drawing.ts";

export interface MutableDrawingState {
  layers: Map<string, LayerSeed>;
  entities: Map<string, Entity>;
  allocHandle(): string;
}

function addPoint([x, y]: Point, [dx, dy]: Point): Point {
  return [x + dx, y + dy];
}

function rotatePoint([x, y]: Point, [bx, by]: Point, deg: number): Point {
  const rad = (deg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const rx = x - bx;
  const ry = y - by;
  return [roundCoord(bx + rx * c - ry * s), roundCoord(by + rx * s + ry * c)];
}

function scalePoint([x, y]: Point, [bx, by]: Point, factor: number): Point {
  return [roundCoord(bx + (x - bx) * factor), roundCoord(by + (y - by) * factor)];
}

function mirrorPoint([x, y]: Point, [p1, p2]: [Point, Point]): Point {
  const dx = p2[0] - p1[0];
  const dy = p2[1] - p1[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) throw new FakeOpError("invalid", "mirror line points must be distinct.");
  const ux = dx / Math.sqrt(lenSq);
  const uy = dy / Math.sqrt(lenSq);
  const vx = x - p1[0];
  const vy = y - p1[1];
  const dot = vx * ux + vy * uy;
  return [roundCoord(p1[0] + 2 * dot * ux - vx), roundCoord(p1[1] + 2 * dot * uy - vy)];
}

function roundCoord(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

function pointInBox([x, y]: Point, [x0, y0, x1, y1]: Box): boolean {
  return x >= x0 && x <= x1 && y >= y0 && y <= y1;
}

function assertUnlocked(state: MutableDrawingState, entity: Entity): void {
  const layer = state.layers.get(entity.layer);
  if (layer?.locked) {
    throw new FakeOpError("invalid", `Layer '${entity.layer}' is locked.`);
  }
}

function getEntity(state: MutableDrawingState, handle: string): Entity {
  const entity = state.entities.get(handle);
  if (!entity) throw new FakeOpError("not_found", `Entity handle not found: ${handle}`);
  return entity;
}

function translateEntity(entity: Entity, delta: Point, handle = entity.handle): Entity {
  const raw: Record<string, unknown> = structuredClone(entity) as unknown as Record<string, unknown>;
  raw.handle = handle;
  switch (entity.type) {
    case "line":
      raw.start = addPoint(entity.start, delta);
      raw.end = addPoint(entity.end, delta);
      break;
    case "polyline":
      raw.points = entity.points.map((p) => addPoint(p, delta));
      break;
    case "circle":
    case "arc":
      raw.center = addPoint(entity.center, delta);
      break;
    case "text":
    case "mtext":
    case "insert":
      raw.position = addPoint(entity.position, delta);
      break;
    case "dimension":
      raw.points = entity.points.map((p) => addPoint(p, delta));
      break;
    case "hatch":
    case "other":
      raw.bbox = [
        entity.bbox[0] + delta[0],
        entity.bbox[1] + delta[1],
        entity.bbox[2] + delta[0],
        entity.bbox[3] + delta[1],
      ];
      break;
  }
  return hydrateEntity(raw);
}

function transformPointsEntity(
  entity: Entity,
  ptFn: (p: Point) => Point,
  opts: { rotateDeg?: number; scaleFactor?: number; mirrorLine?: [Point, Point]; handle?: string },
): Entity {
  if (entity.type === "other") {
    throw new FakeOpError("invalid", `Entity '${entity.handle}' of type 'other' cannot be transformed.`);
  }
  const raw: Record<string, unknown> = structuredClone(entity) as unknown as Record<string, unknown>;
  raw.handle = opts.handle ?? entity.handle;

  switch (entity.type) {
    case "line":
      raw.start = ptFn(entity.start);
      raw.end = ptFn(entity.end);
      break;
    case "polyline":
      raw.points = entity.points.map(ptFn);
      break;
    case "circle":
      raw.center = ptFn(entity.center);
      if (opts.scaleFactor !== undefined) raw.radius = roundCoord(entity.radius * opts.scaleFactor);
      break;
    case "arc": {
      raw.center = ptFn(entity.center);
      if (opts.scaleFactor !== undefined) raw.radius = roundCoord(entity.radius * opts.scaleFactor);
      if (opts.rotateDeg !== undefined) {
        raw.startAngle = (entity.startAngle + opts.rotateDeg) % 360;
        raw.endAngle = (entity.endAngle + opts.rotateDeg) % 360;
      }
      if (opts.mirrorLine) {
        const [p1, p2] = opts.mirrorLine;
        const theta = (Math.atan2(p2[1] - p1[1], p2[0] - p1[0]) * 180) / Math.PI;
        raw.startAngle = roundCoord(2 * theta - entity.endAngle);
        raw.endAngle = roundCoord(2 * theta - entity.startAngle);
      }
      break;
    }
    case "text":
    case "mtext":
      raw.position = ptFn(entity.position);
      if (opts.rotateDeg !== undefined) raw.rotation = (entity.rotation + opts.rotateDeg) % 360;
      if (opts.scaleFactor !== undefined) raw.height = roundCoord(entity.height * opts.scaleFactor);
      break;
    case "insert":
      raw.position = ptFn(entity.position);
      if (opts.rotateDeg !== undefined) raw.rotation = (entity.rotation + opts.rotateDeg) % 360;
      if (opts.scaleFactor !== undefined) {
        raw.scale = Array.isArray(entity.scale)
          ? [roundCoord(entity.scale[0] * opts.scaleFactor), roundCoord(entity.scale[1] * opts.scaleFactor)]
          : roundCoord(entity.scale * opts.scaleFactor);
      }
      break;
    case "dimension":
      raw.points = entity.points.map(ptFn);
      delete raw.measurement;
      break;
    case "hatch": {
      const [x0, y0, x1, y1] = entity.bbox;
      const corners = [ptFn([x0, y0]), ptFn([x1, y0]), ptFn([x1, y1]), ptFn([x0, y1])];
      raw.bbox = bboxFromPoints(corners);
      if (opts.scaleFactor !== undefined) raw.area = roundCoord(entity.area * opts.scaleFactor * opts.scaleFactor);
      break;
    }
  }
  return hydrateEntity(raw);
}

function applyAdd(state: MutableDrawingState, entity: AddEntityInput): void {
  const layer = entity.layer || "0";
  if (!state.layers.has(layer)) {
    throw new FakeOpError("not_found", `Layer not found: ${layer}`);
  }
  const layerMeta = state.layers.get(layer)!;
  if (layerMeta.locked) {
    throw new FakeOpError("invalid", `Layer '${layer}' is locked.`);
  }

  const handle = state.allocHandle();
  if (entity.type === "hatch") {
    if (!Array.isArray(entity.boundary) || entity.boundary.length === 0) {
      throw new FakeOpError("invalid", "hatch boundary must be a non-empty array of handles.");
    }
    let area = 0;
    const pts: Point[] = [];
    for (const h of entity.boundary) {
      const b = getEntity(state, h);
      if (b.type === "polyline" && b.closed) {
        area += b.area ?? 0;
      } else if (b.type === "circle") {
        area += Math.PI * b.radius * b.radius;
      } else {
        throw new FakeOpError("invalid", `Boundary handle '${h}' is not a closed polyline or circle.`);
      }
      pts.push([b.bbox[0], b.bbox[1]], [b.bbox[2], b.bbox[3]]);
    }
    const created = hydrateEntity({
      handle,
      type: "hatch",
      layer,
      color: entity.color,
      linetype: entity.linetype,
      pattern: entity.pattern,
      area: roundCoord(area),
      bbox: bboxFromPoints(pts),
    });
    state.entities.set(handle, created);
    return;
  }

  if (entity.type === "dimension" && entity.kind !== "linear" && entity.kind !== "aligned") {
    throw new FakeOpError("invalid", "add dimension supports only 'linear' or 'aligned' kind.");
  }

  const created = hydrateEntity({ ...(entity as unknown as Record<string, unknown>), handle, layer });
  state.entities.set(handle, created);
}

function applyOffset(state: MutableDrawingState, handle: string, distance: number, side: Point): void {
  if (!(typeof distance === "number" && Number.isFinite(distance) && distance > 0)) {
    throw new FakeOpError("invalid", "offset distance must be a positive number.");
  }
  const src = getEntity(state, handle);
  const newHandle = state.allocHandle();

  if (src.type === "line") {
    const dx = src.end[0] - src.start[0];
    const dy = src.end[1] - src.start[1];
    const len = Math.hypot(dx, dy);
    if (len === 0) throw new FakeOpError("invalid", "Cannot offset a zero-length line.");
    const nx = -dy / len;
    const ny = dx / len;
    const dot = (side[0] - src.start[0]) * nx + (side[1] - src.start[1]) * ny;
    const sign = dot >= 0 ? 1 : -1;
    const delta: Point = [roundCoord(nx * distance * sign), roundCoord(ny * distance * sign)];
    state.entities.set(newHandle, translateEntity(src, delta, newHandle));
    return;
  }

  if (src.type === "circle") {
    const d = Math.hypot(side[0] - src.center[0], side[1] - src.center[1]);
    const nextRadius = d >= src.radius ? src.radius + distance : src.radius - distance;
    if (nextRadius <= 0) {
      throw new FakeOpError("invalid", "offset distance exceeds circle radius.");
    }
    const raw: Record<string, unknown> = { ...(src as unknown as Record<string, unknown>), handle: newHandle, radius: roundCoord(nextRadius) };
    state.entities.set(newHandle, hydrateEntity(raw));
    return;
  }

  if (src.type === "polyline" && src.points.length >= 2) {
    const p0 = src.points[0]!;
    const p1 = src.points[1]!;
    const dx = p1[0] - p0[0];
    const dy = p1[1] - p0[1];
    const len = Math.hypot(dx, dy);
    if (len === 0) throw new FakeOpError("invalid", "Cannot offset degenerate polyline.");
    if (src.closed) {
      const cx = (src.bbox[0] + src.bbox[2]) / 2;
      const cy = (src.bbox[1] + src.bbox[3]) / 2;
      const outward = !pointInBox(side, src.bbox);
      const pts = src.points.map(([x, y]): Point => [
        roundCoord(x + (x >= cx ? 1 : -1) * (outward ? distance : -distance)),
        roundCoord(y + (y >= cy ? 1 : -1) * (outward ? distance : -distance)),
      ]);
      const raw: Record<string, unknown> = { ...(src as unknown as Record<string, unknown>), handle: newHandle, points: pts };
      state.entities.set(newHandle, hydrateEntity(raw));
      return;
    }
    const nx = -dy / len;
    const ny = dx / len;
    const sign = (side[0] - p0[0]) * nx + (side[1] - p0[1]) * ny >= 0 ? 1 : -1;
    const delta: Point = [roundCoord(nx * distance * sign), roundCoord(ny * distance * sign)];
    state.entities.set(newHandle, translateEntity(src, delta, newHandle));
    return;
  }

  throw new FakeOpError("invalid", `offset does not support entity type '${src.type}'.`);
}

function applyStretch(state: MutableDrawingState, win: Box, delta: Point): void {
  for (const [handle, entity] of state.entities.entries()) {
    if (!boxesIntersect(entity.bbox, win)) continue;
    if (state.layers.get(entity.layer)?.locked) continue;

    if (entity.type === "line") {
      const sIn = pointInBox(entity.start, win);
      const eIn = pointInBox(entity.end, win);
      if (!sIn && !eIn) continue;
      state.entities.set(
        handle,
        hydrateEntity({
          ...(entity as unknown as Record<string, unknown>),
          start: sIn ? addPoint(entity.start, delta) : entity.start,
          end: eIn ? addPoint(entity.end, delta) : entity.end,
        }),
      );
      continue;
    }

    if (entity.type === "polyline" || entity.type === "dimension") {
      let moved = false;
      const points = entity.points.map((p): Point => {
        if (pointInBox(p, win)) {
          moved = true;
          return addPoint(p, delta);
        }
        return p;
      });
      if (!moved) continue;
      const raw: Record<string, unknown> = { ...(entity as unknown as Record<string, unknown>), points };
      if (entity.type === "dimension") delete raw.measurement;
      state.entities.set(handle, hydrateEntity(raw));
      continue;
    }

    if (entity.type === "circle" || entity.type === "arc") {
      if (pointInBox(entity.center, win)) {
        state.entities.set(handle, translateEntity(entity, delta));
      }
      continue;
    }

    if (entity.type === "text" || entity.type === "mtext" || entity.type === "insert") {
      if (pointInBox(entity.position, win)) {
        state.entities.set(handle, translateEntity(entity, delta));
      }
    }
  }
}

function applySet(state: MutableDrawingState, handles: string[], props: SetEntityProps): void {
  if (props.layer !== undefined && !state.layers.has(props.layer)) {
    throw new FakeOpError("not_found", `Layer not found: ${props.layer}`);
  }
  for (const h of handles) {
    const entity = getEntity(state, h);
    assertUnlocked(state, entity);
    if (entity.type === "other") {
      throw new FakeOpError("invalid", `Entity '${h}' of type 'other' does not support set.`);
    }
    const raw: Record<string, unknown> = structuredClone(entity) as unknown as Record<string, unknown>;
    if (props.layer !== undefined) raw.layer = props.layer;
    if (props.color !== undefined) raw.color = props.color;
    if (props.linetype !== undefined) raw.linetype = props.linetype;
    if (props.text !== undefined) {
      if (entity.type !== "text" && entity.type !== "mtext" && entity.type !== "dimension") {
        throw new FakeOpError("invalid", `Cannot set text on entity '${h}' of type '${entity.type}'.`);
      }
      raw.text = props.text;
    }
    if (props.height !== undefined) {
      if (entity.type !== "text" && entity.type !== "mtext") {
        throw new FakeOpError("invalid", `Cannot set height on entity '${h}' of type '${entity.type}'.`);
      }
      raw.height = props.height;
    }
    if (props.attributes !== undefined) {
      if (entity.type !== "insert") {
        throw new FakeOpError("invalid", `Cannot set attributes on entity '${h}' of type '${entity.type}'.`);
      }
      raw.attributes = { ...entity.attributes, ...props.attributes };
    }
    state.entities.set(h, hydrateEntity(raw));
  }
}

function applyLayer(
  state: MutableDrawingState,
  action: "create" | "rename" | "delete" | "set",
  name: string,
  props: { newName?: string; color?: number; linetype?: string; on?: boolean; frozen?: boolean; locked?: boolean } = {},
): void {
  if (!name) throw new FakeOpError("invalid", "layer name is required.");

  if (action === "create") {
    if (state.layers.has(name)) throw new FakeOpError("invalid", `Layer already exists: ${name}`);
    state.layers.set(name, {
      name,
      color: props.color ?? 7,
      linetype: props.linetype ?? "Continuous",
      on: props.on ?? true,
      frozen: props.frozen ?? false,
      locked: props.locked ?? false,
    });
    return;
  }

  const existing = state.layers.get(name);
  if (!existing) throw new FakeOpError("not_found", `Layer not found: ${name}`);

  if (action === "rename") {
    if (name === "0") throw new FakeOpError("invalid", "Cannot rename layer '0'.");
    const newName = props.newName?.trim();
    if (!newName) throw new FakeOpError("invalid", "layer rename requires props.newName.");
    if (state.layers.has(newName)) throw new FakeOpError("invalid", `Layer already exists: ${newName}`);
    state.layers.delete(name);
    state.layers.set(newName, { ...existing, name: newName });
    for (const [h, entity] of state.entities.entries()) {
      if (entity.layer === name) {
        state.entities.set(h, { ...entity, layer: newName });
      }
    }
    return;
  }

  if (action === "delete") {
    if (name === "0") throw new FakeOpError("invalid", "Cannot delete layer '0'.");
    for (const entity of state.entities.values()) {
      if (entity.layer === name) {
        throw new FakeOpError("invalid", `Cannot delete non-empty layer '${name}'.`);
      }
    }
    state.layers.delete(name);
    return;
  }

  if (action === "set") {
    state.layers.set(name, {
      ...existing,
      ...(props.color !== undefined ? { color: props.color } : {}),
      ...(props.linetype !== undefined ? { linetype: props.linetype } : {}),
      ...(props.on !== undefined ? { on: props.on } : {}),
      ...(props.frozen !== undefined ? { frozen: props.frozen } : {}),
      ...(props.locked !== undefined ? { locked: props.locked } : {}),
    });
    return;
  }

  throw new FakeOpError("invalid", `Unknown layer action: ${String(action)}`);
}

export function applyEditOp(state: MutableDrawingState, op: EditOp): void {
  switch (op.op) {
    case "add":
      applyAdd(state, op.entity);
      return;
    case "move":
      for (const h of op.handles) {
        const entity = getEntity(state, h);
        assertUnlocked(state, entity);
        state.entities.set(h, translateEntity(entity, op.delta));
      }
      return;
    case "copy":
      for (const h of op.handles) {
        const entity = getEntity(state, h);
        const nextHandle = state.allocHandle();
        state.entities.set(nextHandle, translateEntity(entity, op.delta, nextHandle));
      }
      return;
    case "rotate":
      for (const h of op.handles) {
        const entity = getEntity(state, h);
        assertUnlocked(state, entity);
        state.entities.set(
          h,
          transformPointsEntity(entity, (p) => rotatePoint(p, op.base, op.angle), { rotateDeg: op.angle }),
        );
      }
      return;
    case "scale":
      if (!(typeof op.factor === "number" && Number.isFinite(op.factor) && op.factor > 0)) {
        throw new FakeOpError("invalid", "scale factor must be a positive number.");
      }
      for (const h of op.handles) {
        const entity = getEntity(state, h);
        assertUnlocked(state, entity);
        state.entities.set(
          h,
          transformPointsEntity(entity, (p) => scalePoint(p, op.base, op.factor), { scaleFactor: op.factor }),
        );
      }
      return;
    case "mirror":
      for (const h of op.handles) {
        const entity = getEntity(state, h);
        if (!op.keep) assertUnlocked(state, entity);
        const targetHandle = op.keep ? state.allocHandle() : h;
        const mirrored = transformPointsEntity(entity, (p) => mirrorPoint(p, op.line), {
          mirrorLine: op.line,
          handle: targetHandle,
        });
        state.entities.set(targetHandle, mirrored);
      }
      return;
    case "offset":
      applyOffset(state, op.handle, op.distance, op.side);
      return;
    case "stretch":
      applyStretch(state, op.window, op.delta);
      return;
    case "delete":
      for (const h of op.handles) {
        const entity = getEntity(state, h);
        assertUnlocked(state, entity);
        state.entities.delete(h);
      }
      return;
    case "set":
      applySet(state, op.handles, op.props);
      return;
    case "layer":
      applyLayer(state, op.action, op.name, op.props);
      return;
    default:
      throw new FakeOpError("invalid", `Unknown op: ${String((op as { op?: unknown }).op)}`);
  }
}
