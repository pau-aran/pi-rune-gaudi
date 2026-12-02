---
name: gaudi
description: Work safely with live AutoCAD architectural drawings through the gaudi_* tools. Use when inspecting, querying, measuring, editing, plotting, or saving CAD plans (DWG/DXF) in AutoCAD, especially Spanish architectural drawings.
---

# Gaudi — Live AutoCAD Workflow

Use the `gaudi_*` tools to read, verify, edit, plot, and save the drawing open in AutoCAD.

## Units & Coordinates

- Always call `gaudi_status` first to check `units` (`mm`, `cm`, `m`, `in`, `ft`) and active `layout`. Never assume units.
- All coordinates are 2D world coordinates `[x, y]` in drawing units; angles are in degrees counterclockwise from `+X`.
- Convert user measurements carefully before editing (e.g. `1,20 m` → `1200` when `units` is `mm`).

## Spanish Architectural Conventions

- **Terminology**:
  - `tabique`: interior partition wall (typically 70–100 mm; `tabicón` 100–120 mm)
  - `muro` / `muro de carga` / `cerramiento`: structural or exterior wall (typically 250–350 mm)
  - `forjado`: structural floor slab
  - `pilar`: column; `viga` / `jácena`: beam
  - `carpintería`: doors and windows (`puerta`, `ventana`, `hoja`, `marco`, `hueco`)
  - `cota`: dimension (`cota lineal`, `cota alineada`)
  - `cajetín` / `carátula`: title block (usually an `insert` with attributes)
  - `planta` / `alzado` / `sección`: floor plan / elevation / section
  - `superficie útil` (usable interior area) vs `superficie construida` (gross built area including walls)
- **Layers**: Every office has its own naming scheme (e.g. `MUROS`, `TABIQUES`, `CARPINTERIA`, `COTAS`, `TEXTOS`, `MOBILIARIO`, `ZONAS`, `CAJETIN`, or prefixed like `A-WALL`). Always run `gaudi_info` first and reuse the drawing's existing layers, text styles, and dim styles rather than inventing new ones.

## Safe Edit Workflow

1. **Discover**: `gaudi_status` → `gaudi_info` to inspect units, layers, blocks, layouts, and extents.
2. **Inspect**: Use `gaudi_query` / `gaudi_aggregate` to find exact entity handles and measurements. Use `gaudi_show` when pointing out elements to the architect in AutoCAD.
3. **Look before editing**: Take a `gaudi_snapshot` of the target window (or full extents) so you can verify geometry visually; the same image is shown in the Gaudi panel.
4. **Edit atomically**: Group related changes into a single `gaudi_edit` call with a short Spanish label (e.g. `"Mover tabique baño"`, `"Actualizar cotas salón"`). One batch equals one AutoCAD undo group and captures before/after images of the touched region for the panel.
   - Do not modify entities on locked layers unless asked to unlock them.
   - Entities with `type: "other"` (splines, regions, 3D solids, etc.) only support `move`, `delete`, and `show`.
5. **Look after editing**: Take another `gaudi_snapshot` of the modified area when you need to inspect wider context, alignment, overlaps, text readability, or dimension attachment.
6. **Undo cleanly**: If something looks wrong, call `gaudi_undo` (`batch` or `turn`). Note that undo refuses if the architect edited AutoCAD manually in between.

## Plotting, Saving & Escape Hatch

- **Plotting (`gaudi_plot`)**: Check layout names and configured `plotStyle` via `gaudi_info`. Plot layouts (e.g. `A1-Planta`, `A3-Planta`) with the studio's CTB (e.g. `monocromo.ctb`) using AutoCAD's `DWG To PDF.pc3`.
- **Saving (`gaudi_save`)**: Prefer saving a copy (`copyTo` as `.dwg` or `.dxf`) rather than overwriting the open file. Only omit `copyTo` when the architect explicitly asks to save over the active drawing (which always prompts for confirmation).
- **Raw commands (`gaudi_command`)**: Last-resort escape hatch when structured `gaudi_*` tools cannot express the operation. Always asks for confirmation; never rely on it for normal edits.
