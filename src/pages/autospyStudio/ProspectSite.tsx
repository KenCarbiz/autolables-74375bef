import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { DealerSite, ExpiredLink } from "@/components/autospyStudio/editorial/DealerSite";
import type { StudioSnapshot } from "@/lib/autospyStudio/types";
import { serverSource, useStudioSource, type StudioSource } from "./studioSource";
import { parseDealerPath } from "./DealerPreview";
import { ProspectOnboarding } from "./ProspectOnboarding";

/** The private prospect site. The server decides access; any refusal draws the same page. */
export function ProspectSiteView({ source, base }: { source: StudioSource; base: string }) {
  const { token = "", "*": rest = "" } = useParams();
  return <ScopedProspectSite key={`${base}/${token}`} source={source} base={base} token={token} rest={rest} />;
}

function ScopedProspectSite({ source, base, token, rest }: { source: StudioSource; base: string; token: string; rest: string }) {
  const [state, setState] = useState<{ kind: "loading" } | { kind: "ok"; s: StudioSnapshot; source: StudioSource; onboardingAvailable: boolean } | { kind: "denied" }>({ kind: "loading" });
  useEffect(() => {
    let live = true;
    setState({ kind: "loading" });
    const timeout = setTimeout(() => { if (live) { live = false; setState({ kind: "denied" }); } }, 15_000);
    source.resolveLink(token).then((r) => { if (live) { clearTimeout(timeout); setState(r.ok ? { kind: "ok", s: r.snapshot, source, onboardingAvailable: r.onboardingAvailable === true } : { kind: "denied" }); } }, () => { if (live) { clearTimeout(timeout); setState({ kind: "denied" }); } });
    return () => { live = false; clearTimeout(timeout); };
  }, [source, token]);
  if (state.kind === "loading" || state.kind === "ok" && state.source !== source) return <div className="min-h-screen bg-[#FAF7F2]" aria-busy="true" />;
  if (state.kind === "denied") return <ExpiredLink />;
  const linkBase = `${base}/${token}`;
  if (rest === "setup") return state.onboardingAvailable
    ? <ProspectOnboarding dealerName={state.s.dealer.name} sample={state.s.sample} backHref={linkBase} submit={input => source.requestOnboarding({ token, ...input })} />
    : <ExpiredLink />;
  const r = parseDealerPath(rest);
  if (r.page === "expired" || r.page === "png") return <ExpiredLink />;
  return <DealerSite snapshot={state.s} page={r.page} linkBase={linkBase} vin={r.vin} rooftopId={r.rooftopId} onboardingHref={state.onboardingAvailable ? `${linkBase}/setup` : undefined} />;
}

export function FixtureProspectSite({ base }: { base: string }) {
  const source = useStudioSource();
  return <ProspectSiteView source={source} base={base} />;
}

export default function ProspectSite() {
  const source = useMemo(() => serverSource(`${window.location.origin}/spy`), []);
  return <ProspectSiteView source={source} base="/spy" />;
}
