# Brief: Gaudi UI mock

Make a clickable visual mock of Gaudi, as one offline HTML file: `mock/index.html` in this repository (`~/dev/pi-rune-gaudi`). No build step, no network: inline CSS, JS and SVG only.

## What Gaudi is

A Pi Rune extension for an architect in Spain who works in **AutoCAD on Windows**. AutoCAD stays the canvas: Gaudi does not draw the plan itself. The architect talks to the Pi agent in Pi Rune; the agent reads and changes the drawing **live in the running AutoCAD** (through a small Gaudi add-in inside AutoCAD), and the architect sees each change happen in AutoCAD. At the end, export to PDF (plotting a layout with a CTB plot style) or save the DWG.

Read for context (do not change them): `docs/research.md`, `docs/plan.md` (the plan is being revised toward this AutoCAD-first flow), and the Pi Rune app at `~/dev/pi-rune` for its look: `crates/opencode-ui/src/palette.rs`, `crates/opencode-ui/src/themes*`, and a plugin pane such as `plugins/context/`. Match Pi Rune's dark theme and its fonts and spacing as closely as you can in HTML.

## The screen

A Windows desktop with two windows side by side:

- **Left, AutoCAD 2026** (dark UI): ribbon, file tabs, model space with a convincing Spanish dwelling floor plan drawn in SVG (vivienda: salón-comedor, cocina, 2 dormitorios, baño, pasillo; walls with thickness, doors with swing arcs, windows, cotas, room labels with m², a cajetín in a layout tab), layer colours like a real drawing, command line at the bottom that shows the commands the agent ran (`_GAUDI_EDIT ...`), and changed entities highlighted (magenta glow or revision cloud).
- **Right, Pi Rune**: narrow sidebar with sessions, the session transcript (chat in **Spanish**) with tool-call rows (`gaudi_query`, `gaudi_edit`, ...), the composer, and a **Gaudi side panel** showing:
  - Connection: `AutoCAD 2026 · vivienda_calle_mayor.dwg · conectado` (with a state dot), drawing units (mm), current layout.
  - "Cambios de este turno": list of changes with entity type, layer and handle, each with "Mostrar en AutoCAD"; buttons "Deshacer turno" and "Aceptar".
  - Snapshot thumbnail of the area the agent looked at.
  - Export section: layout picker, CTB picker (`monocromo.ctb`, `estudio.ctb`), paper size (A1, A3), "Exportar PDF", "Guardar DWG como…".

## Scenes

Buttons along the top switch between scenes; each scene updates both windows consistently.

1. **Conectar**: AutoCAD not connected yet; the panel explains what to do (open AutoCAD, load the Gaudi add-in) and shows `desconectado` → `conectando` → `conectado`.
2. **Preguntar**: user asks "¿Cuántos m² útiles tiene cada estancia? Hazme una tabla." The agent queries, AutoCAD highlights each room polyline, the reply is a table of rooms and areas with total.
3. **Editar en vivo**: user asks "Mueve el tabique entre cocina y salón 20 cm hacia el salón y actualiza las cotas." Show the agent's plan, a confirmation form in Pi Rune ("Gaudi va a modificar 3 entidades en AutoCAD: ¿aplicar?"), then the plan in AutoCAD after the change with the moved wall and updated cotas highlighted, and the change list in the panel. A toggle "antes / después" in AutoCAD.
4. **Revisar**: user asks "Revisa el plano: capas mal puestas, textos fuera de capa, cotas sin asociar." Findings list in the panel with severity and "Mostrar en AutoCAD", one finding selected and zoomed in AutoCAD.
5. **Exportar**: user asks "Exporta el layout A1-Planta a PDF con monocromo.ctb." The agent plots; the panel shows the PDF preview card (monochrome sheet with cajetín) and the file path.

## Quality bar

- It must look like a real product screenshot, not a wireframe. The floor plan is the hero: make it believable (wall hatching, consistent dimensions in mm, door swings, text heights).
- Spanish UI text everywhere the architect sees it; English only in code identifiers.
- Keep it to one file. Open it in a browser and check every scene renders without console errors (use a headless browser screenshot if one is available).
- When done, write a short `mock/NOTES.md`: what each scene shows and any UI decisions or questions you met.

Do not commit or push; the orchestrating agent reviews first.
