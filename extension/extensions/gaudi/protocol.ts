export type Point = [number, number];
export type Box = [number, number, number, number];

export type ProtocolErrorCode =
  | "unauthorized"
  | "invalid"
  | "not_found"
  | "no_document"
  | "busy"
  | "internal";

export interface ProtocolErrorBody {
  code: ProtocolErrorCode;
  message: string;
}

export type ProtocolResponse<T> =
  | { ok: true; result: T }
  | { ok: false; error: ProtocolErrorBody };

export interface AddinDiscoveryFile {
  protocol: number;
  port: number;
  token: string;
  pid: number;
  autocad: string;
}

export interface EntityBase {
  handle: string;
  layer: string;
  color: number;
  linetype: string;
  bbox: Box;
}

export interface LineEntity extends EntityBase {
  type: "line";
  start: Point;
  end: Point;
  length: number;
}

export interface PolylineEntity extends EntityBase {
  type: "polyline";
  points: Point[];
  bulges?: number[];
  closed: boolean;
  length: number;
  area?: number;
}

export interface CircleEntity extends EntityBase {
  type: "circle";
  center: Point;
  radius: number;
}

export interface ArcEntity extends EntityBase {
  type: "arc";
  center: Point;
  radius: number;
  startAngle: number;
  endAngle: number;
}

export interface TextEntity extends EntityBase {
  type: "text" | "mtext";
  position: Point;
  text: string;
  height: number;
  rotation: number;
  style: string;
}

export interface InsertEntity extends EntityBase {
  type: "insert";
  name: string;
  position: Point;
  rotation: number;
  scale: [number, number] | number;
  attributes: Record<string, string>;
}

export type DimensionKind = "linear" | "aligned" | "angular" | "radial" | "diameter";

export interface DimensionEntity extends EntityBase {
  type: "dimension";
  kind: DimensionKind;
  points: Point[];
  measurement: number;
  text: string;
  style: string;
  associative: boolean;
}

export interface HatchEntity extends EntityBase {
  type: "hatch";
  pattern: string;
  area: number;
}

export interface OtherEntity extends EntityBase {
  type: "other";
  className: string;
}

export type Entity =
  | LineEntity
  | PolylineEntity
  | CircleEntity
  | ArcEntity
  | TextEntity
  | InsertEntity
  | DimensionEntity
  | HatchEntity
  | OtherEntity;

export type EntityType = Entity["type"];

export interface DocumentInfo {
  name: string;
  path: string;
  active: boolean;
  modified: boolean;
}

export interface StatusResult {
  autocad: string;
  documents: DocumentInfo[];
  units: string;
  layout: string;
  busy: boolean;
}

export interface LayerInfo {
  name: string;
  color: number;
  linetype: string;
  on: boolean;
  frozen: boolean;
  locked: boolean;
  count: number;
}

export interface BlockInfo {
  name: string;
  count: number;
}

export interface LayoutInfo {
  name: string;
  paper: string;
  plotStyle: string;
}

export interface InfoResult {
  layers: LayerInfo[];
  blocks: BlockInfo[];
  layouts: LayoutInfo[];
  textStyles: string[];
  dimStyles: string[];
  extents: Box;
}

export interface QueryFilter {
  types?: EntityType[];
  layers?: string[];
  block?: string;
  within?: Box;
  text?: string;
  handles?: string[];
  selection?: boolean;
}

export interface QueryRequest extends QueryFilter {
  offset?: number;
  limit?: number;
}

export interface QueryResult {
  entities: Entity[];
  total: number;
  offset: number;
}

export type AggregateGroupBy = "layer" | "type" | "block";

export interface AggregateRequest extends QueryFilter {
  groupBy: AggregateGroupBy;
}

export interface AggregateGroup {
  key: string;
  count: number;
  length: number;
  area: number;
}

export interface AggregateResult {
  groups: AggregateGroup[];
}

export interface ShowRequest {
  handles: string[];
  zoom?: boolean;
  highlight?: boolean;
}

export type ShowResult = Record<string, never>;

export interface SnapshotRequest {
  window?: Box;
  width?: number;
}

export interface SnapshotResult {
  mime: "image/png";
  data: string;
  window: Box;
}

export interface StatusEvent extends StatusResult {
  type: "status";
}

export interface SelectionEvent {
  type: "selection";
  handles: string[];
  count: number;
}

export type ProtocolEvent = StatusEvent | SelectionEvent;
