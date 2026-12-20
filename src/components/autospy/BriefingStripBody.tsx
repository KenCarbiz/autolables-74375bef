import { Link } from "react-router-dom";
import type { ReportCoverage } from "@/lib/autospy/contracts";
import { useAutospyQuery } from "@/hooks/useAutospyCapabilities";
import { SpyIcon, SpyWordmark } from "./NativeAsset";
import { COVERAGE_LABEL } from "./ui";

interface Ov { lastReport: { id: string; version: number; localDate: string; coverage: ReportCoverage; eventCount: number; impactCount: number } | null }

export default function BriefingStripBody() {
  const q = useAutospyQuery<Ov>("overview");
  const r = q.data?.lastReport;
  if (!r) return null;
  return (
    <Link to={`/autospy/reports/${encodeURIComponent(r.id)}?v=${r.version}`} data-testid="autospy-briefing-strip"
      className="flex flex-wrap items-center gap-3 rounded-md border border-adm-border bg-adm-surface px-4 py-3 hover:bg-adm-workspace focus-visible:outline focus-visible:outline-2 focus-visible:outline-adm-primary">
      <SpyIcon name="sunrise" size={24} />
      <SpyWordmark size="128x28" />
      <span className="min-w-0 flex-1 text-[14px] leading-[20px]">
        <span className="font-semibold">Morning briefing:</span> {r.eventCount} competitor price change{r.eventCount === 1 ? "" : "s"}, {r.impactCount} of your vehicles affected
      </span>
      <span className={`rounded px-2 py-0.5 text-[12px] font-semibold ${r.coverage === "complete" ? "bg-adm-success-bg text-adm-success" : "bg-adm-warning-bg text-[#7A3E00]"}`}>{COVERAGE_LABEL[r.coverage]}</span>
      <SpyIcon name="chevron-right" size={20} />
    </Link>
  );
}
