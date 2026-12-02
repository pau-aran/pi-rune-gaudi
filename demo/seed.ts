// The demo's drawing: the mock's vivienda (mock/NOTES.md), with the handles the mock shows. Only
// what the scripted agent reads or edits is here: walls, the tabique, rooms, their texts, 2 cotas.
import type { DrawingSeed } from "../extension/fake-addin/drawing.ts";

const layer = (name: string, color: number) => ({ name, color, linetype: "Continuous", on: true, frozen: false, locked: false });
const rect = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const room = (handle: string, name: string, area: string, box: [number, number, number, number]) => [
  { handle, type: "polyline", layer: "SUPERFICIES", points: rect(...box), closed: true },
  { handle: `T${handle}`, type: "mtext", layer: "TEXTOS", position: [box[0] + 400, box[3] - 700], text: `${name}\nS.útil ${area} m²`, height: 175 },
];

export const seed: DrawingSeed = {
  autocad: "2026",
  units: "mm",
  layout: "Model",
  document: { name: "vivienda_calle_mayor.dwg", path: "C:\\Proyectos\\Calle Mayor 14\\vivienda_calle_mayor.dwg", active: true, modified: false },
  layers: [layer("0", 7), layer("MUROS", 7), layer("TABIQUES", 7), layer("COTAS", 3), layer("TEXTOS", 7), layer("SUPERFICIES", 8)],
  layouts: [
    { name: "Model", paper: "", plotStyle: "" },
    { name: "A1-Planta", paper: "ISO_A1_(841.00_x_594.00_MM)", plotStyle: "monocromo.ctb" },
    { name: "A3-Planta", paper: "ISO_A3_(420.00_x_297.00_MM)", plotStyle: "monocromo.ctb" },
  ],
  textStyles: ["Standard", "ROTULO"],
  dimStyles: ["COTA_1_50"],
  entities: [
    { handle: "1A0", type: "polyline", layer: "MUROS", points: rect(0, 0, 10600, 9000), closed: true },
    { handle: "1A1", type: "polyline", layer: "MUROS", points: rect(300, 300, 10300, 8700), closed: true },
    { handle: "1F4C", type: "polyline", layer: "TABIQUES", points: rect(5400, 4700, 5500, 8700), closed: true },
    { handle: "1F4D", type: "polyline", layer: "TABIQUES", points: rect(8000, 4700, 8100, 8700), closed: true },
    ...room("3A1", "SALÓN-COMEDOR", "20,40", [300, 4700, 5400, 8700]),
    ...room("3A2", "COCINA", "10,00", [5500, 4700, 8000, 8700]),
    ...room("3A3", "DORMITORIO 2", "8,80", [8100, 4700, 10300, 8700]),
    ...room("3A4", "PASILLO", "7,30", [3000, 3600, 10300, 4600]),
    ...room("3A5", "DORMITORIO 1", "11,18", [300, 300, 2900, 4600]),
    ...room("3A6", "BAÑO", "6,08", [3000, 300, 4900, 3500]),
    { handle: "2B07", type: "dimension", layer: "COTAS", kind: "linear", points: [[300, 9800], [5400, 9800], [2850, 9800]], style: "COTA_1_50" },
    { handle: "2B08", type: "dimension", layer: "COTAS", kind: "linear", points: [[5500, 9800], [8000, 9800], [6750, 9800]], style: "COTA_1_50" },
  ],
};
