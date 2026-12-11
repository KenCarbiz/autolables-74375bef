import { useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { Check, FileImage, Images, LayoutTemplate, Loader2, Sunrise, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { buildSnapshot, snapshotProblems } from "@/lib/autospyStudio/snapshot";
import { FIXTURE_AS_OF } from "@/lib/autospyStudio/fixture";
import type { OutputChoice } from "@/lib/autospyStudio/types";
import { useStudioSource } from "../studioSource";
import { useStudioStore, type Demo } from "../studioStore";
import { Panel, StepFooter } from "./ui";

const OUTPUT_ICONS = { site: LayoutTemplate, executive: FileImage, vin: Images, morning: Sunrise };

const OUTPUTS: { key: keyof typeof OUTPUT_ICONS; label: string; detail: string; get: (o: OutputChoice) => boolean; set: (o: OutputChoice, v: boolean) => OutputChoice }[] = [
  { key: "site", label: "Private demo site", detail: "Overview, inventory, VIN comparisons, evidence, market map and Morning AutoSpy behind one private link.", get: (o) => o.site, set: (o, v) => ({ ...o, site: v }) },
  { key: "executive", label: "Executive summary image", detail: "PNG, 1200 x 1500.", get: (o) => o.png.executive, set: (o, v) => ({ ...o, png: { ...o.png, executive: v } }) },
  { key: "vin", label: "VIN comparison images", detail: "PNG, 1080 x 1350, one per chosen vehicle.", get: (o) => o.png.vin, set: (o, v) => ({ ...o, png: { ...o.png, vin: v } }) },
  { key: "morning", label: "Morning AutoSpy image", detail: "PNG, 1080 x 1350.", get: (o) => o.png.morning, set: (o, v) => ({ ...o, png: { ...o.png, morning: v } }) },
];
export const STAGES = ["Freeze the snapshot", "Rank every chosen VIN", "Lay out dealer pages", "Prepare images"];

export function GenerateStep({ demo }: { demo: Demo }) {
  const src = useStudioSource();
  const { update, base } = useStudioStore();
  const [sp] = useSearchParams();
  const failOnce = useRef(src.failNextGeneration || sp.get("fail") === "1");
  const dealer = demo.dealer!;
  const rivals = src.competitors(dealer).filter((c) => demo.competitorIds.includes(c.id));
  const vehicles = src.vehicles(dealer).filter((v) => demo.vins.includes(v.vin));
  const problems = snapshotProblems({ dealer, competitors: rivals, vehicles, outputs: demo.outputs });
  const g = demo.generation;

  const run = (retryOf?: string[]) => {
    const snapshot = retryOf && demo.snapshot ? demo.snapshot : buildSnapshot({ dealer, competitors: rivals, vehicles, offers: src.offers(), outputs: demo.outputs, createdAt: src.mode === "fixture" ? FIXTURE_AS_OF : new Date().toISOString(), sample: true });
    update(demo.id, { snapshot, generation: { kind: "running", step: 0 } });
    STAGES.forEach((_, i) => {
      window.setTimeout(() => {
        if (i < STAGES.length - 1) { update(demo.id, { snapshot, generation: { kind: "running", step: i + 1 } }); return; }
        if (failOnce.current && !retryOf && demo.outputs.png.morning) {
          failOnce.current = false;
          update(demo.id, { snapshot, generation: { kind: "failed", failed: ["Morning AutoSpy image"] } });
        } else update(demo.id, { snapshot, generation: { kind: "ready" } });
      }, 350 * (i + 1));
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(280px,1fr)]">
        <Panel id="outputs-h" title="Choose demo outputs" description="Choose what the prospect receives. Every output uses the same snapshot.">
          <ul className="grid gap-3 sm:grid-cols-2">
            {OUTPUTS.map((o) => {
              const Icon = OUTPUT_ICONS[o.key];
              const checked = o.get(demo.outputs);
              return (
              <li key={o.key}>
                <label className={cn("flex h-full cursor-pointer flex-col gap-3 rounded-xl border p-4", checked ? "border-adm-primary bg-adm-selected" : "border-adm-border")}>
                  <span className="flex items-start justify-between gap-2">
                    <span className="grid size-11 place-items-center rounded-lg border border-adm-border bg-adm-surface text-adm-primary"><Icon className="size-5" aria-hidden="true" /></span>
                  <Checkbox className="mt-0.5 h-5 w-5" checked={checked} onCheckedChange={(v) => update(demo.id, { outputs: o.set(demo.outputs, v === true) })} disabled={g.kind === "running"} />
                  </span>
                  <span><span className="block text-[15px] font-semibold">{o.label}</span><span className="block text-[13px] text-adm-muted">{o.detail}</span></span>
                </label>
              </li>
              );
            })}
          </ul>
          <p className="mt-3 text-[12px] text-adm-muted">Internal prospect contact is never included in any output.</p>
        </Panel>
        <Panel id="status-h" title="Run summary" description={demo.snapshot ? `Snapshot ${demo.snapshot.id}` : "Review the selections before generating."}>
          <dl className="mb-5 grid grid-cols-2 gap-3 rounded-xl bg-adm-workspace p-4 text-[14px]">
            <div className="col-span-2"><dt className="text-adm-muted">Target rooftop</dt><dd className="font-semibold">{dealer.name}</dd></div>
            <div><dt className="text-adm-muted">Competitors</dt><dd className="font-semibold tabular-nums">{rivals.length}</dd></div>
            <div><dt className="text-adm-muted">New vehicles</dt><dd className="font-semibold tabular-nums">{vehicles.length}</dd></div>
          </dl>
          <ol className="flex flex-col gap-3" aria-live="polite">
            {STAGES.map((s, i) => {
              const state = g.kind === "running" ? (i < g.step ? "done" : i === g.step ? "run" : "wait") : g.kind === "ready" || g.kind === "failed" ? (g.kind === "failed" && i === STAGES.length - 1 ? "fail" : "done") : "wait";
              return (
                <li key={s} className="flex items-center gap-3 text-[14px]">
                  <span className={cn("flex h-7 w-7 items-center justify-center rounded-full", state === "done" && "bg-adm-success-bg text-adm-success", state === "run" && "bg-adm-selected text-adm-primary", state === "fail" && "bg-adm-danger-bg text-adm-danger", state === "wait" && "bg-adm-workspace text-adm-muted")}>
                    {state === "done" ? <Check className="h-5 w-5" aria-hidden="true" /> : state === "run" ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : state === "fail" ? <X className="h-5 w-5" aria-hidden="true" /> : <span className="text-[12px] tabular-nums">{i + 1}</span>}
                  </span>
                  <span className={cn(state === "wait" && "text-adm-muted")}>{s}</span>
                </li>
              );
            })}
          </ol>
          {(g.kind === "idle" || g.kind === "ready") && <Button className="mt-5 h-10 w-full" disabled={problems.length > 0} onClick={() => run()}>{demo.snapshot ? "Generate again" : "Generate preview"}</Button>}
          {g.kind === "failed" && (
            <div role="alert" className="mt-4 rounded-xl border border-adm-danger/30 bg-adm-danger-bg p-4">
              <p className="text-[14px] font-semibold text-adm-danger">{g.failed.join(", ")} did not render.</p>
              <p className="mt-1 text-[13px] text-adm-ink">The snapshot is kept. Retry renders only what failed, from the same snapshot.</p>
              <Button className="mt-3 h-10" onClick={() => run(g.failed)}>Retry failed output</Button>
            </div>
          )}
          {problems.length > 0 && <p className="mt-4 text-[13px] text-adm-danger">Cannot generate: {problems.join(", ").replace(/_/g, " ")}.</p>}
          {g.kind === "ready" && demo.snapshot && <p className="mt-4 text-[13px] text-adm-muted">Fingerprint {demo.snapshot.fingerprint}. Changing any input retires this snapshot.</p>}
        </Panel>
      </div>
      <StepFooter back={`${base}/demos/${demo.id}/vehicles`} next={`${base}/demos/${demo.id}/review`} nextLabel="Review & share" blocked={g.kind === "ready" ? null : "Generate the demo to review it."} />
    </div>
  );
}
