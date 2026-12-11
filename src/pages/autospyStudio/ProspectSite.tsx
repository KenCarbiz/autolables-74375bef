import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { DealerSite, ExpiredLink } from "@/components/autospyStudio/editorial/DealerSite";
import type { StudioSnapshot } from "@/lib/autospyStudio/types";
import { serverSource, useStudioSource, type StudioSource } from "./studioSource";
import { parseDealerPath } from "./DealerPreview";

/** The private prospect site. The server decides access; any refusal draws the same page. */
export function ProspectSiteView({ source, base }: { source: StudioSource; base: string }) {
  const { token = "", "*": rest = "" } = useParams();
  const [state, setState] = useState<{ kind: "loading" } | { kind: "ok"; s: StudioSnapshot } | { kind: "denied" }>({ kind: "loading" });
  useEffect(() => {
    let live = true;
    source.resolveLink(token).then((r) => { if (live) setState(r.ok ? { kind: "ok", s: r.snapshot } : { kind: "denied" }); });
    return () => { live = false; };
  }, [source, token]);
  if (state.kind === "loading") return <div className="min-h-screen bg-[#FAF7F2]" aria-busy="true" />;
  if (state.kind === "denied") return <ExpiredLink />;
  const r = parseDealerPath(rest);
  if (r.page === "expired" || r.page === "png") return <ExpiredLink />;
  return <DealerSite snapshot={state.s} page={r.page} linkBase={`${base}/${token}`} vin={r.vin} rooftopId={r.rooftopId} />;
}

export function FixtureProspectSite({ base }: { base: string }) {
  const source = useStudioSource();
  return <ProspectSiteView source={source} base={base} />;
}

export default function ProspectSite() {
  const source = useMemo(() => serverSource(`${window.location.origin}/spy`), []);
  return <ProspectSiteView source={source} base="/spy" />;
}
