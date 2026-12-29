import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { AdminCard, AdminTable, StatusChip, Td, Th } from "@/components/admin/v2/primitives";
import InstantVinConsole from "@/components/admin/instantVin/InstantVinConsole";
import { createFixtureRpc, isFixtureScenario } from "@/components/admin/instantVin/fixture";
import { TEMPLATE_CATALOG } from "@/lib/factorySticker/oem/templateCatalog";
import type { VinIntelligenceReport } from "@/lib/instantSticker/contract";
import { coverageSummary, templateCoverage } from "@/lib/instantSticker/coverage";
import { FUEL_LABEL, prepareSticker } from "@/lib/instantSticker/prepare";
import { servesLabel, type AdminRpc, type RpcError, type Verdict } from "@/lib/instantVinAdmin";

/**
 * Development sample for the fixture route. Only `reports` is read now: the
 * console draws them to measure sticker drawing time in this browser. The
 * rest of the screen comes from the console's own fixture (?state=live,
 * stopped, empty, missing, forbidden or error).
 */
export interface AdminSample {
  datasetRevision: string;
  reports: VinIntelligenceReport[];
}

// The bundled reference manifest, when the reference-data build has produced one.
const MANIFEST: unknown = Object.values(import.meta.glob("/data/reference/manifest.json", { eager: true, import: "default" }))[0] ?? null;

// A catalog template whose trim repeats its model ("Spectre Spectre") reads once.
const SERVES = new Map(TEMPLATE_CATALOG.map((t) => [t.id, servesLabel(t.source)]));

type RpcCall = (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: RpcError | null }>;
const liveRpc: AdminRpc = (fn, args) => (supabase.rpc as unknown as RpcCall).call(supabase, fn, args);

const median = (values: number[]): number | null => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

export default function InstantStickerAdminPanel({ sample, onStatus, manifest = MANIFEST }: { sample?: AdminSample; onStatus?: (v: Verdict | null) => void; manifest?: unknown }) {
  const [params] = useSearchParams();
  const requested = params.get("state");
  const scenario = sample ? (isFixtureScenario(requested) ? requested : "live") : null;
  const rpc = useMemo<AdminRpc>(() => (scenario ? createFixtureRpc(scenario) : liveRpc), [scenario]);
  const coverage = useMemo(() => templateCoverage(), []);
  const summary = useMemo(() => coverageSummary(coverage), [coverage]);
  const drawing = useMemo(() => {
    if (!sample) return null;
    const times = sample.reports.map((r) => prepareSticker(r)).flatMap((p) => (p.kind === "ready" ? [p.buildMs] : []));
    return { count: times.length, medianMs: median(times) };
  }, [sample]);

  return (
    <InstantVinConsole key={scenario ?? "live"} rpc={rpc} fixture={!!scenario} manifest={manifest} drawing={drawing} onStatus={onStatus}>
      <AdminCard
        flush
        title="Template coverage"
        description={`${summary.approved} of ${summary.total} templates are owner-approved, across ${summary.makes} makes. A vehicle outside this list gets no Instant Sticker.`}
        action={
          <div className="hidden flex-wrap justify-end gap-1.5 lg:flex">
            {summary.byFuel.map((f) => <StatusChip key={f.fuel} tone={f.approved ? "info" : "neutral"}>{FUEL_LABEL[f.fuel]} {f.approved}</StatusChip>)}
          </div>
        }
      >
        <AdminTable caption="Template coverage" inset minWidth={760}>
          <thead>
            <tr><Th>Make</Th><Th>Serves</Th><Th>Fuel</Th><Th>Status</Th><Th>Template</Th></tr>
          </thead>
          <tbody>
            {coverage.map((row) => (
              <tr key={row.key} data-testid="ivadmin-coverage-row">
                <Td className="font-semibold">{row.make}</Td>
                <Td>{SERVES.get(row.key) ?? row.scope}</Td>
                <Td>{row.fuel.map((f) => FUEL_LABEL[f]).join(", ")}</Td>
                <Td><StatusChip tone={row.approved ? "success" : "warning"}>{row.status}</StatusChip></Td>
                <Td className="font-mono text-[12px] text-adm-muted">{row.key}</Td>
              </tr>
            ))}
          </tbody>
        </AdminTable>
      </AdminCard>
    </InstantVinConsole>
  );
}
