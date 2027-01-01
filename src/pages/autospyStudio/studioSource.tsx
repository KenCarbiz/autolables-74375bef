import { createContext, useContext, type ReactNode } from "react";
import { supabase } from "@/integrations/supabase/client";
import { FIXTURE_COMPETITORS, FIXTURE_DEALERS, FIXTURE_OFFERS, FIXTURE_VEHICLES } from "@/lib/autospyStudio/fixture";
import type { StudioCompetitor, StudioDealer, StudioOffer, StudioSnapshot, StudioVehicle } from "@/lib/autospyStudio/types";
import { parseStudioOnboardingQueue, type StudioOnboardingQueueItem } from "@/lib/autospyStudio/onboardingQueue";
import { isStudioOnboardingResult, validateStudioOnboardingRequest, type StudioOnboardingRequest, type StudioOnboardingResult } from "../../../supabase/functions/autospy-studio/onboardingPolicy.ts";
import {
  dealerSafeSnapshot, decideLinkAccess, linkExpiry, newLinkToken, sha256Hex, type StudioLink,
} from "../../../supabase/functions/autospy-studio/policy.ts";

export type LinkResult = { ok: true; snapshot: StudioSnapshot; onboardingAvailable?: boolean } | { ok: false; status: number; error: string };
export type IssueResult = { ok: true; link: StudioLink; url: string; onboardingAvailable?: boolean } | { ok: false; error: string };

export interface StudioSource {
  mode: "fixture" | "server";
  /** Optional deterministic clock for fixture UI and fixture link policy. */
  now?: () => number;
  /** True only in the design fixture, where a generation failure can be drawn on purpose. */
  failNextGeneration?: boolean;
  dealers: (query: string) => StudioDealer[];
  competitors: (dealer: StudioDealer) => StudioCompetitor[];
  vehicles: (dealer: StudioDealer) => StudioVehicle[];
  offers: () => StudioOffer[];
  saveSnapshot: (s: StudioSnapshot) => Promise<{ ok: true } | { ok: false; error: string }>;
  issueLink: (s: StudioSnapshot, demoId: string, label: string, days: number) => Promise<IssueResult>;
  revokeLink: (id: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  listLinks: (demoId: string) => Promise<StudioLink[]>;
  resolveLink: (token: string) => Promise<LinkResult>;
  requestOnboarding: (request: StudioOnboardingRequest) => Promise<StudioOnboardingResult>;
  listOnboardingRequests: (demoId?: string) => Promise<{ ok: true; requests: StudioOnboardingQueueItem[] } | { ok: false; error: string }>;
  siteBase: string;
}

const search = (q: string) => {
  const t = q.trim().toLowerCase();
  return FIXTURE_DEALERS.filter((d) => !t || `${d.name} ${d.city} ${d.state} ${d.oem}`.toLowerCase().includes(t));
};

/** In-memory Studio for the design fixture. Links go through the same policy the function enforces. */
export function fixtureSource(opts: { siteBase: string; now?: () => number; failNextGeneration?: boolean }): StudioSource {
  const now = opts.now ?? (() => Date.now());
  const snapshots = new Map<string, StudioSnapshot>();
  const links: StudioLink[] = [];
  const requests = new Map<string, { canonical: string; tokenHash: string; demoId: string; item: StudioOnboardingQueueItem }>();
  return {
    mode: "fixture",
    now,
    failNextGeneration: opts.failNextGeneration,
    dealers: search,
    competitors: (d) => FIXTURE_COMPETITORS.filter((c) => c.oem === d.oem),
    vehicles: (d) => FIXTURE_VEHICLES.filter((v) => v.build.make === d.oem),
    offers: () => FIXTURE_OFFERS,
    saveSnapshot: async (s) => { snapshots.set(s.id, s); return { ok: true }; },
    issueLink: async (s, demoId, label, days) => {
      if (!snapshots.has(s.id)) snapshots.set(s.id, s);
      const token = newLinkToken();
      const created = now();
      const link: StudioLink = { id: `lnk-${links.length + 1}`, snapshotId: s.id, demoId, tokenHash: await sha256Hex(token), createdAt: new Date(created).toISOString(), expiresAt: linkExpiry(created, days), revokedAt: null, label };
      links.push(link);
      return { ok: true, link, url: `${opts.siteBase}/${token}`, onboardingAvailable: true };
    },
    revokeLink: async (id) => {
      const l = links.find((x) => x.id === id);
      if (!l) return { ok: false, error: "not_found" };
      l.revokedAt = new Date(now()).toISOString();
      return { ok: true };
    },
    listLinks: async (demoId) => links.filter((l) => l.demoId === demoId).map((l) => ({ ...l })),
    resolveLink: async (token) => {
      const hash = /^[A-Za-z0-9_-]{32,64}$/.test(token) ? await sha256Hex(token) : null;
      const link = links.find((l) => l.tokenHash === hash) ?? null;
      const d = decideLinkAccess({ token, tokenHash: hash, link, snapshotExists: !!link && snapshots.has(link.snapshotId), now: now() });
      if (!d.ok) return { ok: false, status: d.status, error: d.status === 410 ? "link_expired" : "not_found" };
      return { ok: true, snapshot: dealerSafeSnapshot(snapshots.get(d.link.snapshotId) as unknown as Record<string, unknown>) as unknown as StudioSnapshot, onboardingAvailable: true };
    },
    requestOnboarding: async (request) => {
      const validated = validateStudioOnboardingRequest(request);
      if (!validated.ok) return { ok: false, error: "invalid_request", status: 400 };
      const input = validated.value;
      const hash = await sha256Hex(input.token);
      const link = links.find(l => l.tokenHash === hash) ?? null;
      const d = decideLinkAccess({ token: input.token, tokenHash: hash, link, snapshotExists: !!link && snapshots.has(link.snapshotId), now: now() });
      if (!d.ok) return { ok: false, error: "request_unavailable", status: 404 };
      const canonical = JSON.stringify({ linkId: d.link.id, contact: input.contact, consent: true });
      const prior = requests.get(input.commandId);
      if (prior) return prior.canonical === canonical
        ? { ok: true, requestId: prior.item.requestId, state: "verification_pending", replayed: true }
        : { ok: false, error: "command_conflict", status: 409 };
      if ([...requests.values()].filter(r => r.tokenHash === hash).length >= 20) return { ok: false, error: "request_limit", status: 429 };
      const snapshot = snapshots.get(d.link.snapshotId)!;
      const item: StudioOnboardingQueueItem = { requestId: crypto.randomUUID(), submittedAt: new Date(now()).toISOString(), dealerName: snapshot.dealer.name,
        contactName: input.contact.name, email: input.contact.email, role: input.contact.role, sample: snapshot.sample, state: "verification_pending" };
      requests.set(input.commandId, { canonical, tokenHash: hash, demoId: d.link.demoId, item });
      return { ok: true, requestId: item.requestId, state: "verification_pending", replayed: false };
    },
    listOnboardingRequests: async (demoId) => ({ ok: true, requests: [...requests.values()].filter(r => (demoId === undefined || r.demoId === demoId) && Date.parse(r.item.submittedAt) + 30 * 86_400_000 > now()).map(r => ({ ...r.item })).reverse().slice(0, 50) }),
    siteBase: opts.siteBase,
  };
}

async function call<T>(path: string, body: Record<string, unknown>): Promise<{ ok: true; data: T } | { ok: false; error: string; status: number }> {
  const { data, error } = await supabase.functions.invoke(`autospy-studio/${path}`, { body });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    let code = "unavailable";
    let status = 0;
    if (ctx) {
      status = ctx.status;
      try { code = ((await ctx.json()) as { error?: string }).error ?? code; } catch { /* body was not JSON */ }
    }
    return { ok: false, error: code, status };
  }
  return { ok: true, data: data as T };
}

/**
 * The real route. Candidate data is still the labeled sample until a live
 * provider is approved; every write and every prospect link goes through the
 * autospy-studio function, which re-checks the platform role and is off
 * (503 studio_disabled) until it is deployed and switched on.
 */
export function serverSource(siteBase: string): StudioSource {
  return {
    mode: "server",
    dealers: search,
    competitors: (d) => FIXTURE_COMPETITORS.filter((c) => c.oem === d.oem),
    vehicles: (d) => FIXTURE_VEHICLES.filter((v) => v.build.make === d.oem),
    offers: () => FIXTURE_OFFERS,
    saveSnapshot: async (s) => {
      const r = await call<{ id: string }>("snapshot", { snapshot: s });
      return r.ok ? { ok: true } : { ok: false, error: r.error };
    },
    issueLink: async (s, demoId, label, days) => {
      const r = await call<{ link: StudioLink; token: string; onboardingAvailable?: boolean }>("links", { snapshotId: s.id, demoId, label, days });
      return r.ok ? { ok: true, link: r.data.link, url: `${siteBase}/${r.data.token}`, onboardingAvailable: r.data.onboardingAvailable === true } : { ok: false, error: r.error };
    },
    revokeLink: async (id) => {
      const r = await call<unknown>("links/revoke", { id });
      return r.ok ? { ok: true } : { ok: false, error: r.error };
    },
    listLinks: async (demoId) => {
      const r = await call<{ links: StudioLink[] }>("links/list", { demoId });
      return r.ok ? r.data.links : [];
    },
    resolveLink: async (token) => {
      const r = await call<{ snapshot: StudioSnapshot; onboardingAvailable?: boolean }>("site", { token });
      return r.ok ? { ok: true, snapshot: r.data.snapshot, onboardingAvailable: r.data.onboardingAvailable === true } : { ok: false, status: r.status, error: r.error };
    },
    requestOnboarding: async (request) => {
      const r = await call<unknown>("onboarding/request", request as unknown as Record<string, unknown>);
      if (!r.ok) return { ok: false, error: r.error, status: r.status };
      return isStudioOnboardingResult(r.data) ? r.data : { ok: false, error: "outcome_unknown", status: 503 };
    },
    listOnboardingRequests: async (demoId) => {
      const r = await call<{ requests: unknown }>("onboarding/list", { demoId: demoId ?? null });
      if (!r.ok) return { ok: false, error: r.error };
      const requests = parseStudioOnboardingQueue(r.data.requests);
      return requests ? { ok: true, requests } : { ok: false, error: "invalid_response" };
    },
    siteBase,
  };
}

const Ctx = createContext<StudioSource | null>(null);
export const StudioSourceProvider = ({ value, children }: { value: StudioSource; children: ReactNode }) => <Ctx.Provider value={value}>{children}</Ctx.Provider>;
export function useStudioSource(): StudioSource {
  const v = useContext(Ctx);
  if (!v) throw new Error("StudioSourceProvider missing");
  return v;
}
