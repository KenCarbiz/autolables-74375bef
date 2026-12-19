import { useEffect, useState } from "react";
import { PlayCircle, ExternalLink } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Section } from "@/components/passport/PassportSlideOver";
import { MPI_KIND_LABEL, type MpiChapterKind } from "@/lib/intelligence/autofilmMpiContract";

// The dealer's AutoFilm service-inspection video, shown inside the existing
// Ownership Timeline drawer. The server returns a video only when the dealer
// turned it on, AutoFilm approved it for public view, it is not expired or
// withdrawn, and it was recorded in this vehicle's current stay. Nothing is
// rendered otherwise: no placeholder, no "pending".

export interface PublicMpi {
  watchUrl: string;
  recordedAt: string;
  showCaptions: boolean;
  chapters: Array<{ id: string; title: string; startSeconds: number; kind: MpiChapterKind; completedAt: string | null }>;
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const TONE: Record<MpiChapterKind, string> = {
  inspection_finding: "border-slate-200 bg-slate-50 text-slate-700",
  recommended_work: "border-amber-200 bg-amber-50 text-amber-800",
  completed_repair: "border-emerald-200 bg-emerald-50/70 text-emerald-800",
};

export default function PassportServiceInspectionVideo({ slug, dealerName }: { slug: string | null | undefined; dealerName: string }) {
  const [mpi, setMpi] = useState<PublicMpi | null>(null);
  useEffect(() => {
    if (!slug) return;
    let live = true;
    void (supabase as unknown as { rpc: (f: string, a: unknown) => Promise<{ data: unknown; error: unknown }> })
      .rpc("autofilm_mpi_public", { p_slug: slug })
      .then(({ data, error }) => { if (live && !error && data && typeof data === "object") setMpi(data as PublicMpi); });
    return () => { live = false; };
  }, [slug]);
  if (!mpi || !/^https:\/\//.test(mpi.watchUrl)) return null;
  return (
    <Section title="Service inspection video" sub={`Recorded by ${dealerName} service on ${new Date(mpi.recordedAt).toLocaleDateString()}.`}>
      <ol className="space-y-2">
        {mpi.chapters.map((c) => (
          <li key={c.id} className="flex items-start gap-3 text-[13px] text-[#0F172A]">
            <span className="w-11 shrink-0 tabular-nums text-[#64748B]">{clock(c.startSeconds)}</span>
            <span className="min-w-0 flex-1">{c.title}{c.completedAt ? <span className="block text-[12px] text-[#64748B]">Completed {new Date(c.completedAt).toLocaleDateString()}</span> : null}</span>
            <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${TONE[c.kind]}`}>{MPI_KIND_LABEL[c.kind]}</span>
          </li>
        ))}
      </ol>
      <a href={mpi.watchUrl} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-2 text-[13px] font-semibold text-[#2563EB] hover:underline">
        <PlayCircle className="w-5 h-5" /> Watch the inspection{mpi.showCaptions ? " (captions available)" : ""} <ExternalLink className="w-3.5 h-3.5" />
      </a>
    </Section>
  );
}
