// Writes the proposed edge function into one flat directory: its entry as index.ts and every module it imports, byte for
// byte except that the one import from outside this directory (the historical pin) becomes a neighbour. Deploys nothing
// and chooses no function name:
//   node services/marketpass-media-storage/package-native-delivery-edge.mjs <empty directory>
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
// Every module reachable from the entry, by relative import. A file outside this directory must be a data file.
export function nativeDeliveryClosure(entry = "native-delivery-app.mjs") {
  const seen = new Map(), queue = [join(here, entry)];
  while (queue.length) {
    const path = queue.pop();
    if (seen.has(path)) continue;
    const text = readFileSync(path, "utf8");
    seen.set(path, text);
    if (!path.endsWith(".mjs")) continue;
    for (const [, spec] of text.matchAll(/(?:\bfrom|\bimport)\s*["'](\.{1,2}\/[^"']+)["']/g)) queue.push(resolve(path, "..", spec));
  }
  return seen;
}
export function packageNativeDelivery(target) {
  if (existsSync(target) && readdirSync(target).length) throw Error("the target directory must be empty");
  const files = new Map([["index.ts", readFileSync(join(here, "native-delivery-edge.ts"), "utf8")]]);
  for (const [path, text] of nativeDeliveryClosure()) {
    const name = basename(path);
    if (files.has(name)) throw Error(`two files are called ${name}`);
    if (resolve(path, "..") !== resolve(here) && !name.endsWith(".json")) throw Error(`${name} is code from another directory`);
    files.set(name, text.replaceAll("\"../../scripts/marketpass-media/artwork-repository-pin.json\"", "\"./artwork-repository-pin.json\""));
  }
  for (const [name, text] of files) if (/["']\.\.\//.test(text) && name.endsWith(".mjs")) throw Error(`${name} still reaches outside the directory`);
  mkdirSync(target, { recursive: true });
  return [...files].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, text]) => { writeFileSync(join(target, name), text); return { name, bytes: Buffer.byteLength(text), sha256: createHash("sha256").update(text).digest("hex") }; });
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) { console.error("name an empty directory"); process.exit(2); }
  const out = packageNativeDelivery(resolve(process.argv[2]));
  for (const f of out) console.log(`${f.sha256}  ${f.bytes}  ${f.name}`);
  console.log(`${out.length} files, ${out.reduce((n, f) => n + f.bytes, 0)} bytes`);
}
