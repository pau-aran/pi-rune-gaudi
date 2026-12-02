import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFakeAddinServer, type FakeAddinServer } from "../fake-addin/server.ts";
import { createExtensionHarness } from "./harness.ts";

const EXPECTED_TOOLS = [
  "gaudi_status",
  "gaudi_info",
  "gaudi_query",
  "gaudi_aggregate",
  "gaudi_show",
  "gaudi_snapshot",
  "gaudi_edit",
  "gaudi_undo",
  "gaudi_command",
  "gaudi_plot",
  "gaudi_save",
];

describe("Phase 3: plot, save, and skill", () => {
  let server: FakeAddinServer;
  let outDir: string;

  beforeEach(() => {
    server = createFakeAddinServer();
    process.env.GAUDI_ADDIN_URL = server.url;
    process.env.GAUDI_ADDIN_TOKEN = server.token;
    outDir = mkdtempSync(join(tmpdir(), "gaudi-phase3-"));
  });

  afterEach(() => {
    server.stop();
    delete process.env.GAUDI_ADDIN_URL;
    delete process.env.GAUDI_ADDIN_TOKEN;
    rmSync(outDir, { recursive: true, force: true });
  });

  it("registers all 11 gaudi_* tools", () => {
    const h = createExtensionHarness();
    expect([...h.tools.keys()].sort()).toEqual([...EXPECTED_TOOLS].sort());
  });

  it("gaudi_plot writes a valid PDF, strips leading @ on path, and validates layout", async () => {
    const h = createExtensionHarness();
    const pdfPath = join(outDir, "nested", "planta-a1.pdf");

    const res = await h.callTool("gaudi_plot", {
      layout: "A1-Planta",
      plotStyle: "monocromo.ctb",
      paper: "ISO_A1_(841.00_x_594.00_MM)",
      path: `@${pdfPath}`,
    });
    expect(res.isError).toBeUndefined();
    expect(res.details.plot).toEqual({ path: pdfPath, pages: 1 });
    expect(existsSync(pdfPath)).toBe(true);
    const pdfBytes = readFileSync(pdfPath, "utf8");
    expect(pdfBytes.startsWith("%PDF-1.4\n")).toBe(true);
    expect(pdfBytes).toContain("A1-Planta");
    expect(pdfBytes).toContain("monocromo.ctb");

    const missing = await h.callTool("gaudi_plot", {
      layout: "A0-Inexistente",
      plotStyle: "monocromo.ctb",
      path: join(outDir, "fail.pdf"),
    });
    expect(missing.isError).toBe(true);
    expect(missing.details.error.code).toBe("not_found");
  });

  it("gaudi_save copyTo writes DWG/DXF copies without prompting or clearing modified", async () => {
    const h = createExtensionHarness();
    h.ui.hasUI = false;
    server.drawing.document!.modified = true;

    const dxfPath = join(outDir, "copia.dxf");
    const dxfRes = await h.callTool("gaudi_save", { copyTo: `@${dxfPath}` });
    expect(dxfRes.isError).toBeUndefined();
    expect(dxfRes.details).toMatchObject({ copy: true, format: "dxf", save: { path: dxfPath } });
    expect(readFileSync(dxfPath, "utf8")).toContain("EOF");
    expect(h.ui.confirmCalls).toHaveLength(0);
    expect(server.drawing.document!.modified).toBe(true);

    const dwgPath = join(outDir, "copia.dwg");
    const dwgRes = await h.callTool("gaudi_save", { copyTo: dwgPath, format: "dwg" });
    expect(dwgRes.isError).toBeUndefined();
    expect(dwgRes.details).toMatchObject({ copy: true, format: "dwg", save: { path: dwgPath } });
    expect(existsSync(dwgPath)).toBe(true);
    expect(server.drawing.document!.modified).toBe(true);
  });

  it("gaudi_save overwrite asks confirmation, fails closed without UI, and clears modified when approved", async () => {
    const h = createExtensionHarness();
    server.drawing.document!.modified = true;

    h.ui.hasUI = false;
    const blocked = await h.callTool("gaudi_save", {});
    expect(blocked.isError).toBe(true);
    expect(blocked.details.cancelled).toBe(true);
    expect(server.drawing.document!.modified).toBe(true);

    h.ui.hasUI = true;
    h.ui.confirmResult = false;
    const declined = await h.callTool("gaudi_save", {});
    expect(declined.isError).toBe(true);
    expect(h.ui.confirmCalls).toHaveLength(1);
    expect(server.drawing.document!.modified).toBe(true);

    h.ui.confirmResult = true;
    const saved = await h.callTool("gaudi_save", {});
    expect(saved.isError).toBeUndefined();
    expect(saved.details).toMatchObject({ copy: false, save: { path: server.drawing.document!.path } });
    expect(server.drawing.document!.modified).toBe(false);
  });

  it("ships a valid skills/gaudi/SKILL.md with Agent Skills frontmatter", () => {
    const skillPath = join(import.meta.dir, "..", "skills", "gaudi", "SKILL.md");
    const content = readFileSync(skillPath, "utf8");
    const fmMatch = /^---\n([\s\S]*?)\n---\n/.exec(content);
    expect(fmMatch).not.toBeNull();
    const fm = fmMatch![1]!;
    expect(fm).toMatch(/^name:\s*gaudi$/m);
    const descMatch = /^description:\s*(.+)$/m.exec(fm);
    expect(descMatch).not.toBeNull();
    expect(descMatch![1]!.length).toBeGreaterThan(20);
    expect(descMatch![1]!.length).toBeLessThanOrEqual(1024);
  });
});
