# Gaudi Pi Extension

Pi package exposing the `gaudi_*` AutoCAD tools as a client of [`docs/protocol.md`](../docs/protocol.md), plus a TypeScript fake add-in server for development and testing on Linux without AutoCAD.

## Tools

- `gaudi_status` — connected AutoCAD, open documents, active drawing, units, layout, busy state
- `gaudi_info` — layers, blocks, layouts, text/dimension styles, extents
- `gaudi_query` — paged entity query by type, layer, block, window, text, handles, or selection
- `gaudi_aggregate` — counts, lengths, and areas grouped by layer, type, or block
- `gaudi_show` — zoom to and highlight entities in AutoCAD
- `gaudi_snapshot` — capture a PNG snapshot of the drawing extents or a window
- `gaudi_edit` — atomic batch of drawing edits in one undo group (asks confirmation unless allowed for the session)
- `gaudi_undo` — undo the agent's last batch or whole turn
- `gaudi_command` — run a raw AutoCAD command or AutoLISP expression (always asks)
- `gaudi_plot` — plot a layout to PDF with AutoCAD's `DWG To PDF.pc3` plotter and a CTB style
- `gaudi_save` — save the active drawing (asks before overwriting) or save a DWG/DXF copy

## Skill

`skills/gaudi/SKILL.md` provides Spanish architectural drafting conventions, unit/coordinate rules, and the safe discover → inspect → edit → verify workflow.

## Discovery & Configuration

The extension connects to the Gaudi add-in using:

1. `GAUDI_ADDIN_URL` and `GAUDI_ADDIN_TOKEN` when both environment variables are set (fake server or WSL).
2. `%LOCALAPPDATA%\Gaudi\addin.json` on Windows otherwise.

## Fake Add-in Server

Start the in-memory Spanish dwelling floor plan server (`vivienda-tipo.dwg`):

```bash
cd extension
bun run fake-addin
```

Then export the printed `GAUDI_ADDIN_URL` and `GAUDI_ADDIN_TOKEN` before running `pi -e ./extension`.

## Development

```bash
cd extension
bun install
bun run typecheck
bun test
```
