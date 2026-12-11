import { useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { Check, CircleAlert, Database, FileImage, Images, LayoutTemplate, Loader2, Play, ScanLine, Sunrise, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { buildSnapshot, snapshotProblems } from "@/lib/autospyStudio/snapshot";
import { FIXTURE_AS_OF } from "@/lib/autospyStudio/fixture";
import type { OutputChoice } from "@/lib/autospyStudio/types";
import { useStudioSource } from "../studioSource";
import { useStudioStore, type Demo } from "../studioStore";
import { Panel, StepFooter } from "./ui";
import artwork from "@/components/autospyStudio/editorial/assets/silverado-demo.webp";

const OUTPUT_ICONS = { site: LayoutTemplate, executive: FileImage, vin: Images, morning: Sunrise };

const OUTPUTS: { key: keyof typeof OUTPUT_ICONS; label: string; detail: string; get: (o: OutputChoice) => boolean; set: (o: OutputChoice, v: boolean) => OutputChoice }[] = [
  { key: "site", label: "Private demo site", detail: "Overview, inventory, VIN comparisons, evidence, market map and Morning AutoSpy behind one private link.", get: (o) => o.site, set: (o, v) => ({ ...o, site: v }) },
  { key: "executive", label: "Executive summary image", detail: "PNG, 1200 x 1500.", get: (o) => o.png.executive, set: (o, v) => ({ ...o, png: { ...o.png, executive: v } }) },
  { key: "vin", label: "VIN comparison images", detail: "PNG, 1080 x 1350, one per chosen vehicle.", get: (o) => o.png.vin, set: (o, v) => ({ ...o, png: { ...o.png, vin: v } }) },
  { key: "morning", label: "Morning AutoSpy image", detail: "PNG, 1080 x 1350.", get: (o) => o.png.morning, set: (o, v) => ({ ...o, png: { ...o.png, morning: v } }) },
];
function OutputArtwork({ kind }: { kind: keyof typeof OUTPUT_ICONS }) {
  const site = kind === "site";
  const Icon = OUTPUT_ICONS[kind];
  return (
    <span aria-hidden="true" className={cn("relative isolate flex h-[110px] select-none items-center justify-center overflow-hidden rounded-lg bg-gradient-to-br", kind === "morning" ? "from-[#f3efe6] to-[#dde7dc]" : "from-[#f1f6ff] to-[#dce8fc]")}>
      {!site && <span className="absolute h-[82px] w-[125px] -rotate-[12deg] rounded-lg border border-white bg-[#b4caee] shadow-sm" />}
      <span className={cn("relative flex w-[136px] flex-col overflow-hidden rounded-lg shadow-md", site ? "border-[4px] border-[#162944] bg-white" : "rotate-[4deg] border-2 border-white bg-[#faf7f2]")}>
        <span className={cn("flex h-5 items-center gap-1 px-2", site ? "bg-[#eaf0fa]" : "bg-[#17392b]")}>
          <Icon className={cn("size-3", site ? "text-[#2453a6]" : "text-white")} />
          <span className={cn("h-1 w-10 rounded-full", site ? "bg-[#9fb1ca]" : "bg-white/60")} />
        </span>
        <span className="grid h-[54px] grid-cols-[2fr_3fr] items-center">
          <span className="grid gap-1 px-2">
            <span className="h-1.5 rounded-full bg-[#627594]" />
            <span className="h-1 w-4/5 rounded-full bg-[#aab9cf]" />
            <span className="h-1 w-2/3 rounded-full bg-[#aab9cf]" />
          </span>
          <img src={artwork} alt="" className="block h-full w-full object-contain" />
        </span>
        <span className="mb-1.5 flex justify-between gap-1 px-2">{[0, 1, 2].map((item) => <span key={item} className="h-1 flex-1 rounded-full bg-[#b3c4db]" />)}</span>
      </span>
    </span>
  );
}

export const STAGES = ["Freeze the snapshot", "Rank every chosen VIN", "Lay out dealer pages", "Prepare images"];
const STAGE_ICONS = [Database, ScanLine, LayoutTemplate, FileImage];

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
              const checked = o.get(demo.outputs);
              return (
              <li key={o.key}>
                <label className={cn("flex h-full cursor-pointer flex-col gap-3 rounded-xl border p-4", checked ? "border-adm-primary bg-adm-selected" : "border-adm-border")}>
                  <span className="relative">
                    <OutputArtwork kind={o.key} />
                    <Checkbox className="absolute right-2 top-2 h-5 w-5 bg-white" checked={checked} onCheckedChange={(v) => update(demo.id, { outputs: o.set(demo.outputs, v === true) })} disabled={g.kind === "running"} />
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
          <h3 className="mb-3 text-sm font-semibold">Build activity</h3>
          {g.kind === "running" && (
            <div className="mb-4">
              <progress aria-label="Completed build stages" className="h-2 w-full accent-adm-primary" value={g.step} max={STAGES.length} />
              <p className="mt-1 text-xs text-adm-muted">{g.step} of {STAGES.length} stages completed</p>
            </div>
          )}
          <ol className="flex flex-col gap-2" aria-live="polite">
            {STAGES.map((s, i) => {
              const state = g.kind === "running" ? (i < g.step ? "done" : i === g.step ? "run" : "wait") : g.kind === "ready" || g.kind === "failed" ? (g.kind === "failed" && i === STAGES.length - 1 ? "fail" : "done") : "wait";
              const StageIcon = STAGE_ICONS[i];
              return (
                <li key={s} className={cn("flex items-center gap-3 rounded-lg border border-adm-border px-3 py-2 text-[14px]", state === "run" && "border-adm-primary/30 bg-adm-selected")}>
                  <span className={cn("flex h-7 w-7 items-center justify-center rounded-full", state === "done" && "bg-adm-success-bg text-adm-success", state === "run" && "bg-adm-selected text-adm-primary", state === "fail" && "bg-adm-danger-bg text-adm-danger", state === "wait" && "bg-adm-workspace text-adm-muted")}>
                    {state === "done" ? <Check className="h-5 w-5" aria-hidden="true" /> : state === "run" ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : state === "fail" ? <X className="h-5 w-5" aria-hidden="true" /> : <StageIcon className="size-4" aria-hidden="true" />}
                  </span>
                  <span className={cn(state === "wait" && "text-adm-muted")}>{s}</span>
                </li>
              );
            })}
          </ol>
          {(g.kind === "idle" || g.kind === "ready") && <Button className="mt-5 h-10 w-full" disabled={problems.length > 0} onClick={() => run()}><Play className="mr-2 size-4" aria-hidden="true" />{demo.snapshot ? "Generate again" : "Generate preview"}</Button>}
          {g.kind === "failed" && (
            <div role="alert" className="mt-4 rounded-xl border border-adm-danger/30 bg-adm-danger-bg p-4">
              <p className="flex items-center gap-2 text-[15px] font-semibold text-adm-danger"><CircleAlert className="size-5 shrink-0" aria-hidden="true" />{g.failed.join(", ")} did not render.</p>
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
