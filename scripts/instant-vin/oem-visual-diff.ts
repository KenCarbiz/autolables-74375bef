// Proves what changed in every pinned template drawing against another tree
// (normally main, extracted with `git archive <sha> | tar -x -C <dir>`), by
// comparing layout primitives, not pixels:
//   A. the same render data drawn by both renderers (renderer changes only);
//   B. this branch's instant render data against the same data without the
//      instant disclosure on the other tree (what a customer saw before).
// Non-text primitives (rules, boxes, paths, images, barcodes, QR) must be
// identical; every text difference is listed and classified.
// Run: bun scripts/instant-vin/oem-visual-diff.ts <other-tree> <out.json>
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pinnedInputs, type PinnedInput } from "../../src/lib/factorySticker/certification/__fixtures__/visualPins";
import { buildRenderLayout } from "../../src/lib/factorySticker/render/contract";
import { CATALOG_TEMPLATE_MAKES } from "../../src/lib/factorySticker/oem/identity";
import { INSTANT_VIN_DISCLOSURE } from "../../supabase/functions/instant-vin/contract";
import type { LayoutModel } from "../../src/lib/factorySticker/render/layout";

const [otherRoot, outFile] = process.argv.slice(2);
if (!otherRoot || !outFile) throw new Error("usage: oem-visual-diff.ts <other-tree> <out.json>");
const other = await import(resolve(otherRoot, "src/lib/factorySticker/render/contract.ts")) as { buildRenderLayout: typeof buildRenderLayout };

const r2 = (n: number) => Math.round(n * 100) / 100;
type Prim = LayoutModel["pages"][number]["primitives"][number];
const shape = (p: Prim): string => {
  const { kind } = p;
  if (kind === "text") return "";
  const o = p as unknown as Record<string, unknown>;
  return JSON.stringify(Object.keys(o).sort().map((k) => [k, typeof o[k] === "number" ? r2(o[k] as number) : o[k]]));
};
const textKey = (p: Prim) => (p.kind === "text" ? `${p.str}|${r2(p.x)}|${r2(p.y)}|${p.size}|${p.font}|${p.color}` : "");

function multisetDiff(a: string[], b: string[]): { removed: string[]; added: string[] } {
  const count = new Map<string, number>();
  for (const k of a) count.set(k, (count.get(k) ?? 0) + 1);
  const added: string[] = [];
  for (const k of b) {
    const n = count.get(k) ?? 0;
    if (n > 0) count.set(k, n - 1);
    else added.push(k);
  }
  const removed = [...count.entries()].flatMap(([k, n]) => Array(n).fill(k) as string[]);
  return { removed, added };
}

const DISCLOSURE_WORDS = new Set(INSTANT_VIN_DISCLOSURE.toUpperCase().replace(/[^A-Z ]/g, " ").split(/\s+/).filter(Boolean));
const isDisclosureText = (str: string) => {
  const w = str.toUpperCase().replace(/[^A-Z ]/g, " ").split(/\s+/).filter(Boolean);
  return w.length > 0 && w.every((x) => DISCLOSURE_WORDS.has(x));
};

interface Compared {
  id: string;
  sameGeometry: boolean;
  page: string;
  otherPage: string;
  fit: [boolean, boolean];
  nonText: { removed: number; added: number; samples: string[] };
  text: { removedStrings: string[]; addedStrings: string[]; moved: number; disclosureLines: number };
}

function compare(id: string, mine: LayoutModel, theirs: LayoutModel): Compared {
  const a = theirs.pages.flatMap((p) => p.primitives), b = mine.pages.flatMap((p) => p.primitives);
  const nt = multisetDiff(a.filter((p) => p.kind !== "text").map(shape), b.filter((p) => p.kind !== "text").map(shape));
  const tx = multisetDiff(a.filter((p) => p.kind === "text").map(textKey), b.filter((p) => p.kind === "text").map(textKey));
  const strOf = (k: string) => k.split("|")[0];
  const moved = multisetDiff(tx.removed.map(strOf), tx.added.map(strOf));
  return {
    id, sameGeometry: mine.width === theirs.width && mine.height === theirs.height && mine.pages.length === theirs.pages.length,
    page: `${mine.width}x${mine.height}x${mine.pages.length}`, otherPage: `${theirs.width}x${theirs.height}x${theirs.pages.length}`,
    fit: [theirs.fit.ok, mine.fit.ok],
    nonText: { removed: nt.removed.length, added: nt.added.length, samples: [...nt.removed.slice(0, 3).map((s) => `- ${s}`), ...nt.added.slice(0, 3).map((s) => `+ ${s}`)] },
    text: {
      removedStrings: moved.removed, addedStrings: moved.added.filter((s) => !isDisclosureText(s)),
      moved: tx.removed.length - moved.removed.length, disclosureLines: moved.added.filter(isDisclosureText).length,
    },
  };
}

const skip = (x: PinnedInput): string | null => {
  if (x.sample && !x.options.sampleTemplateId?.includes("_")) return "master sample render: the other tree has no master sample path";
  if (CATALOG_TEMPLATE_MAKES.some((m) => x.id === `generic:${m.toLowerCase()}` || x.id.startsWith(`generic:${m.toLowerCase()}@`))) return "brand theme added on this branch";
  return null;
};

const rows: Array<{ scenario: "A" | "B"; result: Compared }> = [];
const skipped: Array<{ id: string; why: string }> = [];
for (const x of pinnedInputs()) {
  const why = skip(x);
  if (why) { skipped.push({ id: x.id, why }); continue; }
  const mine = buildRenderLayout(x.data, x.theme, undefined, x.options);
  rows.push({ scenario: "A", result: compare(x.id, mine, other.buildRenderLayout(x.data, x.theme, undefined, x.options)) });
  const before = { ...x.data, disclaimers: x.data.disclaimers.filter((d) => d !== INSTANT_VIN_DISCLOSURE) };
  rows.push({ scenario: "B", result: compare(x.id, mine, other.buildRenderLayout(before, x.theme, undefined, x.options)) });
}

const summarize = (scenario: "A" | "B") => {
  const rs = rows.filter((r) => r.scenario === scenario).map((r) => r.result);
  const textChanged = rs.filter((r) => r.text.removedStrings.length || r.text.addedStrings.length || r.text.moved || r.text.disclosureLines);
  const strings = (pick: (r: Compared) => string[]) => {
    const m = new Map<string, number>();
    for (const r of rs) for (const s of pick(r)) m.set(s, (m.get(s) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([s, n]) => `${n}x ${s}`);
  };
  return {
    renders: rs.length,
    identical: rs.length - textChanged.length - rs.filter((r) => r.nonText.removed || r.nonText.added).filter((r) => !textChanged.includes(r)).length,
    nonTextChanged: rs.filter((r) => r.nonText.removed || r.nonText.added).map((r) => ({ id: r.id, ...r.nonText })),
    pageOrFitChanged: rs.filter((r) => !r.sameGeometry || r.fit[0] !== r.fit[1]).map((r) => ({ id: r.id, page: r.page, otherPage: r.otherPage, fit: r.fit })),
    textChanged: textChanged.length,
    withDisclosureLines: rs.filter((r) => r.text.disclosureLines > 0).length,
    removedStrings: strings((r) => r.text.removedStrings),
    addedStrings: strings((r) => r.text.addedStrings),
    textOnlyMovedRenders: rs.filter((r) => r.text.moved && !r.text.removedStrings.length && !r.text.addedStrings.length).length,
  };
};

const report = { other: otherRoot, skipped, A: summarize("A"), B: summarize("B"), rows };
writeFileSync(outFile, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ skipped: skipped.length, A: { ...report.A, removedStrings: report.A.removedStrings.slice(0, 15), addedStrings: report.A.addedStrings.slice(0, 15) }, B: { ...report.B, removedStrings: report.B.removedStrings.slice(0, 15), addedStrings: report.B.addedStrings.slice(0, 15) } }, null, 2));
