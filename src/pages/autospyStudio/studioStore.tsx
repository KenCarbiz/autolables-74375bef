import { validRadius } from "@/lib/autospy/directory";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { DEFAULT_COMPETITOR_IDS, DEFAULT_VINS, FIXTURE_DEALERS } from "@/lib/autospyStudio/fixture";
import type { OutputChoice, StudioDealer, StudioSnapshot } from "@/lib/autospyStudio/types";

export type GenerationState = { kind: "idle" } | { kind: "running"; step: number } | { kind: "failed"; failed: string[] } | { kind: "ready" };

export interface Demo {
  id: string;
  dealer: StudioDealer | null;
  competitorIds: string[];
  vins: string[];
  radiusMiles: number;
  outputs: OutputChoice;
  snapshot: StudioSnapshot | null;
  generation: GenerationState;
  updatedAt: string;
}

export const DEFAULT_OUTPUTS: OutputChoice = { png: { executive: true, vin: true, morning: true }, site: true };

const seed = (): Record<string, Demo> => ({
  "demo-scranton-norwich": {
    id: "demo-scranton-norwich",
    dealer: { ...FIXTURE_DEALERS[0] },
    competitorIds: [...DEFAULT_COMPETITOR_IDS],
    vins: [...DEFAULT_VINS],
    radiusMiles: 30,
    outputs: DEFAULT_OUTPUTS,
    snapshot: null,
    generation: { kind: "idle" },
    updatedAt: "2026-12-11T12:00:00Z",
  },
});

interface Store {
  demos: Demo[];
  get: (id: string) => Demo | undefined;
  update: (id: string, patch: Partial<Demo> | ((d: Demo) => Partial<Demo>)) => void;
  create: () => string;
  base: string;
}

const Ctx = createContext<Store | null>(null);

export function StudioStoreProvider({ base, initial, children }: { base: string; initial?: Record<string, Demo>; children: ReactNode }) {
  const [demos, setDemos] = useState<Record<string, Demo>>(() => initial ?? seed());
  const update = useCallback((id: string, patch: Partial<Demo> | ((d: Demo) => Partial<Demo>)) => {
    setDemos((all) => {
      const cur = all[id];
      if (!cur) return all;
      const p = typeof patch === "function" ? patch(cur) : patch;
      if ("radiusMiles" in p && validRadius(p.radiusMiles) === null) return all;
      // Any change to the inputs retires the snapshot: a preview or export
      // must never show a selection it was not generated from.
      const inputsChanged = ["dealer", "competitorIds", "vins", "outputs"].some((k) => k in p);
      return { ...all, [id]: { ...cur, ...p, ...(inputsChanged && !("snapshot" in p) ? { snapshot: null, generation: { kind: "idle" as const } } : {}), updatedAt: new Date().toISOString() } };
    });
  }, []);
  const create = useCallback(() => {
    const id = `demo-${Math.random().toString(36).slice(2, 10)}`;
    setDemos((all) => ({ ...all, [id]: { id, dealer: null, competitorIds: [], vins: [], radiusMiles: 30, outputs: DEFAULT_OUTPUTS, snapshot: null, generation: { kind: "idle" }, updatedAt: new Date().toISOString() } }));
    return id;
  }, []);
  const value = useMemo<Store>(() => ({ demos: Object.values(demos), get: (id) => demos[id], update, create, base }), [demos, update, create, base]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useStudioStore(): Store {
  const v = useContext(Ctx);
  if (!v) throw new Error("StudioStoreProvider missing");
  return v;
}

export const STEPS = [
  { key: "dealer", label: "Target dealer" },
  { key: "competitors", label: "Competitors" },
  { key: "vehicles", label: "Vehicles" },
  { key: "generate", label: "Generate" },
  { key: "review", label: "Review & share" },
] as const;
export type StepKey = (typeof STEPS)[number]["key"];
