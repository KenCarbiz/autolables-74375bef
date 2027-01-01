import { createContext, createElement, useContext, useMemo, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { groupPositions, positionVehicle, summarize, type Mode, type Observation, type VehiclePosition } from "@/lib/autospyNational/engine";
import { AS_OF, DEALERS, FEATURES, OBSERVATIONS, POSITIONS, SNAPSHOT, VEHICLES } from "@/lib/autospyNational/fixture";
import { checkedDealer, toEngineInputs, type NationalSnapshotResponse } from "@/lib/autospyNational/live";
import { useAutospyQuery, useAutospyScope } from "@/hooks/useAutospyCapabilities";
import { NationalSourceContext, type NationalSource } from "@/components/autospyNational/source";
export type { NationalSource };

export const BASE = "/autospy-national-preview";
export const DEMO_BASE = "/autospy-national-demo";
export type PreviewState = "complete" | "partial" | "stale" | "empty" | "loading" | "error";
export type Snapshot = typeof SNAPSHOT;
export interface Feature { key: string; label: string; icon: string }

const LiveContext = createContext<PreviewData | null>(null);
export const useNationalSource = () => useContext(NationalSourceContext);

const FAILED_DEALERS = ["D", "E"];
const EMPTY_SNAPSHOT: Snapshot = { ...SNAPSHOT, revision: 0, sourceCoverage: { checked: 0, approved: 0 }, qualityState: "stale" };

export interface SourceRow { id: string; name: string; distanceMiles: number | null; status: string | null; reason: string | null; completedAt: string | null; checked: boolean }

interface PreviewData {
  positions: VehiclePosition[];
  /** Competitor offer rows in the snapshot, one per observation (not per comparison). */
  offers: Observation[];
  /** Approved competitors with their latest collection result (live only). */
  sources: SourceRow[];
  snapshot: Snapshot;
  failed: string[];
  dealerName: (id: string) => string;
  features: Feature[];
  state: PreviewState;
  notices: string[];
}

function useDemoData(state: PreviewState): PreviewData {
  return useMemo(() => {
    const dealerName = (id: string) => DEALERS.find((d) => d.id === id)?.name ?? "Unknown dealer";
    const base = { dealerName, features: FEATURES, state, notices: [] as string[], offers: OBSERVATIONS as Observation[], sources: [] as SourceRow[] };
    if (state === "empty") {
      return { ...base, positions: [], snapshot: { ...SNAPSHOT, sourceCoverage: { checked: 5, approved: 5 }, qualityState: "complete" as const }, failed: [] as string[] };
    }
    if (state === "partial") {
      const obs = OBSERVATIONS.filter((o) => !FAILED_DEALERS.includes(o.dealerId));
      return {
        ...base,
        positions: VEHICLES.map((v) => positionVehicle(v, obs, DEALERS, AS_OF)),
        snapshot: { ...SNAPSHOT, revision: 1, sourceCoverage: { checked: 3, approved: 5 }, qualityState: "partial" as const },
        failed: FAILED_DEALERS,
      };
    }
    if (state === "stale") return { ...base, positions: POSITIONS, snapshot: { ...SNAPSHOT, qualityState: "stale" as const }, failed: [] as string[] };
    return { ...base, positions: POSITIONS, snapshot: SNAPSHOT, failed: [] as string[] };
  }, [state]);
}

// The live read runs only under the live provider, so the demo never needs a
// signed-in session and never touches the function.
function LiveDataProvider({ children }: { children: ReactNode }) {
  const value = useLiveData(true);
  return createElement(LiveContext.Provider, { value }, children);
}

export const NationalSourceProvider = ({ source, children }: { source: NationalSource; children: ReactNode }) =>
  createElement(NationalSourceContext.Provider, { value: source }, source === "live" ? createElement(LiveDataProvider, null, children) : children);

function useLiveData(enabled: boolean): PreviewData {
  const { rooftopId } = useAutospyScope();
  const q = useAutospyQuery<NationalSnapshotResponse>("national_snapshot", {}, enabled && !!rooftopId);
  return useMemo(() => {
    const none = { positions: [], offers: [] as Observation[], sources: [] as SourceRow[], snapshot: EMPTY_SNAPSHOT, failed: [] as string[], dealerName: () => "Unknown dealer", features: [] as Feature[], notices: [] as string[] };
    if (enabled && !rooftopId) return { ...none, state: "empty" as const, notices: ["Choose a rooftop to load its market snapshot."] };
    if (!enabled || q.isLoading) return { ...none, state: "loading" as const };
    if (q.error || !q.data) return { ...none, state: "error" as const };
    const live = toEngineInputs(q.data);
    const names = new Map(live.dealers.map((d) => [d.id, d.name]));
    const keys = [...new Set(live.vehicles.flatMap((v) => Object.keys(v.equipment)).filter((k) => k !== "factory_options"))].sort();
    const notices: string[] = [];
    if (live.unpriced) notices.push(`${live.unpriced} vehicle${live.unpriced === 1 ? "" : "s"} left out: no verified advertised price.`);
    if (live.unidentified) notices.push(`${live.unidentified} vehicle${live.unidentified === 1 ? "" : "s"} left out: year, model or trim not known.`);
    const snapshot: Snapshot = {
      ...EMPTY_SNAPSHOT,
      id: `LIVE-${live.asOf.slice(0, 10)}`,
      revision: 1,
      rooftopId: q.data.snapshot.rooftopId,
      rooftopName: live.rooftopName ?? "Your rooftop",
      businessDate: live.asOf.slice(0, 10),
      asOf: live.asOf,
      runId: "live",
      sourceCoverage: { checked: live.checked, approved: live.approved },
      qualityState: live.quality === "complete" ? "complete" : live.quality === "partial" ? "partial" : "stale",
    };
    const positions = live.quality === "empty" ? [] : live.vehicles.map((v) => positionVehicle(v, live.observations, live.dealers, live.asOf));
    const state: PreviewState = live.quality === "empty" ? "empty" : live.quality;
    const seen = new Set<string>();
    const offers = live.observations.filter((o) => !seen.has(o.id) && !!seen.add(o.id));
    const sources: SourceRow[] = q.data.dealers.map((d) => ({ id: d.id, name: d.name, distanceMiles: d.distanceMiles, status: d.lastRun?.status ?? null, reason: d.lastRun?.reason ?? null, completedAt: d.lastRun?.completedAt ?? null, checked: checkedDealer(d, live.asOf) }));
    return {
      positions, offers, sources, snapshot, failed: live.failed, notices, state,
      dealerName: (id: string) => names.get(id) ?? "Unknown dealer",
      features: keys.map((k) => ({ key: k, label: k, icon: "option" })),
    };
  }, [enabled, rooftopId, q.isLoading, q.error, q.data]);
}

export function usePreview() {
  const source = useNationalSource();
  const [params, setParams] = useSearchParams();
  const requested = (params.get("state") as PreviewState) || "complete";
  const mode: Mode = params.get("mode") === "discount" ? "discount" : "price";
  const demo = useDemoData(requested);
  const live = useContext(LiveContext);
  const data = source === "live" && live ? live : demo;
  const base = source === "live" ? BASE : DEMO_BASE;
  const groups = useMemo(() => groupPositions(data.positions, mode), [data.positions, mode]);
  const summary = useMemo(() => summarize(data.positions, mode), [data.positions, mode]);
  const keep = (path: string, extra: Record<string, string> = {}) => {
    const q = new URLSearchParams();
    if (source === "demo" && requested !== "complete") q.set("state", requested);
    if (mode !== "price") q.set("mode", mode);
    for (const [k, v] of Object.entries(extra)) q.set(k, v);
    const s = q.toString();
    return `${base}${path}${s ? `?${s}` : ""}`;
  };
  const setMode = (m: Mode) => {
    const next = new URLSearchParams(params);
    if (m === "price") next.delete("mode");
    else next.set("mode", m);
    setParams(next, { replace: true });
  };
  return { source, mode, setMode, ...data, groups, summary, keep, params };
}

export const MODE_LABEL: Record<Mode, { short: string; long: string; help: string }> = {
  price: {
    short: "Comparable price",
    long: "Comparable price advantage vs. lowest qualifying competitor",
    help: "Lowest qualifying competitor comparable price minus ours. Comparable price adds mandatory dealer charges not already included and removes ineligible conditional rebates. Positive means we are lower.",
  },
  discount: {
    short: "Discount depth",
    long: "Discount difference vs. deepest qualifying competitor",
    help: "Our advertised discount from verified MSRP minus the deepest qualifying competitor discount. A deeper discount does not guarantee a lower price when MSRPs differ.",
  },
};
