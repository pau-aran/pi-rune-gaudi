# Gaudi: research notes (2026-12-02)

Goal: a Pi Rune extension that brings the most value to architects working with AI. It does not need to be an AutoCAD plugin.

## 1. What Pi Rune gives us

Pi Rune = Rune desktop app → `bridge/` (Bun, OpenCode API) → unmodified `pi --mode rpc`.

An extension here is a **pair**:

| Half | Where | What it can do |
|---|---|---|
| Pi package (TypeScript) | own repo, `pi install git:…` | `registerTool`, `registerCommand`, skills, prompts, MCP servers (`pi.registerMcpServer`, `.pi/mcp.json`), `ctx.ui.select/confirm/input/editor`, `notify`, `setWidget`, `sendMessage({customType, details})`, `pi.exec` |
| Rune Luau plugin | `plugins/<id>/` (hot reload) | `AddFileViewer` (per file extension, as `plugins/microsoft-office`), `AddPanel`, dialogs, `ui.surface` (GPU RGBA surface + pointer input, contract 1.14), `ui.embed` (isolated web surface), `ui.image`, `ui.genUi`, `Server:OnEvent("pi.")` |

The seam between them is `bridge/docs/extensions.md`: `pi.widget`, `pi.title`, `pi.message` (custom type + `details`). Any Pi extension also works in the `pi` terminal without Rune.

Constraints:
- `ui.embed` needs the browser engine, which is not published for local builds yet (HANDOFF "Open").
- New engine-specific `contract.json` nodes are not allowed; a heavy viewer would be Lane B (`features/<id>`) and costs merge pain with upstream.
- AutoCAD, Revit and Archicad run on Windows (Archicad and Rhino also on macOS). Pi Rune runs on Linux, WSL and Windows; WSL can start Windows `.exe` files.

## 2. What architects use AI for (surveys)

Source: archipractica.ai synthesis of 7 surveys (RIBA 2026, AIA, NBS, Chaos, Bluebeam, Deltek, AJ).

- 74% of UK practices use AI on some projects; only 15% have it embedded; 28% of US AEC firms run AI in production.
- Uses (RIBA 2026, AI-using practices): early-design visualisation 56%, **compliance checking 40%**, practice management 32%, **specification / technical design 24%**, product selection 18%, BIM ≤10%.
- NBS: technical information search 71%, text drafting/review 64%.
- Reddit, repeated: "building code compliance… necessary but boring", "cross-validate drawings for QA/QC (so many RFIs)", last-minute changes rippling across sheets.

Reading: the value is not "AI draws the plan". It is **checking, consistency, documentation and code**, on the files architects already have (PDF sets, DWG, IFC/Revit models).

## 3. Landscape

### Live connectors (drive a running app)

| App | Option | Notes |
|---|---|---|
| AutoCAD | Autodesk's AutoCAD/Civil 3D MCP | Inside Autodesk Assistant only; read-only in AutoCAD. Not usable by us. |
| AutoCAD | Community MCPs over COM: `ajaquin8/autocad-mcp`, `U-C4N/Autocad-MCP` (MIT, 240+ tools, COM or headless ezdxf), aecomcps (free), autom8labs (paid, 218 tools) | Crowded. Windows only, full AutoCAD (LT has no API). |
| AutoCAD headless | `accoreconsole.exe` + `.scr`/LISP/.NET | Batch on DWG without GUI; needs a licence. |
| AutoCAD cloud | APS Design Automation | 300 min/month free, then Flex tokens. Needs upload to Autodesk. |
| Revit | Autodesk **Revit Public MCP** (tech preview, Claude/Cursor clients allowed), pyRevit | Official and open to third-party clients. |
| Rhino/Grasshopper | McNeel **RhinoMCP** (official, with permission tiers), `jingcheng-chen/rhinomcp` | Strong for design-phase geometry. |
| Archicad | Tapir MCP (MIT, 191+ tools), `alesdev88/archicad-mcp` (YAML office-standard rules) | |
| Speckle | several MCPs | Cross-app model data hub. |

### Files (no CAD licence needed)

| Format | Library | Notes |
|---|---|---|
| DXF | `ezdxf` (Python, MIT) | Read/write everything; plans, blocks, layers, layouts. |
| DWG | LibreDWG 0.15 (GPLv3, `dwg2dxf`), ODA File Converter (free, Linux AppImage, no redistribution), `@mlightcad/libredwg-web` (WASM, GPLv3) | DWG → DXF → ezdxf. Fidelity must be checked; write-back to DWG is the weak point. |
| IFC | IfcOpenShell (LGPL) **ships `ifcmcp`** (query/edit, model held in memory); Bonsai (Blender) | Open BIM; Revit/Archicad export IFC. |
| PDF sets | PyMuPDF / pdfplumber (vector text layer) + vision model | What every firm exchanges. Existing tools: Archiboost, ArchiChecker, Specset Drawing Review, UpCodes Plan Review (all SaaS). `Abe-Borg/drawing-analyzer` shows the method: per-sheet image tiles + vector text → digest. |
| Viewer | `@mlightcad/cad-viewer` (MIT, DWG/DXF in browser), That Open Engine / web-ifc (IFC) | Would need `ui.embed`; or render to PNG/SVG server-side and show with `ui.image`/`ui.surface`. |

### Code compliance

UpCodes (11M code sections, Plan Review, Copilot), Archistar eCheck (submission API, AU/CA/US). Generic LLMs cite superseded sections and the wrong jurisdiction; a useful tool must cite the code edition and section, and leave the decision to the architect.

## 4. Where Gaudi can win

What is crowded: "chat drives AutoCAD" MCPs. What is SaaS and closed: PDF set QA, code review. What nobody owns: **a local, open, agent-native workbench over the architect's own project folder** that works across formats and keeps the human in the loop with visual evidence.

Candidate pillars (to rank in the interview):

1. **Drawing set QA** (PDF + DWG): sheet index vs title blocks, broken callouts/section marks, door/window tags vs schedules, revision clouds vs revision table, text/notes contradictions, spec vs drawing. Output = issue list linked to sheet + location, shown as a marked-up image.
2. **Code and regulation assistant**: jurisdiction + edition per project, occupancy/egress/area calcs from the plan, cited answers, checklist per project stage.
3. **CAD hygiene and standards** (DXF/DWG, headless): layer standard (e.g. AIA/NCS or the firm's), purge, xref audit, text styles, block naming, title block fill, batch plot/export.
4. **Quantities and schedules**: room areas from closed polylines/IFC spaces, door/window schedules, area tables (GIA/NIA, zoning FAR), to Excel.
5. **Live app connectors**: wrap the best existing MCP per app (AutoCAD COM, Revit Public MCP, RhinoMCP, Tapir) behind one skill set, rather than writing our own.
6. **Specs and documents**: outline specs from the model, meeting minutes, RFIs, transmittals.
7. **Early design**: zoning envelope, massing options, program to adjacency diagram, images. (Crowded with image tools.)

Architecture sketch:

```
Rune plugin "gaudi" (Luau)          Pi package "gaudi" (TS)              Python worker (uv)
 - DWG/DXF/IFC file viewers   ◀──   - tools: open_set, find_issues,  ──▶  ezdxf, IfcOpenShell,
   (render PNG/SVG, ui.surface)      dxf_query/edit, ifc_query, ...        PyMuPDF, LibreDWG/ODA
 - Issues panel (pi.message)        - skills: QA, code, standards        - render sheet → PNG
 - project/code settings            - MCP passthrough to live apps         with marks
```
