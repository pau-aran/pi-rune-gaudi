import type {
  Box,
  DocumentInfo,
  Entity,
  InfoResult,
  LayerInfo,
  LayoutInfo,
  Point,
  StatusResult,
} from "../extensions/gaudi/protocol.ts";
import defaultFixture from "./fixture.json";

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
    for (const raw of seed.entities) {
      const entity = hydrateEntity(raw);
      this.entities.set(entity.handle, entity);
    }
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
}
