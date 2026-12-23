import { describe, expect, it, vi } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { SCAN_ASSET_FILES, SCAN_ENGINE_PACKAGES, absoluteBase, tesseractAssetPaths, zxingWasmUrl } from "./scanAssets";
import { scanEngineAssets, verifyScanEngineAssets } from "../../../scripts/vite/scanEngineAssets";

const NODE_MODULES = path.resolve(__dirname, "../../../node_modules");

describe("scan engine asset pins", () => {
  it("match the installed packages and files byte for byte", () => {
    const files = verifyScanEngineAssets(NODE_MODULES);
    expect([...files.keys()].sort()).toEqual(SCAN_ASSET_FILES.map((f) => f.path).sort());
  });

  it("pin the same zxing wasm hash barcode-detector embeds", () => {
    const bundled = readFileSync(path.join(NODE_MODULES, "barcode-detector/dist/es/zxing-exported.js"), "utf8");
    const zxing = SCAN_ASSET_FILES.find((f) => f.path.endsWith("zxing_reader.wasm"))!;
    expect(bundled).toContain(`"${zxing.sha256}"`);
    expect(bundled).toContain('"3.1.8"');
  });

  it("are the versions in package.json, pinned exactly", () => {
    const pkg = JSON.parse(readFileSync(path.resolve(__dirname, "../../../package.json"), "utf8")) as { dependencies: Record<string, string> };
    for (const name of ["tesseract.js", "@tesseract.js-data/eng", "barcode-detector"]) {
      expect(pkg.dependencies[name]).toBe(SCAN_ENGINE_PACKAGES.find((p) => p.name === name)!.version);
    }
  });

  it("refuse a package at another version or a changed file", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "scan-assets-"));
    for (const p of SCAN_ENGINE_PACKAGES) {
      mkdirSync(path.join(dir, p.name), { recursive: true });
      writeFileSync(path.join(dir, p.name, "package.json"), JSON.stringify({ version: p.name === "zxing-wasm" ? "9.9.9" : p.version }));
    }
    for (const f of SCAN_ASSET_FILES) {
      mkdirSync(path.dirname(path.join(dir, f.from)), { recursive: true });
      cpSync(path.join(NODE_MODULES, f.from), path.join(dir, f.from));
    }
    writeFileSync(path.join(dir, "tesseract.js/dist/worker.min.js"), "tampered");
    expect(() => verifyScanEngineAssets(dir)).toThrow(/zxing-wasm is 9\.9\.9, pinned 3\.1\.8.*tesseract\.js\/dist\/worker\.min\.js does not match its pinned SHA-256/);
  });

  it("put every file on this origin, under the app's base URL", () => {
    const base = absoluteBase("/", "https://autolabels.io/instant-sticker?x=1");
    expect(base).toBe("https://autolabels.io/");
    expect(tesseractAssetPaths(base)).toEqual({
      workerPath: "https://autolabels.io/ocr/tesseract-7.0.0/worker.min.js",
      corePath: "https://autolabels.io/ocr/tesseract-core-7.0.0",
      langPath: "https://autolabels.io/ocr/eng-4.0.0_best_int",
    });
    expect(zxingWasmUrl(absoluteBase("/app/", "https://x.example/app/scan"))).toBe("https://x.example/app/barcode/zxing-wasm-3.1.8/zxing_reader.wasm");
    expect(JSON.stringify(SCAN_ASSET_FILES)).not.toMatch(/https?:/);
  });
});

describe("scanEngineAssets plugin", () => {
  it("emits every file into the build at its pinned path", () => {
    const plugin = scanEngineAssets({ nodeModules: NODE_MODULES });
    const emitted: Array<{ fileName: string; size: number }> = [];
    const ctx = { emitFile: (f: { fileName: string; source: Buffer }) => { emitted.push({ fileName: f.fileName, size: f.source.byteLength }); return ""; } };
    (plugin.buildStart as () => void).call(ctx);
    (plugin.generateBundle as () => void).call(ctx);
    expect(emitted).toEqual(SCAN_ASSET_FILES.map((f) => ({ fileName: f.path, size: f.bytes })));
  });

  it("serves the files in development with their content types, and passes other requests on", () => {
    const plugin = scanEngineAssets({ nodeModules: NODE_MODULES });
    (plugin.configResolved as (c: { base: string }) => void)({ base: "/" });
    let handler: ((req: { url: string }, res: unknown, next: () => void) => void) | null = null;
    (plugin.configureServer as (s: unknown) => void)({ middlewares: { use: (h: typeof handler) => { handler = h; } } });
    const res = () => {
      const headers: Record<string, string> = {};
      return { headers, statusCode: 0, body: null as Buffer | null, setHeader(k: string, v: string) { headers[k] = v; }, end(b: Buffer) { this.body = b; } };
    };
    const wasm = res();
    const next = vi.fn();
    handler!({ url: "/barcode/zxing-wasm-3.1.8/zxing_reader.wasm?import" }, wasm, next);
    expect(wasm.statusCode).toBe(200);
    expect(wasm.headers["Content-Type"]).toBe("application/wasm");
    expect(wasm.body?.byteLength).toBe(946307);
    const worker = res();
    handler!({ url: "/ocr/tesseract-7.0.0/worker.min.js" }, worker, next);
    expect(worker.headers["Content-Type"]).toMatch(/^text\/javascript/);
    handler!({ url: "/ocr/../package.json" }, res(), next);
    handler!({ url: "/src/main.tsx" }, res(), next);
    expect(next).toHaveBeenCalledTimes(2);
  });
});
