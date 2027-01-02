import { resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

// Nothing type-checks an edge function before it is deployed, so a name that
// is used but never declared fails only when that line runs. fetchComps
// catches everything and returns null, which is how a reference to
// `sampleRows` outlived its declaration: the comparable search was made, the
// mapping threw, and the function reported no comparables for every vehicle.
// This compiles the function the way an editor would and fails on any name
// the compiler cannot find.

const ENTRY = resolve("supabase/functions/vehicle-enrich/index.ts");
const STUB = resolve("supabase/functions/vehicle-enrich/__deno_globals__.d.ts");

// "Cannot find name", with and without a suggestion, and the shorthand-property form.
const UNDECLARED = new Set([2304, 2552, 18004]);

function undeclaredNames(entry: string): string[] {
  const host = ts.createCompilerHost({});
  const fileExists = host.fileExists.bind(host);
  const readFile = host.readFile.bind(host);
  host.fileExists = (f) => f === STUB || fileExists(f);
  host.readFile = (f) => (f === STUB ? "declare const Deno: { env: { get(name: string): string | undefined } };\n" : readFile(f));
  const program = ts.createProgram([entry, STUB], {
    noEmit: true, allowImportingTsExtensions: true, skipLibCheck: true,
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ["lib.es2022.d.ts", "lib.dom.d.ts"], types: [], strict: false,
  }, host);
  const source = program.getSourceFile(entry);
  if (!source) throw new Error(`not compiled: ${entry}`);
  return program.getSemanticDiagnostics(source)
    .filter((d) => UNDECLARED.has(d.code))
    .map((d) => {
      const { line } = source.getLineAndCharacterOfPosition(d.start ?? 0);
      return `${line + 1}: ${ts.flattenDiagnosticMessageText(d.messageText, " ")}`;
    });
}

describe("vehicle-enrich references", () => {
  it("uses no name it does not declare or import", () => {
    expect(undeclaredNames(ENTRY)).toEqual([]);
  });

  it("would have reported the missing comparable sample", () => {
    const host = ts.createCompilerHost({});
    const probe = resolve("supabase/functions/vehicle-enrich/__probe__.ts");
    const fileExists = host.fileExists.bind(host);
    const readFile = host.readFile.bind(host);
    host.fileExists = (f) => f === probe || fileExists(f);
    host.readFile = (f) => (f === probe ? "export const comparables = sampleRows.map((l: unknown) => l);\n" : readFile(f));
    const program = ts.createProgram([probe], { noEmit: true, skipLibCheck: true, lib: ["lib.es2022.d.ts"], types: [] }, host);
    const codes = program.getSemanticDiagnostics(program.getSourceFile(probe)).map((d) => d.code);
    expect(codes.some((c) => UNDECLARED.has(c))).toBe(true);
  });
});
