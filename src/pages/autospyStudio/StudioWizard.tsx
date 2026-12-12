import { Link, Navigate, useParams } from "react-router-dom";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { PageBody, PageHeader } from "@/components/product";
import { SampleBadge } from "@/components/autospyStudio/SampleBadge";
import { STEPS, useStudioStore, type Demo, type StepKey } from "./studioStore";
import { DealerStep } from "./steps/DealerStep";
import { CompetitorStep } from "./steps/CompetitorStep";
import { VehicleStep } from "./steps/VehicleStep";
import { GenerateStep } from "./steps/GenerateStep";
import { ReviewStep } from "./steps/ReviewStep";
import { MIN_COMPETITORS, MAX_COMPETITORS, MIN_VINS, MAX_VINS } from "@/lib/autospyStudio/snapshot";

const STEP_TITLES: Record<StepKey, string> = {
  dealer: "Choose the target dealer",
  competitors: "Select competing dealers",
  vehicles: "Choose vehicles for the demo",
  generate: "Generate the dealer demo",
  review: "Review & share",
};

export function stepDone(d: Demo, key: StepKey): boolean {
  switch (key) {
    case "dealer": return !!d.dealer?.rooftopConfirmed && !!d.dealer?.oemConfirmed;
    case "competitors": return d.competitorIds.length >= MIN_COMPETITORS && d.competitorIds.length <= MAX_COMPETITORS;
    case "vehicles": return d.vins.length >= MIN_VINS && d.vins.length <= MAX_VINS;
    case "generate": return !!d.snapshot && d.generation.kind === "ready";
    case "review": return false;
  }
}

/** A step opens once every step before it is done. */
export const stepOpen = (d: Demo, key: StepKey) => STEPS.slice(0, STEPS.findIndex((s) => s.key === key)).every((s) => stepDone(d, s.key));

export default function StudioWizard() {
  const { demoId = "", step } = useParams();
  const { get, base } = useStudioStore();
  const demo = get(demoId);
  if (!demo) return <PageBody><PageHeader title="Demo not found" description="This demo is not in the library." /><Link className="text-adm-primary underline" to={base}>Back to the demo library</Link></PageBody>;
  const key = (STEPS.find((s) => s.key === step)?.key ?? "dealer") as StepKey;
  if (!stepOpen(demo, key)) {
    const first = STEPS.find((s) => !stepDone(demo, s.key))?.key ?? "dealer";
    return <Navigate to={`${base}/demos/${demo.id}/${first}`} replace />;
  }
  const index = STEPS.findIndex((s) => s.key === key);
  return (
    <PageBody width="wide">
      <PageHeader
        scope={<Link to={base} className="hover:underline">Demo Studio</Link>}
        title={STEP_TITLES[key]}
        description={`Step ${index + 1} of ${STEPS.length}: ${STEPS[index].label}`}
        meta={<SampleBadge />}
      />
      <nav aria-label="Demo steps">
        <ol className="grid grid-cols-5 gap-1 rounded-2xl border border-adm-border bg-adm-surface p-1.5">
          {STEPS.map((s, i) => {
            const open = stepOpen(demo, s.key);
            const done = stepDone(demo, s.key);
            const current = s.key === key;
            const inner = (
              <>
                <span className={cn("flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold tabular-nums", current ? "bg-white text-adm-primary" : done ? "bg-adm-success text-white" : "bg-adm-workspace text-adm-muted")}>
                  {done && !current ? <Check className="h-5 w-5" aria-hidden="true" /> : i + 1}
                </span>
                <span className="hidden truncate md:inline">{s.label}</span>
              </>
            );
            const cls = cn("flex h-11 items-center justify-center gap-2 rounded-xl px-2 text-[14px] font-semibold md:justify-start md:px-3", current ? "bg-[#1253DD] text-white" : open ? "text-adm-ink hover:bg-adm-workspace" : "text-adm-muted");
            return (
              <li key={s.key}>
                {open ? (
                  <Link to={`${base}/demos/${demo.id}/${s.key}`} aria-current={current ? "step" : undefined} aria-label={`${s.label}${done ? ", done" : ""}`} className={cn(cls, "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-adm-primary")}>{inner}</Link>
                ) : (
                  <span className={cls} aria-disabled="true" aria-label={`${s.label}, finish the earlier steps first`}>{inner}</span>
                )}
              </li>
            );
          })}
        </ol>
      </nav>
      {demo.dealer && (
        <dl className="grid grid-cols-2 gap-3 rounded-xl border border-adm-border bg-adm-surface px-4 py-3 sm:grid-cols-[minmax(0,2fr)_1fr_1fr]">
          <div className="col-span-2 sm:col-span-1"><dt className="text-xs text-adm-muted">Target dealer</dt><dd className="font-semibold">{demo.dealer.name}</dd></div>
          <div><dt className="text-xs text-adm-muted">OEM</dt><dd className="font-semibold">{demo.dealer.oem}</dd></div>
          <div><dt className="text-xs text-adm-muted">Location</dt><dd className="font-semibold">{demo.dealer.city}, {demo.dealer.state}</dd></div>
        </dl>
      )}
      {key === "dealer" && <DealerStep demo={demo} />}
      {key === "competitors" && <CompetitorStep demo={demo} />}
      {key === "vehicles" && <VehicleStep demo={demo} />}
      {key === "generate" && <GenerateStep demo={demo} />}
      {key === "review" && <ReviewStep demo={demo} />}
    </PageBody>
  );
}

export const COUNT_RULE = { competitors: `${MIN_COMPETITORS} to ${MAX_COMPETITORS}`, vins: `${MIN_VINS} to ${MAX_VINS}` };
