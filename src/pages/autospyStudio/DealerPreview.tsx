import { useRef } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { ArrowLeft, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DealerSite, ExpiredLink, type DealerPage } from "@/components/autospyStudio/editorial/DealerSite";
import { ExecutivePng, MorningPng, PNG_SIZE, VinPng, exportPng, type PngKind } from "@/components/autospyStudio/editorial/PngFrames";
import type { StudioSnapshot } from "@/lib/autospyStudio/types";
import { useStudioStore } from "./studioStore";

export function parseDealerPath(rest: string): { page: DealerPage | "expired" | "png"; vin?: string; rooftopId?: string; png?: PngKind } {
  const p = rest.split("/").filter(Boolean);
  if (p[0] === "png") return { page: "png", png: (p[1] as PngKind) ?? "executive", vin: p[2] };
  if (p[0] === "expired") return { page: "expired" };
  if (p[0] === "vin" && p[2] === "offer") return { page: "offer", vin: p[1], rooftopId: p[3] };
  if (p[0] === "vin") return { page: "vin", vin: p[1] };
  if (p[0] && ["inventory", "map", "morning", "states", "eligibility"].includes(p[0])) return { page: p[0] as DealerPage };
  return { page: "overview" };
}

export function PngPreview({ s, kind, vin, filename }: { s: StudioSnapshot; kind: PngKind; vin?: string; filename: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const cmp = s.comparisons.find((c) => c.vin === vin) ?? s.comparisons[0];
  const { w, h } = PNG_SIZE[kind];
  const scale = 0.5;
  return (
    <div className="flex flex-col items-start gap-4">
      <Button className="h-10 gap-2" onClick={() => ref.current && exportPng(ref.current, filename)}><Download className="h-5 w-5" aria-hidden="true" />Download PNG ({w} x {h})</Button>
      <div data-png-preview className="overflow-hidden rounded-xl border border-adm-border shadow-sm" style={{ width: w * scale, height: h * scale }}>
        <div data-png-preview-scale style={{ transform: `scale(${scale})`, transformOrigin: "top left" }}>
          {kind === "executive" && <ExecutivePng ref={ref} s={s} />}
          {kind === "vin" && <VinPng ref={ref} s={s} cmp={cmp} />}
          {kind === "morning" && <MorningPng ref={ref} s={s} />}
        </div>
      </div>
    </div>
  );
}

export function DealerPreview() {
  const { demoId = "", "*": rest = "" } = useParams();
  const { get, base } = useStudioStore();
  const demo = get(demoId);
  if (!demo?.snapshot || demo.generation.kind !== "ready") return <Navigate to={`${base}/demos/${demoId}/generate`} replace />;
  const s = demo.snapshot;
  const linkBase = `${base}/demos/${demoId}/preview`;
  const r = parseDealerPath(rest);
  const bar = (
    <div className="flex flex-wrap items-center gap-3 bg-[#0B1F3A] px-5 py-2.5 text-[13px] text-white">
      <Link to={`${base}/demos/${demoId}/review`} className="inline-flex items-center gap-1 font-semibold hover:underline"><ArrowLeft className="h-5 w-5" aria-hidden="true" />Review & share</Link>
      <span className="text-white/70">Preview of what the dealer sees. Snapshot {s.id}.</span>
    </div>
  );
  if (r.page === "expired") return <div>{bar}<ExpiredLink /></div>;
  if (r.page === "png") return (
    <div>{bar}<div className="p-6"><PngPreview s={s} kind={r.png ?? "executive"} vin={r.vin} filename={`autospy-${r.png}${r.vin ? `-${r.vin.slice(-4)}` : ""}-${s.id}.png`} /></div></div>
  );
  return <DealerSite snapshot={s} page={r.page} linkBase={linkBase} vin={r.vin} rooftopId={r.rooftopId} banner={bar} />;
}
