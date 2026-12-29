import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { groupPositions, positionVehicle, summarize, type Mode } from "@/lib/autospyNational/engine";
import { AS_OF, DEALERS, OBSERVATIONS, POSITIONS, SNAPSHOT, VEHICLES } from "@/lib/autospyNational/fixture";

export const BASE = "/autospy-national-preview";
export type PreviewState = "complete" | "partial" | "stale" | "empty" | "loading";

const FAILED_DEALERS = ["D", "E"];

export function usePreview() {
  const [params, setParams] = useSearchParams();
  const state = (params.get("state") as PreviewState) || "complete";
  const mode: Mode = params.get("mode") === "discount" ? "discount" : "price";
  const data = useMemo(() => {
    if (state === "empty") {
      return { positions: [], snapshot: { ...SNAPSHOT, sourceCoverage: { checked: 5, approved: 5 }, qualityState: "complete" as const }, failed: [] as string[] };
    }
    if (state === "partial") {
      const obs = OBSERVATIONS.filter((o) => !FAILED_DEALERS.includes(o.dealerId));
      return {
        positions: VEHICLES.map((v) => positionVehicle(v, obs, DEALERS, AS_OF)),
        snapshot: { ...SNAPSHOT, revision: 1, sourceCoverage: { checked: 3, approved: 5 }, qualityState: "partial" as const },
        failed: FAILED_DEALERS,
      };
    }
    if (state === "stale") {
      return {
        positions: POSITIONS,
        snapshot: { ...SNAPSHOT, qualityState: "stale" as const },
        failed: [] as string[],
      };
    }
    return { positions: POSITIONS, snapshot: SNAPSHOT, failed: [] as string[] };
  }, [state]);
  const groups = useMemo(() => groupPositions(data.positions, mode), [data.positions, mode]);
  const summary = useMemo(() => summarize(data.positions, mode), [data.positions, mode]);
  const keep = (path: string, extra: Record<string, string> = {}) => {
    const q = new URLSearchParams();
    if (state !== "complete") q.set("state", state);
    if (mode !== "price") q.set("mode", mode);
    for (const [k, v] of Object.entries(extra)) q.set(k, v);
    const s = q.toString();
    return `${BASE}${path}${s ? `?${s}` : ""}`;
  };
  const setMode = (m: Mode) => {
    const next = new URLSearchParams(params);
    if (m === "price") next.delete("mode");
    else next.set("mode", m);
    setParams(next, { replace: true });
  };
  return { state, mode, setMode, ...data, groups, summary, keep, params };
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
