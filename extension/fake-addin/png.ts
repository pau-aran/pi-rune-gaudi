import { deflateSync } from "node:zlib";
import type { Box, Entity, Point } from "../extensions/gaudi/protocol.ts";

type RGB = readonly [number, number, number];

const ACI_COLORS: Record<number, RGB> = {
  1: [255, 80, 80],
  2: [245, 225, 90],
  3: [90, 220, 120],
  4: [80, 220, 235],
  5: [100, 140, 255],
  6: [225, 110, 225],
  7: [235, 235, 235],
  8: [145, 145, 145],
  9: [185, 185, 185],
};

const BG: RGB = [28, 30, 34];
const HIGHLIGHT: RGB = [255, 180, 40];

function aciToRgb(color: number): RGB {
  return ACI_COLORS[color] ?? [210, 210, 210];
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
  return out;
}

function encodePng(width: number, height: number, rgb: Uint8Array): Uint8Array {
  const stride = width * 3;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    raw.set(rgb.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const idat = deflateSync(raw);

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const chunks = [sig, pngChunk("IHDR", ihdr), pngChunk("IDAT", idat), pngChunk("IEND", new Uint8Array(0))];
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const png = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    png.set(chunk, offset);
    offset += chunk.length;
  }
  return png;
}

export interface RenderedPng {
  png: Uint8Array;
  width: number;
  height: number;
}

export function renderDrawingPng(
  entities: Entity[],
  layerColors: Map<string, number>,
  highlighted: Set<string>,
  windowBox: Box,
  width: number,
): RenderedPng {
  const [minX, minY, maxX, maxY] = windowBox;
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const height = Math.max(16, Math.min(4096, Math.round((width * spanY) / spanX)));
  const pad = 16;
  const scale = Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanY);

  const pixels = new Uint8Array(width * height * 3);
  for (let i = 0; i < pixels.length; i += 3) {
    pixels[i] = BG[0];
    pixels[i + 1] = BG[1];
    pixels[i + 2] = BG[2];
  }

  const toPx = ([x, y]: Point): [number, number] => [
    Math.round(pad + (x - minX) * scale),
    Math.round(height - pad - (y - minY) * scale),
  ];

  const put = (x: number, y: number, color: RGB) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const idx = (y * width + x) * 3;
    pixels[idx] = color[0];
    pixels[idx + 1] = color[1];
    pixels[idx + 2] = color[2];
  };

  const drawLine = (a: Point, b: Point, color: RGB) => {
    let [x0, y0] = toPx(a);
    const [x1, y1] = toPx(b);
    const dx = Math.abs(x1 - x0);
    const dy = Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;
    while (true) {
      put(x0, y0, color);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 > -dy) {
        err -= dy;
        x0 += sx;
      }
      if (e2 < dx) {
        err += dx;
        y0 += sy;
      }
    }
  };

  const drawBox = (box: Box, color: RGB) => {
    const [x0, y0, x1, y1] = box;
    drawLine([x0, y0], [x1, y0], color);
    drawLine([x1, y0], [x1, y1], color);
    drawLine([x1, y1], [x0, y1], color);
    drawLine([x0, y1], [x0, y0], color);
  };

  const drawArcSegments = (center: Point, radius: number, startDeg: number, sweepDeg: number, color: RGB) => {
    const steps = Math.max(12, Math.min(72, Math.ceil(Math.abs(sweepDeg) / 10)));
    let prev: Point | null = null;
    for (let i = 0; i <= steps; i++) {
      const deg = startDeg + (sweepDeg * i) / steps;
      const rad = (deg * Math.PI) / 180;
      const pt: Point = [center[0] + radius * Math.cos(rad), center[1] + radius * Math.sin(rad)];
      if (prev) drawLine(prev, pt, color);
      prev = pt;
    }
  };

  for (const e of entities) {
    const color = highlighted.has(e.handle)
      ? HIGHLIGHT
      : aciToRgb(e.color === 256 ? (layerColors.get(e.layer) ?? 7) : e.color);

    switch (e.type) {
      case "line":
        drawLine(e.start, e.end, color);
        break;
      case "polyline":
        for (let i = 1; i < e.points.length; i++) {
          drawLine(e.points[i - 1]!, e.points[i]!, color);
        }
        if (e.closed && e.points.length >= 2) {
          drawLine(e.points[e.points.length - 1]!, e.points[0]!, color);
        }
        break;
      case "circle":
        drawArcSegments(e.center, e.radius, 0, 360, color);
        break;
      case "arc": {
        let sweep = ((e.endAngle - e.startAngle) % 360 + 360) % 360;
        if (sweep === 0) sweep = 360;
        drawArcSegments(e.center, e.radius, e.startAngle, sweep, color);
        break;
      }
      case "dimension":
        if (e.points.length >= 2) {
          drawLine(e.points[0]!, e.points[1]!, color);
        }
        break;
      case "insert":
      case "text":
      case "mtext":
      case "hatch":
      case "other":
        drawBox(e.bbox, color);
        break;
    }
  }

  return { png: encodePng(width, height, pixels), width, height };
}
