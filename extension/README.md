# Gaudi Pi Extension

Pi package exposing the 11 `gaudi_*` AutoCAD tools as a client of [`docs/protocol.md`](../docs/protocol.md) v1, plus a TypeScript fake add-in server for developing and testing the extension and the Rune panel on Linux without AutoCAD.

## Tools

- `gaudi_status` — connected AutoCAD, open documents, active drawing, units, layout, busy state
- `gaudi_info` — layers, blocks, layouts, text/dimension styles, extents
- `gaudi_query` — paged entity query by type, layer, block, window, text, handles, or selection
- `gaudi_aggregate` — counts, lengths, and areas grouped by layer, type, or block
- `gaudi_show` — zoom to and highlight entities in AutoCAD
- `gaudi_snapshot` — capture an AutoCAD-drawn PNG of the extents or a window (sent to the model and broadcast to the panel)
- `gaudi_edit` — atomic batch of drawing edits in one undo group with before/after images (asks confirmation unless allowed for the session)
- `gaudi_undo` — undo the agent's last batch or whole turn
- `gaudi_command` — run a raw AutoCAD command or AutoLISP expression (always asks)
- `gaudi_plot` — plot a layout to PDF with AutoCAD's `DWG To PDF.pc3` plotter and a CTB style
- `gaudi_save` — save the active drawing (asks before overwriting) or save a DWG/DXF copy

## Skill

`skills/gaudi/SKILL.md` provides Spanish architectural drafting conventions, unit/coordinate rules, and the safe discover → inspect → edit → verify workflow.

## Discovery & Configuration

The extension connects to the Gaudi add-in using:

1. `GAUDI_ADDIN_URL` and `GAUDI_ADDIN_TOKEN` when both environment variables are set (fake server or WSL).
2. `%LOCALAPPDATA%\Gaudi\addin.json` on Windows otherwise (requires `"protocol": 1`).

## Rune Panel Integration (`pi.message` Turn Events)

The extension emits hidden Pi custom messages (forwarded by the Pi Rune bridge as `pi.message` SSE frames) to mark agent turn boundaries so the Rune panel can group batches, snapshots, and "Deshacer turno":

- `customType`: `"gaudi.turn"`
- `display`: `false`, `content`: `[]`
- On `agent_start`: `details: { phase: "start", turn: "<uuid>" }`
- On `agent_settled`: `details: { phase: "end", turn: "<uuid>" }`

These messages are filtered out in `pi.on("context", ...)` so they never enter LLM prompts. The same `turn` UUID is passed on `POST /v1/edit`, `POST /v1/snapshot`, and `POST /v1/undo`, and echoed in the add-in's `changes`, `snapshot`, and `undone` WebSocket events.

## Fake Add-in Server

Start the in-memory Spanish dwelling floor plan server (`vivienda-tipo.dwg`, 9000×6800 mm, 52.08 m² útil):

```bash
cd extension
bun run fake-addin
```

Environment variables:

- `GAUDI_FAKE_PORT` — TCP port on `127.0.0.1` (default `51234`)
- `GAUDI_ADDIN_TOKEN` — shared Bearer / WebSocket / image HMAC token (default `gaudi-dev-token`)

Then export the printed `GAUDI_ADDIN_URL` and `GAUDI_ADDIN_TOKEN` before running Pi or the Rune panel.

### Fake Add-in Endpoints & Events

Implements [`docs/protocol.md`](../docs/protocol.md) v1:

- `POST /v1/<op>` (`Authorization: Bearer <token>`): `status`, `info`, `query`, `aggregate`, `show`, `snapshot`, `edit`, `undo`, `command`, `plot`, `save`.
- `GET /v1/images/<id>?exp=<unix>&sig=<hex>`: returns `image/png` with no `Authorization` header (for Rune's `ui.image` / `Images:Load`). `sig` is `HMAC-SHA256("<id>:<exp>", token)` in hex, valid for 1 hour; the server keeps the newest 100 images in memory (`401 unauthorized` on bad/expired signature, `404 not_found` on evicted/missing ID).
- `GET /v1/events?token=<token>` (WebSocket): streams JSON events:
  - `status` — sent on connect and when busy state or open document changes
  - `selection` — `{ type: "selection", handles, count }` (`handles` capped at 100)
  - `changes` — `{ type: "changes", turn, batch, label, changes, before, after }` (`before`/`after` are signed `Image` objects for the touched box + 10% margin)
  - `snapshot` — `{ type: "snapshot", turn, image }` (`turn` is string or `null`)
  - `undone` — `{ type: "undone", turn, batches }`

## Development

```bash
cd extension
bun install
bun run typecheck
bun test
```
