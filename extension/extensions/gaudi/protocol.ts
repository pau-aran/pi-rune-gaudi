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

export interface ProtocolImage {
  id: string;
  url: string;
  window: Box;
  width: number;
  height: number;
}

export interface SnapshotRequest {
  window?: Box;
  width?: number;
  turn?: string;
}

export interface SnapshotResult {
  image: ProtocolImage;
  data: string;
}

export interface AddLineInput {
  type: "line";
  layer: string;
  color?: number;
  linetype?: string;
  start: Point;
  end: Point;
}

export interface AddPolylineInput {
  type: "polyline";
  layer: string;
  color?: number;
  linetype?: string;
  points: Point[];
  bulges?: number[];
  closed?: boolean;
}

export interface AddCircleInput {
  type: "circle";
  layer: string;
  color?: number;
  linetype?: string;
  center: Point;
  radius: number;
}

export interface AddArcInput {
  type: "arc";
  layer: string;
  color?: number;
  linetype?: string;
  center: Point;
  radius: number;
  startAngle: number;
  endAngle: number;
}

export interface AddTextInput {
  type: "text" | "mtext";
  layer: string;
  color?: number;
  linetype?: string;
  position: Point;
  text: string;
  height: number;
  rotation?: number;
  style?: string;
}

export interface AddInsertInput {
  type: "insert";
  layer: string;
  color?: number;
  linetype?: string;
  name: string;
  position: Point;
  rotation?: number;
  scale?: number | [number, number];
  attributes?: Record<string, string>;
}

export interface AddDimensionInput {
  type: "dimension";
  layer: string;
  color?: number;
  linetype?: string;
  kind: "linear" | "aligned";
  points: Point[];
  text?: string;
  style?: string;
}

export interface AddHatchInput {
  type: "hatch";
  layer: string;
  color?: number;
  linetype?: string;
  pattern: string;
  boundary: string[];
}

export type AddEntityInput =
  | AddLineInput
  | AddPolylineInput
  | AddCircleInput
  | AddArcInput
  | AddTextInput
  | AddInsertInput
  | AddDimensionInput
  | AddHatchInput;

export interface SetEntityProps {
  layer?: string;
  color?: number;
  linetype?: string;
  text?: string;
  height?: number;
  attributes?: Record<string, string>;
}

export interface LayerOpProps {
  newName?: string;
  color?: number;
  linetype?: string;
  on?: boolean;
  frozen?: boolean;
  locked?: boolean;
}

export type EditOp =
  | { op: "add"; entity: AddEntityInput }
  | { op: "move"; handles: string[]; delta: Point }
  | { op: "copy"; handles: string[]; delta: Point }
  | { op: "rotate"; handles: string[]; base: Point; angle: number }
  | { op: "scale"; handles: string[]; base: Point; factor: number }
  | { op: "mirror"; handles: string[]; line: [Point, Point]; keep?: boolean }
  | { op: "offset"; handle: string; distance: number; side: Point }
  | { op: "stretch"; window: Box; delta: Point }
  | { op: "delete"; handles: string[] }
  | { op: "set"; handles: string[]; props: SetEntityProps }
  | { op: "layer"; action: "create" | "rename" | "delete" | "set"; name: string; props?: LayerOpProps };

export interface Change {
  kind: "added" | "modified" | "deleted";
  handle: string;
  type: EntityType;
  layer: string;
  before?: Entity;
  after?: Entity;
}

export interface EditRequest {
  turn: string;
  label: string;
  ops: EditOp[];
}

export interface EditResult {
  batch: number;
  changes: Change[];
  before: ProtocolImage | null;
  after: ProtocolImage | null;
}

export interface UndoRequest {
  scope: "batch" | "turn";
  turn: string;
}

export interface UndoResult {
  undone: number[];
}

export type CommandRequest = { command: string; lisp?: undefined } | { lisp: string; command?: undefined };

export interface CommandResult {
  output: string;
}

export interface PlotRequest {
  layout: string;
  plotStyle: string;
  paper?: string;
  path: string;
}

export interface PlotResult {
  path: string;
  pages: number;
}

export type SaveRequest = Record<string, never> | { copyTo: string; format: "dwg" | "dxf" };

export interface SaveResult {
  path: string;
}

export interface StatusEvent extends StatusResult {
  type: "status";
}

export interface SelectionEvent {
  type: "selection";
  handles: string[];
  count: number;
}

export interface ChangesEvent {
  type: "changes";
  turn: string;
  batch: number;
  label: string;
  changes: Change[];
  before: ProtocolImage | null;
  after: ProtocolImage | null;
}

export interface SnapshotEvent {
  type: "snapshot";
  turn: string | null;
  image: ProtocolImage;
}

export interface UndoneEvent {
  type: "undone";
  turn: string;
  batches: number[];
}

export type ProtocolEvent = StatusEvent | SelectionEvent | ChangesEvent | SnapshotEvent | UndoneEvent;
