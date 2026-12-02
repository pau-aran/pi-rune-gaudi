// Composes the recording into a 1920x1080 mp4: a Mac desktop (wallpaper, menu bar), the mock's
// AutoCAD window on the left third, Pi Rune's frames on the right two thirds, and the pointer.
// usage: compose.ts <frames dir> <out.mp4>
const [dir, output] = process.argv.slice(2) as [string, string];
const views = `${import.meta.dir}/out/views`;
const fonts = `${process.env.PI_RUNE_REPO ?? `${process.env.HOME}/dev/pi-rune`}/apps/desktop/assets/fonts`;
const timeline = (await Bun.file(`${dir}/timeline.json`).json()) as {
  pointer: Array<[number, number, number]>;
  clicks: number[];
  typing: Array<[number, number]>;
  views: Array<[number, string]>;
  frames: Array<[number, string]>;
};

const FPS = 30;
const W = 1920;
const H = 1080;
const BAR = 25;
const TITLE = 28;
// Pi Rune: Drive's 1266x1000 viewport under its title bar.
const rune = { x: 640, y: 38, w: 1266, h: 1000 };
// AutoCAD: the mock's window (2020x1968 at 2x) at 611 wide, centred beside Pi Rune.
const acad = { x: 14, w: 611, h: 595, y: 0 };
acad.y = rune.y + Math.round((rune.h + TITLE - (acad.h + TITLE)) / 2);

const APPLE =
  "M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701";
const font = `font-family="Inter" font-size="13"`;

function windowChrome(x: number, y: number, w: number, h: number, title: string, active: boolean, bar: string) {
  const dot = (cx: number, color: string) => `<circle cx="${x + cx}" cy="${y + 14}" r="6" fill="${active ? color : "#4b4b4f"}"/>`;
  return `
  <rect x="${x}" y="${y + 14}" width="${w}" height="${h - 4}" rx="11" fill="#000" opacity="0.55" filter="url(#shadow)"/>
  <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" fill="${bar}"/>
  ${dot(18, "#ff5f57")}${dot(38, "#febc2e")}${dot(58, "#28c840")}
  <text x="${x + w / 2}" y="${y + 18.5}" ${font} font-weight="600" fill="${active ? "#e6e6e6" : "#8e8e93"}" text-anchor="middle">${title}</text>`;
}

const desktop = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#0d1b3d"/><stop offset="0.55" stop-color="#2a1a4f"/><stop offset="1" stop-color="#0a2a3a"/>
    </linearGradient>
    <filter id="soft"><feGaussianBlur stdDeviation="120"/></filter>
    <filter id="shadow" x="-10%" y="-10%" width="120%" height="125%"><feGaussianBlur stdDeviation="18"/></filter>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#sky)"/>
  <g filter="url(#soft)">
    <ellipse cx="380" cy="820" rx="520" ry="300" fill="#3b6fd8" opacity="0.55"/>
    <ellipse cx="1500" cy="260" rx="560" ry="260" fill="#b04fc9" opacity="0.45"/>
    <ellipse cx="1150" cy="900" rx="620" ry="220" fill="#1fa3a0" opacity="0.35"/>
    <ellipse cx="700" cy="180" rx="420" ry="180" fill="#6a5cff" opacity="0.35"/>
  </g>
  <rect width="${W}" height="${BAR}" fill="#16161c" opacity="0.62"/>
  <path d="${APPLE}" transform="translate(19 5.5) scale(0.6)" fill="#f2f2f2"/>
  <text y="17" ${font} fill="#f2f2f2"><tspan x="50" font-weight="700">Pi Rune</tspan><tspan x="122">Archivo</tspan><tspan x="185">Edición</tspan><tspan x="245">Visualización</tspan><tspan x="341">Sesión</tspan><tspan x="397">Ventana</tspan><tspan x="461">Ayuda</tspan></text>
  <g fill="#f2f2f2">
    <rect x="1657" y="8" width="22" height="10" rx="3" fill="none" stroke="#f2f2f2" stroke-width="1.2"/><rect x="1659" y="10" width="15" height="6" rx="1.5"/><rect x="1680" y="11" width="1.6" height="4" rx="0.8"/>
    <path d="M1700 11.5a10 10 0 0 1 14 0l-1.4 1.5a8 8 0 0 0-11.2 0zM1703 14.5a5.6 5.6 0 0 1 8 0L1707 18.6z"/>
    <rect x="1728" y="7" width="13" height="5" rx="2.5" fill="none" stroke="#f2f2f2" stroke-width="1.2"/><rect x="1728" y="14" width="13" height="5" rx="2.5" fill="none" stroke="#f2f2f2" stroke-width="1.2"/>
  </g>
  <text x="1902" y="17" ${font} fill="#f2f2f2" text-anchor="end">mié 2 dic  10:24</text>
  ${windowChrome(acad.x, acad.y, acad.w, acad.h + TITLE, "AutoCAD 2026 — vivienda_calle_mayor.dwg", false, "#2c3038")}
  ${windowChrome(rune.x, rune.y, rune.w, rune.h + TITLE, "Pi Rune", true, "#1c1c1e")}
</svg>`;

// What lies outside the windows' rounded corners, drawn over their square content.
const holes = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
  <rect width="${W}" height="${H}" fill="#fff"/>
  <rect x="${acad.x}" y="${acad.y}" width="${acad.w}" height="${acad.h + TITLE}" rx="10" fill="#000"/>
  <rect x="${rune.x}" y="${rune.y}" width="${rune.w}" height="${rune.h + TITLE}" rx="10" fill="#000"/>
</svg>`;

// The macOS arrow, its tip at (4, 3).
const cursor = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="36">
  <defs><filter id="s"><feGaussianBlur stdDeviation="1.2"/></filter></defs>
  <path d="M5 5v21l5.2-5 3.4 8 3.2-1.4-3.3-7.8h7.3z" fill="#000" opacity="0.35" filter="url(#s)" transform="translate(0.6 1.4)"/>
  <path d="M4 3v21l5.2-5 3.4 8 3.2-1.4-3.3-7.8h7.3z" fill="#000" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/>
</svg>`;
const ring = `<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44">
  <circle cx="22" cy="22" r="17" fill="#ffffff" fill-opacity="0.18" stroke="#ffffff" stroke-opacity="0.75" stroke-width="2"/>
</svg>`;

async function sh(cmd: string[]) {
  const p = Bun.spawn(cmd, { stdout: "inherit", stderr: "inherit", env: { ...process.env, FONTCONFIG_FILE: fontconfig } });
  if ((await p.exited) !== 0) throw new Error(`failed: ${cmd.join(" ")}`);
}
async function svg(name: string, source: string) {
  await Bun.write(`${dir}/${name}.svg`, source);
  await sh(["rsvg-convert", `${dir}/${name}.svg`, "-o", `${dir}/${name}.png`]);
}

// Inter from Pi Rune's assets, for the menu bar and the title bars.
const fontconfig = `${dir}/fonts.conf`;
await Bun.write(fontconfig, `<?xml version="1.0"?><fontconfig><dir>${fonts}</dir><include ignore_missing="yes">/etc/fonts/fonts.conf</include></fontconfig>`);
await svg("desktop", desktop);
await svg("holes", holes);
await svg("cursor", cursor);
await svg("ring", ring);
await sh(["magick", `${dir}/desktop.png`, "(", `${dir}/holes.png`, "-colorspace", "gray", ")", "-alpha", "off", "-compose", "CopyOpacity", "-composite", `${dir}/corners.png`]);

// The app's frames and the AutoCAD views, each shown until the next.
const end = timeline.frames.at(-1)![0] + 0.5;
function concat(items: Array<[number, string]>) {
  const lines = items.map(([t, file], i) => `file '${file}'\nduration ${((items[i + 1]?.[0] ?? end) - t).toFixed(3)}`);
  return `${lines.join("\n")}\nfile '${items.at(-1)![1]}'\n`;
}
await Bun.write(`${dir}/rune.txt`, concat(timeline.frames));
await Bun.write(`${dir}/acad.txt`, concat(timeline.views.map(([t, v], i) => [i === 0 ? 0 : t, `${views}/acad-${v}.png`])));

// The pointer at each output frame: Pi Rune's points on the screen, hidden while typing until it
// moves again (as macOS does), and a ring for each click.
function pointerAt(t: number): [number, number] {
  const p = timeline.pointer;
  let i = p.findLastIndex(([pt]) => pt <= t);
  if (i < 0) i = 0;
  const [t1, x1, y1] = p[i]!;
  const next = p[i + 1];
  if (!next || next[0] - t1 > 0.1) return [x1, y1];
  const k = (t - t1) / (next[0] - t1);
  return [x1 + (next[1] - x1) * k, y1 + (next[2] - y1) * k];
}
const hidden = (t: number) =>
  timeline.typing.some(([start, stop]) => t >= start && !timeline.pointer.some(([pt]) => pt > stop && pt <= t));
const cursorCommands: string[] = [];
const ringCommands: string[] = [];
for (let f = 0; f <= end * FPS; f++) {
  const t = f / FPS;
  const [x, y] = pointerAt(t);
  const [cx, cy] = hidden(t) ? [-100, -100] : [Math.round(rune.x + x - 4), Math.round(rune.y + TITLE + y - 3)];
  const click = timeline.clicks.find((c) => t >= c && t < c + 0.3);
  const [rx, ry] = click === undefined ? [-100, -100] : [cx + 4 - 22, cy + 3 - 22];
  cursorCommands.push(`${t.toFixed(4)} overlay@cursor x ${cx}, overlay@cursor y ${cy};`);
  ringCommands.push(`${t.toFixed(4)} overlay@ring x ${rx}, overlay@ring y ${ry};`);
}
await Bun.write(`${dir}/cursor.cmd`, cursorCommands.join("\n"));
await Bun.write(`${dir}/ring.cmd`, ringCommands.join("\n"));

const graph = [
  `[2:v]scale=${acad.w}:${acad.h}:flags=lanczos,fps=${FPS}[acad]`,
  `[1:v]fps=${FPS}[rune]`,
  `[0:v][acad]overlay=${acad.x}:${acad.y + TITLE}[a]`,
  `[a][rune]overlay=${rune.x}:${rune.y + TITLE}[b]`,
  `[b][3:v]overlay=0:0[c]`,
  // Each overlay's commands right before it, so they reach it with the frame they belong to.
  `[c]sendcmd=f='${dir}/ring.cmd'[c2]`,
  `[c2][5:v]overlay@ring=x=-100:y=-100[d]`,
  `[d]sendcmd=f='${dir}/cursor.cmd'[d2]`,
  `[d2][4:v]overlay@cursor=x=-100:y=-100,format=yuv420p[out]`,
].join(";");
await sh([
  "ffmpeg", "-y", "-loglevel", "error",
  "-loop", "1", "-framerate", String(FPS), "-i", `${dir}/desktop.png`,
  "-f", "concat", "-safe", "0", "-i", `${dir}/rune.txt`,
  "-f", "concat", "-safe", "0", "-i", `${dir}/acad.txt`,
  "-loop", "1", "-framerate", String(FPS), "-i", `${dir}/corners.png`,
  "-loop", "1", "-framerate", String(FPS), "-i", `${dir}/cursor.png`,
  "-loop", "1", "-framerate", String(FPS), "-i", `${dir}/ring.png`,
  "-filter_complex", graph, "-map", "[out]", "-t", end.toFixed(2), "-r", String(FPS),
  "-c:v", "libx264", "-preset", "slow", "-crf", "18", "-movflags", "+faststart", output,
]);
console.log(`wrote ${output} (${end.toFixed(1)} s)`);
