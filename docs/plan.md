# Gaudi: implementation plan (draft 1, 2026-12-02)

Status: draft for discussion. Open questions are at the end.

Draft 1 replaces draft 0. AutoCAD is the canvas: Gaudi no longer renders drawings, converts DWG or writes its own PDFs. The work goes into the link between the agent and a running AutoCAD.

## 1. Goal

The architect works in AutoCAD as always. Beside it, in Pi Rune, he asks the agent for changes; the agent reads and changes the open drawing live, and he sees each change happen in AutoCAD. AutoCAD saves the DWG and plots the PDF.

First user: one architect in Spain, AutoCAD on Windows, DWG and PDF.

## 2. What the user sees

```
┌ AutoCAD ─────────────────────────────┐ ┌ Pi Rune ──────────────────────────┐
│ ribbon                               │ │ session (chat)      │ Gaudi panel │
│                                      │ │                     │ ● conectado │
│   his drawing; the agent's changes   │ │ "Mueve el tabique   │ plano.dwg   │
│   appear here, highlighted           │ │  20 cm..."          │ Cambios (3) │
│                                      │ │ ▸ gaudi_edit        │ Mostrar ▸   │
│ Command: _GAUDI ...                  │ │ ¿Aplicar? [Sí][No]  │ Deshacer    │
└──────────────────────────────────────┘ └─────────────────────┴─────────────┘
```

Mock: `mock/index.html` (scenes: connect, ask, edit live, review, export; two-screen and one-screen layouts).

**View: AutoCAD live + AutoCAD images in the panel.**

- AutoCAD is the live, editable view. The add-in edits the open document in process, so a change shows at once, with no reload.
- The panel shows images that AutoCAD itself draws of a region: before/after per batch, a crop per review finding, the agent's own checks. Clicking an image zooms AutoCAD there.
- The same images go to the model (`gaudi_snapshot`), so the agent checks its work with what the architect sees.
- One screen: Pi Rune alone still shows what changed through the images; "Abrir en AutoCAD" brings AutoCAD forward.
- Rejected: our own renderer (fidelity, and the work draft 0 dropped), and AutoCAD's window embedded in Pi Rune (fragile window reparenting). A Gaudi palette inside AutoCAD stays an idea for later.

## 3. Architecture

```
pi-rune-gaudi/
  addin/       AutoCAD .NET add-in (C#): runs inside AutoCAD, loopback server, executes operations
  extension/   Pi package (TypeScript): agent tools + skill, client of the add-in
  plugin/      Rune Luau plugin: Gaudi panel (connection, changes, findings, export)
  docs/  mock/
```

```
Pi extension (TS) ──HTTP loopback──▶ Gaudi add-in (C#, inside AutoCAD) ──▶ AutoCAD .NET API
Rune plugin (Luau) ──HTTP + WS ────▶   (events: document, selection, changes)
```

- **Add-in, not COM from outside.** Out-of-process COM (what most community AutoCAD MCPs use) is slow per call and stalls while AutoCAD is busy. An in-process .NET add-in has the full API, transactions and undo groups, and can push events. AutoCAD's API is not thread-safe: the server thread hands each request to AutoCAD with `DocumentCollection.ExecuteInCommandContextAsync`.
- **One batch, one undo step.** Each `gaudi_edit` call is one undo group in AutoCAD, so Ctrl+Z in AutoCAD and "Deshacer turno" in the panel agree.
- **The add-in reports, the panel shows.** The add-in keeps the log of the agent's changes per turn (handles, before/after) and pushes events; the panel draws them. The Pi extension sends `pi.message` events for turn boundaries.
- **Loading:** an `ApplicationPlugins` bundle in `%APPDATA%\Autodesk\ApplicationPlugins\Gaudi.bundle` (no admin) loads the add-in on AutoCAD start. AutoCAD 2025+ needs .NET 8 (`net8.0-windows`, `RuntimeRequirements` in `PackageContents.xml`); 2024 and older need .NET Framework 4.8.
- **Discovery:** the add-in writes `%LOCALAPPDATA%\Gaudi\addin.json` (port, token, AutoCAD version, PID). The extension and the plugin read it. Token on every request; loopback only.
- **No Rust engine.** Nothing left for it to do; the add-in must be C# because that is AutoCAD's API.

## 4. Agent tools (Pi extension)

Shape follows Autodesk's own AutoCAD MCP (discover → query/aggregate → act):

| Tool | Does |
|---|---|
| `gaudi_status` | Connected AutoCAD, open documents, active one, units, current layout. |
| `gaudi_info` | Layers, blocks, layouts, text and dimension styles, extents. |
| `gaudi_query` | Entities by type, layer, block, area, text match, or the user's current selection; paged. |
| `gaudi_aggregate` | Counts, lengths, areas grouped by layer, type or block. |
| `gaudi_edit` | A batch of operations: add (line, polyline, arc, circle, text, mtext, block insert, dimension, hatch), move, copy, rotate, scale, mirror, offset, stretch, delete, set properties, layer operations. One undo group. Asks the user first (Pi form) unless the session allows it. |
| `gaudi_show` | Zoom to and highlight entities in AutoCAD. |
| `gaudi_snapshot` | An image of a region of the drawing, drawn by AutoCAD; the model sees it and the panel shows it. |
| `gaudi_undo` | Undo the agent's last batch or its whole turn. |
| `gaudi_plot` | Plot a layout to PDF with AutoCAD's own plotter (CTB, paper size, `DWG To PDF.pc3`). |
| `gaudi_save` | Save, or save a copy as DWG/DXF. |
| `gaudi_command` | Run an AutoCAD command or AutoLISP expression. Escape hatch; always asks. |

The skill (`skills/gaudi/SKILL.md`) teaches drawing conventions: units, the office's layer names, wall thicknesses, Spanish terms (tabique, forjado, cota, cajetín), and to look before and after an edit.

## 5. Rune panel (Luau plugin)

- Connection state machine: `desconectado → conectando → conectado → (AutoCAD ocupado) → error`.
- Active drawing, units, layout.
- Changes this turn: entity, layer, handle, before/after images per batch; "Mostrar en AutoCAD"; "Deshacer turno" (every batch of the turn, newest first).
- Review findings (phase 4) with severity, a crop image and "Mostrar en AutoCAD".
- Images through `ui.image` from the add-in's loopback server (`Images:Load` accepts loopback `http://` but sends no headers, so image URLs carry a short-lived signed token in the query).
- Export: layout, CTB, paper size, "Exportar PDF", "Guardar copia".

## 6. Phases

Each phase ends with something to show the architect.

0. **Spike**: add-in loads in AutoCAD, starts the loopback server; `gaudi_status` and `gaudi_info` work from Pi on the same Windows machine, and from WSL. The add-in captures a region of the drawing as a PNG (candidates: `GraphicsSystem.View.GetSnapshot` on an off-screen view, or plotting a window to PNG), and the Rune panel shows it. Confirms threading, the .NET target, networking and the image path.
1. **Read and show**: `query`, `aggregate`, `show`, `snapshot`. Ask about the drawing in Spanish; AutoCAD zooms to what the agent means.
2. **Live edits**: `edit` with undo groups, confirmation, change log, panel with "Deshacer turno".
3. **Plot and save**: `plot` (PDF with his CTB), `save`.
4. **Review**: checks for layers, text off layer, unassociated dimensions, title block fields; findings in the panel.
5. **Install**: one `install.ps1` for the bundle, `pi install` and the Rune plugin; release builds of the add-in.
6. **Later**: PDF set checks, CTE checks (DB-SI, DB-SUA), area tables to Excel.

## 7. Risks

- **AutoCAD LT has no .NET API** (AutoLISP only, since LT 2024). If he uses LT, the add-in has to be AutoLISP over a file or command channel: much weaker. Question 1.
- **Development machine:** the main dev machine is Linux without AutoCAD. Testing needs a Windows machine with AutoCAD (licence). Option: a small fake add-in server on Linux, backed by a DXF file, to work on the extension and panel without Windows.
- **WSL to Windows networking:** WSL2's default NAT mode does not reach Windows `localhost`. Use mirrored networking (`networkingMode=mirrored` in `.wslconfig`), or run Pi Rune on Windows, which is the target anyway.
- **Busy AutoCAD:** a command in progress or a modal dialog blocks the add-in; requests must time out and the panel shows "AutoCAD ocupado".
- **Image capture:** if AutoCAD cannot draw a region off screen quickly, images fall back to plotting a window to PNG (slower) or capturing the visible view.
- **Destructive edits:** the confirmation, undo groups and never saving over the file without asking.

## 8. Open questions

1. AutoCAD or AutoCAD LT, and which version?
2. Can we use a Windows machine with AutoCAD for development (his, or a licence of ours)?
3. Five changes he would ask for live.
4. Does he plot from layouts with a CTB? Which one?
5. A few real drawings and his title block, for the review checks and the skill.
