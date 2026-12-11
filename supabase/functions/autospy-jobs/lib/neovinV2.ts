// GENERATED — do not edit.
// Mirror of src/lib/autospy/neovinV2.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import type { BuildEvidence } from "./intelligenceV2.ts";
import type { AutospyTransport } from "./provider.ts";

export type DecodeResult = { kind: "verified"; evidence: BuildEvidence } | { kind: "unverified" | "rate_limited" | "failed"; reason: string };
export type CertifiedDecoder = {
  // Deployment must supply a parser certified against the licensed response.
  parse(body: unknown): BuildEvidence | null;
  contractCertified: boolean;
};
const validVin = (vin: string) => /^[A-HJ-NPR-Z0-9]{17}$/.test(vin);
export async function enrichFactoryBuild(
  vin: string, transport: AutospyTransport, decoder: CertifiedDecoder,
  reserve: () => Promise<boolean>,
): Promise<DecodeResult> {
  if (!validVin(vin)) return {kind:"unverified",reason:"invalid_vin"};
  if (decoder.contractCertified !== true) return {kind:"unverified",reason:"uncertified_contract"};
  try {
    if (await reserve() !== true) return {kind:"unverified",reason:"budget_denied"};
    const response = await transport.get("/v2/decode/car/neovin/"+vin+"/specs",{});
    if (response.status === 429) return {kind:"rate_limited",reason:"provider_rate_limit"};
    if (response.status < 200 || response.status >= 300) return {kind:"failed",reason:"provider_error"};
    const e = decoder.parse(response.body);
    if (!e || e.vin !== vin || e.verified !== true || e.optionsComplete !== true ||
      !e.version?.trim() || !e.buildCode?.trim() || !Array.isArray(e.optionCodes) ||
      !e.optionCodes.every(c => typeof c === "string" && !!c.trim())) {
      return {kind:"unverified",reason:"incomplete_or_mismatched_build"};
    }
    return {kind:"verified",evidence:{...e,optionCodes:[...e.optionCodes]}};
  } catch { return {kind:"failed",reason:"decode_failed"}; }
}
// Prioritize unique missing VINs only, never refresh verified evidence merely
// because a price changed. Caller owns licensed cache policy and authorization.
export function planEnrichment(vins: readonly string[], alreadyVerified: ReadonlySet<string>, limit: number): string[] {
  if (!Number.isSafeInteger(limit) || limit < 0) throw new Error("invalid_decode_limit");
  return [...new Set(vins)].filter(v=>validVin(v)&&!alreadyVerified.has(v)).slice(0,limit);
}
