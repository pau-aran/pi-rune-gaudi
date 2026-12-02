# Gaudi UI mock: notes

`mock/index.html` is one offline file: inline CSS, JS and SVG. Inter and CommitMono (Pi Rune's fonts, from `~/dev/pi-rune/apps/desktop/assets/fonts`) are embedded as Latin subsets in WOFF2 (about 150 KB). Open the file in a browser. The buttons along the top switch scenes; `‹ ›` steps inside a scene. The URL hash `#scene-step` (for example `#3-2`) opens a step directly and does not autoplay.

Checked in headless Chromium (Playwright) at 1920×1128 and 1440×900: every step of every scene renders with no console errors, and a click run (Aplicar, Antes/Después, Deshacer turno, tool rows, findings, CTB menu, paper, Conectar, suggestion chips) also gives no errors.

## The drawing

Vivienda 2ºB, C/ Mayor 14. All coordinates are in mm, and the drawing stays consistent across scenes:

- Exterior walls 300 (hatched ANSI31, with an insulation line), tabiques 100, stair core walls 200.
- Rooms: salón-comedor 20,40 · cocina 10,00 · dormitorio 1 11,18 · dormitorio 2 8,80 · baño 6,08 · pasillo 7,30. Total **63,76 m²** útiles. The cota chains add up: north 300+5100+100+2500+100+2200+300 = 10600; west 9000; east 5600.
- Layers use real ACI colours on AutoCAD 2026's dark model space: MUROS 7, VENTANAS 4, PUERTAS 2, COTAS 3, MOBILIARIO 8, SANITARIOS 9. Magenta (6) is kept for Gaudi's transient highlights, so no layer uses it.
- Text heights match a 1:50 plot: room names 175, areas 130, cotas 150 (3.5 / 2.6 / 3 mm on paper).
- After the edit, the tabique salón/cocina is at x=5200; the cotas read 4900 and 2700; salón is 19,60 m² and cocina 10,80 m².

## Scenes

1. **Conectar**: three steps: `desconectado` → `conectando` → `conectado`. The panel shows the steps to connect (open AutoCAD, load the add-in, then `GAUDICONECTAR`), with the current step marked. AutoCAD shows the `NETLOAD`/`GAUDICONECTAR` lines, and a **Gaudi** ribbon tab appears with Conexión, Cambios and Resaltado panels. When connected, the session shows suggestion chips that open the other scenes.
2. **Preguntar**: the tool calls `gaudi_info`, `gaudi_query`, `gaudi_aggregate` and `gaudi_view`. AutoCAD highlights the 6 SUPERFICIES polylines with their handles, three rooms at the first step and all six at the second. The reply has a table with the total. The snapshot shows the whole plan.
3. **Editar en vivo**: the agent queries, then shows its plan. AutoCAD shows a magenta dashed preview with the new cota values, and a confirmation dock above the composer asks "Gaudi va a modificar 3 entidades en AutoCAD: ¿aplicar?". **Aplicar** moves to the applied state: the tabique and the 2 cotas are highlighted, an **Antes / Después** toggle floats in AutoCAD, the 3 changes are listed with "Mostrar en AutoCAD", and **Deshacer turno** and **Aceptar** both work. The reply points out that the area texts are now stale.
4. **Revisar**: 7 findings (2 errors, 3 warnings, 2 info), each with severity, entity type, layer, handle and "Mostrar en AutoCAD". Click a finding to zoom AutoCAD to it, draw a revision cloud and open Quick Properties with the faulty property in red. The first finding comes from scene 3's stale areas. The red window jambs in dormitorio 1 are drawn red in every scene, so finding 6 is real.
5. **Exportar**: AutoCAD switches to the `A1-Planta` layout (paper, with *estado actual* and *reformado* viewports at 1:50, a cuadro de superficies, notes and the cajetín). The step goes from plotting to the "Trabajo de trazado y publicación terminado" balloon. The panel shows the monochrome PDF preview, the file name and the Windows path. The snapshot is the cajetín that the agent checked.

## UI decisions

- **Panel order changes per scene**: the section for the current task comes right after Conexión (findings in Revisar, Exportar in Exportar). This keeps the result in view without scrolling. The brief lists the sections in one fixed order, so please confirm that this is acceptable.
- The confirmation is a **dock above the composer**, as Pi Rune docks its permission and question prompts. It is not a modal, so AutoCAD's preview stays visible.
- The Gaudi panel is a tab of the side panel (**Gaudi** | Contexto | Archivos), in the same position as the `context` plugin's tab.
- Every AutoCAD change is visible on both sides: commands are echoed in the command line as `_GAUDI_*` and grouped in a numbered batch ("lote 7"), which equals one undo step in AutoCAD.
- Highlights are transient graphics (glow, revision cloud, handle tags). They never plot, and **Aceptar** clears them.
- The Pi Rune window uses the dark tokens from `theme.json` (bg-base `#161616`, layers `#242424`/`#2e2e2e`, accent `#a2bcff`, radius 10/6, inset 8). The Windows and AutoCAD chrome use Segoe UI when it is installed and fall back to Inter.

## Open questions

1. **Who connects to whom?** The mock shows Pi Rune listening on `127.0.0.1:47613` and the add-in connecting to it (`GAUDICONECTAR`). If Pi Rune runs in WSL, the port must be reachable from Windows; the other option is for the add-in to listen and Pi Rune to connect.
2. **Add-in loading**: the mock assumes an autoloader bundle, with `NETLOAD` as the fallback. Which one will the installer set up?
3. **Paths**: the mock shows the Windows path of the PDF. In WSL, the panel may also need the `/mnt/c/...` path.
4. **Undo**: is "Deshacer turno" one AutoCAD undo group per batch, or per turn? A turn can contain several batches.
5. **Area texts**: should Gaudi update SUPERFICIES texts automatically after a geometry edit, or always ask, as the mock does?
6. **Layout and paper**: the brief asks for an A1 layout. At 1:50 this flat leaves a lot of blank space on A1, so the sheet holds both states. Does the architect plot this kind of flat on A3?
