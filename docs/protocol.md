# Gaudi add-in protocol (v1)

The contract between the Gaudi add-in (server, inside AutoCAD) and its clients: the Pi extension and the Rune plugin. Change this file first, then the code on both sides.

## Transport

- HTTP/1.1 on `127.0.0.1`, JSON bodies in UTF-8. The add-in picks a free port.
- Every request carries `Authorization: Bearer <token>`.
- Events go over a WebSocket: `GET /v1/events?token=<token>`.

## Discovery

The add-in writes `%LOCALAPPDATA%\Gaudi\addin.json` on start and deletes it on exit:

```json
{ "protocol": 1, "port": 51234, "token": "…", "pid": 4242, "autocad": "2026" }
```

Clients use `GAUDI_ADDIN_URL` and `GAUDI_ADDIN_TOKEN` instead when both are set (fake server, WSL).

## Requests

Every operation is `POST /v1/<name>` with a JSON object body (`{}` when it takes no parameters). All operations act on the active document.

Response, success: HTTP 200, `{ "ok": true, "result": { … } }`.

Response, failure: `{ "ok": false, "error": { "code": "…", "message": "…" } }`.

| Code | HTTP | Meaning |
|---|---|---|
| `unauthorized` | 401 | Missing or wrong token. |
| `invalid` | 400 | Bad body or parameters. `message` names the field. |
| `not_found` | 404 | Unknown operation, handle, layer or layout. |
| `no_document` | 409 | No drawing is open. |
| `busy` | 409 | AutoCAD is in a command or a modal dialog; the request did not run within 10 s. |
| `internal` | 500 | Anything else. |

## Conventions

- Points are `[x, y]` in drawing units, world coordinates. Z is 0.
- Angles are degrees, counter-clockwise from +X.
- A handle is AutoCAD's entity handle as a hex string (`"2F3"`). Handles are stable in a drawing.
- A box is `[minX, minY, maxX, maxY]`.

## Image

AutoCAD draws every image; the add-in keeps the newest 100 in memory.

```json
{ "id": "img-12", "url": "http://127.0.0.1:51234/v1/images/img-12?exp=1764710000&sig=…", "window": [0, 0, 5000, 4000], "width": 1024, "height": 819 }
```

`GET /v1/images/<id>?exp=…&sig=…` returns the PNG. It takes no `Authorization` header, because Rune's image loader sends none: `sig` is HMAC-SHA256 of `<id>:<exp>` with the token, in hex, and `exp` is a Unix time one hour after the URL was made. A bad or expired signature is `unauthorized`; an evicted image is `not_found`.

## Entity

```json
{ "handle": "2F3", "type": "line", "layer": "TABIQUES", "color": 256, "linetype": "ByLayer", "bbox": [0, 0, 10, 0], "…": "fields by type" }
```

| `type` | Fields |
|---|---|
| `line` | `start`, `end`, `length` |
| `polyline` | `points`, `bulges` (omitted when all 0), `closed`, `length`, `area` (closed only) |
| `circle` | `center`, `radius` |
| `arc` | `center`, `radius`, `startAngle`, `endAngle` |
| `text`, `mtext` | `position`, `text`, `height`, `rotation`, `style` |
| `insert` | `name`, `position`, `rotation`, `scale`, `attributes` (`{tag: value}`) |
| `dimension` | `kind` (`linear`, `aligned`, `angular`, `radial`, `diameter`), `points`, `measurement`, `text`, `style`, `associative` |
| `hatch` | `pattern`, `area` |
| `other` | `className` only. Can be moved, deleted and shown; nothing else. |

## Operations

### `status`

Result: `{ "autocad": "2026", "documents": [{ "name", "path", "active", "modified" }], "units": "mm", "layout": "Model", "busy": false }`. Works without a document (`documents: []`).

### `info`

Result: `{ "layers": [{ "name", "color", "linetype", "on", "frozen", "locked", "count" }], "blocks": [{ "name", "count" }], "layouts": [{ "name", "paper", "plotStyle" }], "textStyles": [name], "dimStyles": [name], "extents": box }`.

### `query`

Body, all fields optional and combined with AND:

```json
{ "types": ["line"], "layers": ["TABIQUES"], "block": "PUERTA_80", "within": [0, 0, 5000, 4000], "text": "cocina", "handles": ["2F3"], "selection": false, "offset": 0, "limit": 100 }
```

`within` matches entities whose box intersects it. `text` is a case-insensitive substring of text, mtext, dimension text and attribute values. `selection: true` limits to the user's current selection in AutoCAD. `limit` is at most 500.

Result: `{ "entities": [Entity], "total": 812, "offset": 0 }`.

### `aggregate`

Body: the `query` filters plus `"groupBy": "layer" | "type" | "block"`.

Result: `{ "groups": [{ "key": "TABIQUES", "count": 40, "length": 123400.0, "area": 0 }] }`.

### `edit`

Body: `{ "turn": "<id from the client>", "label": "Mover tabique", "ops": [Op] }`.

The batch is atomic and is one undo group: if one op fails, nothing changes and the error names the op index.

| `op` | Fields |
|---|---|
| `add` | `entity`: an Entity without `handle` and computed fields. Types: `line`, `polyline`, `circle`, `arc`, `text`, `mtext`, `insert`, `dimension` (`linear`, `aligned`), `hatch` (`boundary`: handles of closed entities). |
| `move`, `copy` | `handles`, `delta` |
| `rotate` | `handles`, `base`, `angle` |
| `scale` | `handles`, `base`, `factor` |
| `mirror` | `handles`, `line` (`[p1, p2]`), `keep` (keep the source, default false) |
| `offset` | `handle`, `distance`, `side` (a point on the wanted side) |
| `stretch` | `window` (box), `delta`: like STRETCH with a crossing window |
| `delete` | `handles` |
| `set` | `handles`, `props`: any of `layer`, `color`, `linetype`, `text`, `height`, `attributes` |
| `layer` | `action` (`create`, `rename`, `delete`, `set`), `name`, `props`: `newName`, `color`, `linetype`, `on`, `frozen`, `locked` |

Result: `{ "batch": 7, "changes": [Change], "before": Image, "after": Image }`. The two images show the same window: the box of everything the batch touched, before and after, with a 10% margin. Either is `null` when the capture fails; the edit still succeeds. A Change is `{ "kind": "added" | "modified" | "deleted", "handle", "type", "layer", "before": Entity?, "after": Entity? }`.

### `show`

Body: `{ "handles": ["2F3"], "zoom": true, "highlight": true }`. Empty `handles` clears the highlight. Result: `{}`.

### `snapshot`

Body: `{ "window": box?, "width": 1024, "turn": "<id>"? }`. No `window` means the extents. Result: `{ "image": Image, "data": "<base64 PNG>" }`.

### `undo`

Body: `{ "scope": "batch" | "turn", "turn": "<id>" }`. `batch` undoes the agent's last batch; `turn` undoes every batch of that turn. Fails with `invalid` when the user has changed the drawing since, because the undo stack no longer matches.

Result: `{ "undone": [7, 6] }`.

### `plot`

Body: `{ "layout": "A1-Planta", "plotStyle": "monocromo.ctb", "paper": "ISO_A1_(841.00_x_594.00_MM)"?, "path": "C:\\…\\planta.pdf" }`. Plots with `DWG To PDF.pc3`. Result: `{ "path", "pages": 1 }`.

### `save`

Body: `{}` to save, or `{ "copyTo": "C:\\…\\copia.dwg", "format": "dwg" | "dxf" }`. Result: `{ "path" }`.

### `command`

Body: `{ "command": "_ZOOM _E " }` or `{ "lisp": "(+ 1 2)" }`. Result: `{ "output": "…" }` (command line text; for `lisp`, the printed value).

## Events

Each WebSocket message is one JSON object with `type`:

| `type` | Fields | When |
|---|---|---|
| `status` | the `status` result | On connect, and when the document, layout or busy state changes. |
| `selection` | `handles`, `count` | The user's selection changed (debounced 200 ms; `handles` capped at 100). |
| `changes` | `turn`, `batch`, `label`, `changes`, `before`, `after` | After each `edit`. |
| `snapshot` | `turn`, `image` | After each `snapshot`. |
| `undone` | `turn`, `batches` | After each `undo`. |
