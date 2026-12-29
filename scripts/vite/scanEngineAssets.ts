import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";
import { SCAN_ASSET_FILES, SCAN_ENGINE_PACKAGES, type ScanAssetFile } from "../../src/lib/instantSticker/scanAssets";

// Serves the scanner's text-reader and barcode-reader files from this app's
// own origin. In development they stream from node_modules; in a build they
// are emitted into the output at their pinned paths. Nothing binary is kept
// in git: the files come from the locked npm packages, checked by version
// and SHA-256 before they are used.

export interface ScanEngineAssetsOptions {
  /** The node_modules folder the files are copied from. */
  nodeModules: string;
}

const sha256 = (buf: Buffer): string => createHash("sha256").update(buf).digest("hex");

/** Every pinned package installed at its pinned version, and every file byte-identical to the pin; throws otherwise. */
export function verifyScanEngineAssets(nodeModules: string): Map<string, Buffer> {
  const problems: string[] = [];
  for (const pkg of SCAN_ENGINE_PACKAGES) {
    let version: string | null = null;
    try {
      version = (JSON.parse(readFileSync(path.join(nodeModules, pkg.name, "package.json"), "utf8")) as { version?: string }).version ?? null;
    } catch {
      problems.push(`${pkg.name} is not installed`);
      continue;
    }
    if (version !== pkg.version) problems.push(`${pkg.name} is ${version}, pinned ${pkg.version}`);
  }
  const files = new Map<string, Buffer>();
  for (const file of SCAN_ASSET_FILES) {
    let buf: Buffer;
    try {
      buf = readFileSync(path.join(nodeModules, file.from));
    } catch {
      problems.push(`${file.from} is missing`);
      continue;
    }
    if (buf.byteLength !== file.bytes || sha256(buf) !== file.sha256) problems.push(`${file.from} does not match its pinned SHA-256`);
    else files.set(file.path, buf);
  }
  if (problems.length) {
    throw new Error(
      `Scanner engine files do not match src/lib/instantSticker/scanAssets.ts: ${problems.join("; ")}. ` +
        "Update the pins there together with the package versions.",
    );
  }
  return files;
}

export function scanEngineAssets({ nodeModules }: ScanEngineAssetsOptions): Plugin {
  let base = "/";
  let files: Map<string, Buffer> | null = null;
  const load = () => (files ??= verifyScanEngineAssets(nodeModules));
  const byPath = new Map<string, ScanAssetFile>(SCAN_ASSET_FILES.map((f) => [f.path, f]));

  return {
    name: "autolabels-scan-engine-assets",
    configResolved(config) {
      base = config.base || "/";
    },
    buildStart() {
      load();
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? "").split("?")[0];
        const rel = url.startsWith(base) ? url.slice(base.length) : null;
        const file = rel ? byPath.get(rel) : undefined;
        if (!file) return next();
        const body = load().get(file.path);
        if (!body) return next();
        res.statusCode = 200;
        res.setHeader("Content-Type", file.contentType);
        res.setHeader("Content-Length", String(body.byteLength));
        res.setHeader("Cache-Control", "no-cache");
        res.end(body);
      });
    },
    generateBundle() {
      for (const [fileName, source] of load()) this.emitFile({ type: "asset", fileName, source });
    },
  };
}
