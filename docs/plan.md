# Gaudi: implementation plan (draft 0, 2026-12-02)

Status: draft for discussion. Open questions are at the end.

## 1. Goal

An architect opens a drawing in Pi Rune, sees it rendered, and talks to the agent, which changes the drawing live. When done, the drawing is exported to PDF or back to AutoCAD.

First user: one architect in Spain who works in AutoCAD on Windows and exchanges DWG and PDF. Development and testing happen in WSL.

## 2. What the user sees

```
┌ Pi Rune ───────────────────────────────────────────────────────────┐
│ sidebar │  Gaudi pane: plano.dwg                       │ session   │
│         │  [Model] [A1-Planta] [A2-Alzados]  Layers ▾  │ (chat)    │
│         │  ┌─────────────────────────────────────────┐ │           │
│         │  │                                         │ │ "Mueve el │
│         │  │       rendered drawing, pan/zoom,       │ │ tabique   │
│         │  │   agent changes highlighted after turn  │ │ 20 cm"    │
│         │  │                                         │ │           │
│         │  └─────────────────────────────────────────┘ │           │
│         │  v12 · 3 changes this turn · Undo turn · Export ▾        │
└────────────────────────────────────────────────────────────────────┘
```

- Open a `.dwg` or `.dxf` from the file tree (file viewer) or with a command.
- Pan, zoom, model space and layouts, layer on/off.
- Ask the agent in the session; it reads and edits the drawing with tools, and the pane updates after each edit.
- Changes of the last turn are highlighted; "Undo turn" reverts them.
- Export: PDF (a layout or model window, paper size, plot style) and DXF/DWG.

## 3. Architecture

One repository, three parts:

```
pi-rune-gaudi/
  plugin/      Rune Luau plugin "gaudi": pane, file viewer, layers, export dialog
  extension/   Pi package (TypeScript): agent tools + skill, talks to the engine
  engine/      Rust binary "gaudi-engine": documents, edits, rendering, export
  docs/
```

```
Rune plugin (Luau) ──HTTP/WS loopback──▶ gaudi-engine (Rust) ◀──HTTP loopback── Pi extension (TS)
  view, input, dialogs                    one owner of every open drawing        agent tools
                                          op log, undo, versions, render, export
```

- **The engine owns the drawing.** Tools and the pane both send operations to it; nobody writes the file directly. Each operation bumps the document version and the engine pushes `changed { doc, version, bounds }` over WebSocket. This is what makes "live" work, also when the agent and the user act at once.
- **Why not Python:** see section 6. The engine is Rust; the extension is TypeScript; the plugin is Luau.
- **Engine lifecycle:** the plugin's app half starts the engine (`Process:Spawn`, port from `System:FreePort`) and writes `engine.json` (port, token) to Gaudi's state folder. The Pi extension reads that file; when Pi runs without Rune (terminal), the extension starts the engine itself. Explicit state machine on both sides: `stopped → starting → ready → failed`.
- **Rendering:** the engine renders the current viewport to RGBA; the plugin shows it in `ui.surface` (`Images:CreateSurface` / `Images:UpdateRgba`, contract 1.14) and sends pointer and scroll input back. Fallback: PNG through `Images:Load("http://127.0.0.1:<port>/…")`. Spike S2 picks one.
- **Installation:** the plugin goes into `<data>/plugins/gaudi/`, the extension through `pi install git:github.com/pau-aran/pi-rune-gaudi`, the engine binary from GitHub Releases (Windows x64, Linux x64). One script per platform does all three (`install.ps1`, `install.sh`).

## 4. Formats

| Step | How | Notes |
|---|---|---|
| Read DXF | `dxf` crate (ixmilia/dxf-rs, MIT, read + write) | Spike S1 checks it on real drawings. |
| Read DWG | DWG → DXF with ODA File Converter (free, Windows + Linux, the user installs it) or LibreDWG `dwg2dxf` (GPLv3, separate binary) | ODA is the more faithful. Neither can be bundled freely: ODA's licence, LibreDWG's GPL is fine as a separate program. |
| Save for AutoCAD | DXF (AutoCAD opens it and saves as DWG), or DXF → DWG with ODA | AutoCAD's own DWG is the only lossless format; keep the original and write a new file. |
| PDF | Engine draws layouts to PDF vectors (`krilla` or `printpdf`), applies the plot style (`.ctb`: colour → lineweight/pen) | Spanish practices plot by colour with CTB; must match AutoCAD's plot. |

## 5. Agent tools (Pi extension)

Shape follows Autodesk's own MCP (discover → query/aggregate → act) and stays small:

| Tool | Does |
|---|---|
| `gaudi_open` | Open a DWG/DXF in the engine (and the pane). |
| `gaudi_info` | Units, extents, layers, blocks, layouts, text styles. |
| `gaudi_query` | Entities by type, layer, block, bounding box, text match; paged. |
| `gaudi_aggregate` | Counts, lengths, areas grouped by layer/type/block. |
| `gaudi_edit` | A batch of operations: add (line, polyline, arc, circle, text, mtext, insert block, dimension, hatch), move, copy, rotate, scale, mirror, offset, delete, set properties, layer ops. One batch = one undo step. |
| `gaudi_view` | Zoom to and highlight entities in the pane ("show me"). |
| `gaudi_snapshot` | Render a region to an image the model sees, to check its own work. |
| `gaudi_undo` / `gaudi_redo` | Per batch; the pane's "Undo turn" groups a turn's batches. |
| `gaudi_export` | PDF, DXF, DWG. |

A skill (`skills/gaudi/SKILL.md`) teaches the agent drawing conventions: units (mm vs m), layer names, wall thicknesses, Spanish terms (tabique, forjado, cota, cajetín), and to snapshot after edits.

## 6. Why Rust and not Python

Python would only be for `ezdxf`, the best DXF library, which also exports DXF to SVG/PDF. Everything Gaudi needs has a Rust or TypeScript answer:

| Need | Python | Our choice |
|---|---|---|
| Read/write DXF | ezdxf | `dxf` crate (Rust) |
| Render | ezdxf drawing add-on (matplotlib/PyMuPDF backends; slow for live views) | Own renderer in the engine (`vello_cpu` or `tiny-skia`), which is needed anyway for a live pane |
| PDF | ezdxf add-on | `krilla`/`printpdf` |
| DWG | none native (also via ODA/LibreDWG) | same external converters |

Shipping Python on the architect's Windows machine adds an interpreter, a venv and a second failure point. Revisit only if S1 shows the `dxf` crate loses too much; then ezdxf behind the same engine API is the fallback.

## 7. Phases

Each phase ends with something to show the architect.

0. **Repo and spikes** (go/no-go)
   - S1: 3–5 real drawings from the architect. DWG → DXF (ODA and LibreDWG) → `dxf` crate load → save → open in AutoCAD. List what is lost (hatches, dimensions, MTEXT, xrefs, proxies, SHX fonts).
   - S2: Rune plugin shows a 60 fps pan of an engine-rendered RGBA frame in `ui.surface` inside a pane; measure latency.
   - S3: ODA File Converter runs headless in WSL and on Windows.
1. **Viewer**: open DWG/DXF from the file tree; pan, zoom, layouts, layers. No agent.
2. **Read tools**: `info`, `query`, `aggregate`, `view`, `snapshot`. Ask questions about the drawing in Spanish.
3. **Live edits**: `edit`, undo/redo, versioned push, change highlight, "Undo turn".
4. **Export**: PDF with CTB plot styles and paper sizes; DXF; DWG through ODA.
5. **Install**: release binaries, `install.ps1` / `install.sh`, the architect's Windows machine.
6. **Later**: live link to a running AutoCAD over COM (Windows), PDF set checks, CTE checks (DB-SI, DB-SUA), surfaces and areas tables.

## 8. Risks

- Rendering fidelity (SHX fonts, hatch patterns, dimensions, MTEXT formatting, linetypes) is the largest piece of work. Mitigation: the snapshot and the export use the same renderer, so one fix serves both; start with what the architect's real drawings contain.
- DXF round trip may drop objects the crate does not model. Mitigation: S1; never overwrite the original DWG.
- DWG output depends on ODA (user-installed freeware).
- Rune contract: `ui.surface` is recent (1.14); a gap there means a Rust change in Pi Rune, which costs merges with upstream.

## 9. Open questions

1. Can we get 3–5 real drawings, the plot style (`.ctb`) and the title block the architect uses?
2. AutoCAD version (DWG version) on the architect's machine.
3. Five examples of changes he would ask for live.
4. Does he plot PDFs from layouts (paper space) with a CTB?
5. Spanish UI for the pane, or English?
