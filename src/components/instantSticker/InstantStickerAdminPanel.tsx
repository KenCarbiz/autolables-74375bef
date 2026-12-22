import { useMemo } from "react";
import {
  AdminCard, AdminTable, EmptyState, InlineNote, KeyValueList, StatusChip, Td, Th,
} from "@/components/admin/v2/primitives";
import { VIN_INTELLIGENCE_PORT, type VinIntelligenceReport } from "@/lib/instantSticker/contract";
import { coverageSummary, templateCoverage } from "@/lib/instantSticker/coverage";
import { INSTANT_STICKER_FLAGS, INSTANT_STICKER_FLAG_LABEL, type InstantStickerFlagKey } from "@/lib/instantSticker/flags";
import { FUEL_LABEL, prepareSticker } from "@/lib/instantSticker/prepare";

export interface AdminSample {
  datasetRevision: string;
  rooftops: Array<{ name: string; permitted: boolean }>;
  budget: { monthlyLookups: number; used: number };
  providers: Array<{ name: string; state: "Operational" | "Degraded" | "Down"; checked: string }>;
  /** Reports to draw, so the drawing time shown is measured here rather than written down. */
  reports: VinIntelligenceReport[];
}

const TARGET_SECONDS = 5;

const median = (values: number[]): number | null => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const NotConnected = ({ what }: { what: string }) => (
  <EmptyState compact title="Not connected" detail={`${what} comes from the shared VIN service, which is not connected to AutoLabels yet. Nothing is recorded, so nothing is shown.`} />
);

export default function InstantStickerAdminPanel({ sample }: { sample?: AdminSample }) {
  const coverage = useMemo(() => templateCoverage(), []);
  const summary = useMemo(() => coverageSummary(coverage), [coverage]);
  const drawn = useMemo(() => {
    if (!sample) return null;
    const times = sample.reports
      .map((r) => prepareSticker(r))
      .flatMap((p) => (p.kind === "ready" ? [p.buildMs] : []));
    return { count: times.length, medianMs: median(times) };
  }, [sample]);
  const flags = Object.keys(INSTANT_STICKER_FLAGS) as InstantStickerFlagKey[];

  return (
    <div className="space-y-5">
      {sample && (
        <InlineNote tone="warning" title="Sample data">
          Rooftops, budgets, provider health and revisions on this screen are made up to show the layout. Template coverage is read from the real template registry.
        </InlineNote>
      )}

      <div className="grid gap-5 xl:grid-cols-2">
        <AdminCard title="Activation" description="Both switches ship off. They are shown here, not changed here.">
          <ul className="divide-y divide-adm-border">
            {flags.map((key) => (
              <li key={key} className="flex items-start justify-between gap-4 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="text-[14px] font-semibold leading-[20px] text-adm-ink">{INSTANT_STICKER_FLAG_LABEL[key].label}</p>
                  <p className="text-[13px] leading-[18px] text-adm-muted">{INSTANT_STICKER_FLAG_LABEL[key].detail}</p>
                </div>
                <StatusChip tone={INSTANT_STICKER_FLAGS[key] ? "success" : "neutral"}>{INSTANT_STICKER_FLAGS[key] ? "On" : "Off"}</StatusChip>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-[13px] leading-[18px] text-adm-muted">
            Turning either one on needs the owner's approval and the shared VIN service.
          </p>
        </AdminCard>

        <AdminCard title="Rooftop permissions" description="Which rooftops may build an Instant Sticker.">
          {sample ? (
            <ul className="divide-y divide-adm-border">
              {sample.rooftops.map((r) => (
                <li key={r.name} className="flex items-center justify-between gap-4 py-2.5 first:pt-0 last:pb-0">
                  <span className="text-[14px] leading-[20px] text-adm-ink">{r.name}</span>
                  <StatusChip tone={r.permitted ? "success" : "neutral"}>{r.permitted ? "Permitted" : "Not permitted"}</StatusChip>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState compact title="No rooftop is permitted" detail="Permissions are granted through the shared VIN service once it is connected. Until then every rooftop is refused." />
          )}
        </AdminCard>

        <AdminCard title="Lookup budget" description="Paid VIN lookups allowed each month.">
          {sample ? (
            <KeyValueList
              rows={[
                { label: "Monthly limit", value: <span className="tabular-nums">{sample.budget.monthlyLookups.toLocaleString("en-US")} lookups</span> },
                { label: "Used this month", value: <span className="tabular-nums">{sample.budget.used.toLocaleString("en-US")} lookups</span> },
                { label: "Remaining", value: <span className="tabular-nums">{(sample.budget.monthlyLookups - sample.budget.used).toLocaleString("en-US")} lookups</span> },
              ]}
            />
          ) : <NotConnected what="The lookup budget" />}
        </AdminCard>

        <AdminCard title="Provider health" description="NeoVIN, EPA and NHTSA, as the shared service reports them.">
          {sample ? (
            <ul className="divide-y divide-adm-border">
              {sample.providers.map((p) => (
                <li key={p.name} className="flex items-center justify-between gap-4 py-2.5 first:pt-0 last:pb-0">
                  <span className="min-w-0">
                    <span className="block text-[14px] leading-[20px] text-adm-ink">{p.name}</span>
                    <span className="block text-[12px] leading-[18px] text-adm-muted">Checked {p.checked}</span>
                  </span>
                  <StatusChip tone={p.state === "Operational" ? "success" : p.state === "Degraded" ? "warning" : "danger"}>{p.state}</StatusChip>
                </li>
              ))}
            </ul>
          ) : <NotConnected what="Provider health" />}
        </AdminCard>

        <AdminCard title="Data revisions" description="Which version of the data and of the connection is in use.">
          <KeyValueList
            rows={[
              { label: "Dataset", value: sample ? <span className="font-mono text-[13px]">{sample.datasetRevision}</span> : <span className="text-adm-muted">None, not connected</span> },
              { label: "Connection", value: <span className="font-mono text-[13px]">{VIN_INTELLIGENCE_PORT.name} {VIN_INTELLIGENCE_PORT.version}</span> },
              { label: "Status", value: "Awaiting the shared VIN service contract" },
            ]}
          />
        </AdminCard>

        <AdminCard title="Speed" description={`Target: a sticker on screen in under ${TARGET_SECONDS} seconds from a cold scan, at the median.`}>
          {drawn ? (
            <KeyValueList
              rows={[
                { label: "Sticker drawing", value: drawn.medianMs === null ? <span className="text-adm-muted">Not measured</span> : <span className="tabular-nums">{Math.max(1, Math.round(drawn.medianMs))} ms median over {drawn.count} sample stickers, in this browser</span> },
                { label: "VIN lookup", value: <span className="text-adm-muted">Not measured. The live service is not connected.</span> },
                { label: "Scan to sticker", value: <span className="text-adm-muted">Not measured</span> },
              ]}
            />
          ) : (
            <EmptyState compact title="No lookups recorded" detail="Scan-to-sticker times appear here once live lookups run. None has." />
          )}
        </AdminCard>
      </div>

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
              <tr key={row.key}>
                <Td className="font-semibold">{row.make}</Td>
                <Td>{row.scope}</Td>
                <Td>{row.fuel.map((f) => FUEL_LABEL[f]).join(", ")}</Td>
                <Td><StatusChip tone={row.approved ? "success" : "warning"}>{row.status}</StatusChip></Td>
                <Td className="font-mono text-[12px] text-adm-muted">{row.key}</Td>
              </tr>
            ))}
          </tbody>
        </AdminTable>
      </AdminCard>
    </div>
  );
}
