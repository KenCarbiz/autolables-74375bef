import AutospyFinancialControl from "./AutospyFinancialControl";
import AutospyOperations from "./AutospyOperations";
import AutospyExpensePlanner from "./AutospyExpensePlanner";
import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AutospyError, useAutospyCall } from "@/hooks/useAutospyCapabilities";
import { fmtDateTime } from "@/components/autospy/ui";

// Platform operator console for AutoSpy territories and plan offers. The
// server answers every operator_* op with 404 unless the caller holds the
// platform admin role. Exclusivity, holds and acceptance are enforced in the
// database; this screen only asks. It never grants an entitlement: only
// verified billing does that.

interface Territory { id: string; oem: string; name: string; boundary_version: number; status: string; quote_note: string | null; term_note: string | null; zips: string[] }
interface Allocation { id: string; territory_id: string; oem: string; tenant_id: string; rooftop_ids: string[]; status: string; hold_expires_at: string | null; effective_at: string | null; expires_at: string | null; contract_ref: string | null; tenants?: { name: string } | null }
interface Offer { id: string; tenant_id: string; rooftop_id: string; oem: string; standard_note: string | null; premium_note: string | null; premium_offered: boolean; expires_at: string; tenants?: { name: string } | null }
interface Req { id: string; tenant_id: string; rooftop_id: string; oem: string; plan: string; status: string; created_at: string; tenants?: { name: string } | null }

const ERR: Record<string, string> = {
  territory_conflict: "Another hold or agreement already claims one of these ZIP codes.",
  existing_subscriber_conflict: "An existing subscriber for this OEM is inside the territory. Resolve that first; customers are never displaced automatically.",
  premium_entitlement_missing: "Every covered store needs a paid AutoSpy Exclusive entitlement from billing before acceptance.",
  hold_expired: "The hold has expired. Place a new hold.",
  wrong_state: "That step does not apply in the current state.",
  territory_not_published: "Publish the territory first.",
  contract_ref_required: "Enter the signed agreement reference.",
  term_invalid: "The end must be after the start.",
  hold_hours_invalid: "Hold length must be 1 to 720 hours.",
  zips_invalid: "Enter 1 to 400 five-digit ZIP codes.",
  territory_in_use: "A hold or agreement uses this territory.",
  scope_required: "Tenant id, store id and OEM are required.",
  valid_days_invalid: "Offer length must be 1 to 90 days.",
};

const INPUT = "min-h-[40px] rounded-lg border border-adm-border bg-adm-surface px-3 text-[14px]";
const BTN = "inline-flex min-h-[36px] items-center rounded-lg border border-adm-border px-3 text-[13px] font-semibold hover:bg-adm-workspace disabled:opacity-50";
const PRIMARY = "inline-flex min-h-[40px] items-center rounded-lg bg-adm-primary px-4 text-[14px] font-semibold text-white hover:bg-adm-primary-hover disabled:opacity-50";

function Panel({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="rounded-xl border border-adm-border bg-adm-surface p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><h2 className="text-[18px] font-bold">{title}</h2>{action}</div>
      {children}
    </section>
  );
}

export default function PlatformAutospy() {
  const call = useAutospyCall();
  const qc = useQueryClient();
  const terr = useQuery({ queryKey: ["autospy", "operator_territories_list"], queryFn: () => call<{ territories: Territory[]; allocations: Allocation[] }>("operator_territories_list"), retry: false });
  const offers = useQuery({ queryKey: ["autospy", "operator_offers_list"], queryFn: () => call<{ offers: Offer[]; requests: Req[] }>("operator_offers_list"), retry: false });
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (op: string, body: Record<string, unknown>, done: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await call(op, body);
      setMsg({ tone: "ok", text: done });
      qc.invalidateQueries({ queryKey: ["autospy", "operator_territories_list"] });
      qc.invalidateQueries({ queryKey: ["autospy", "operator_offers_list"] });
    } catch (e) {
      const code = e instanceof AutospyError ? e.code : "request_failed";
      setMsg({ tone: "err", text: ERR[code] ?? `Not done (${code}).` });
    } finally {
      setBusy(false);
    }
  };

  const [draft, setDraft] = useState({ oem: "", name: "", zips: "", quoteNote: "", termNote: "" });
  const [offer, setOffer] = useState({ tenantId: "", rooftopId: "", oem: "", standardNote: "", premiumNote: "", premiumOffered: false, validDays: "30" });
  const [accept, setAccept] = useState<Record<string, { contractRef: string; effectiveAt: string; expiresAt: string }>>({});
  const names = new Map((terr.data?.territories ?? []).map((t) => [t.id, `${t.oem} · ${t.name} v${t.boundary_version}`]));

  if (terr.error && (terr.error as AutospyError).status === 404) return <p className="text-[14px] text-adm-muted">AutoSpy operations are available to platform operators only.</p>;

  return (
    <div className="flex flex-col gap-4">
      {msg && <p role="status" className={`rounded-lg px-4 py-3 text-[14px] font-semibold ${msg.tone === "ok" ? "bg-[#E7F6EC] text-[#166534]" : "bg-[#FEF3DC] text-[#7A3E00]"}`}>{msg.text}</p>}

      <AutospyOperations />
      <AutospyFinancialControl />
      <AutospyExpensePlanner />

      <Panel title="Territory requests and agreements">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px] text-left text-[14px]">
            <thead className="border-b border-adm-border text-[12px] font-semibold uppercase text-adm-muted"><tr><th className="p-2">Dealer</th><th className="p-2">Territory</th><th className="p-2">Status</th><th className="p-2">Dates</th><th className="p-2">Action</th></tr></thead>
            <tbody className="divide-y divide-adm-border">
              {(terr.data?.allocations ?? []).map((a) => {
                const f = accept[a.id] ?? { contractRef: "", effectiveAt: "", expiresAt: "" };
                const setF = (k: keyof typeof f, v: string) => setAccept((s) => ({ ...s, [a.id]: { ...f, [k]: v } }));
                return (
                  <tr key={a.id} className="align-top">
                    <td className="p-2"><b>{a.tenants?.name ?? a.tenant_id}</b><span className="block text-adm-muted">{a.rooftop_ids.join(", ")}</span></td>
                    <td className="p-2">{names.get(a.territory_id) ?? a.territory_id}</td>
                    <td className="p-2 font-semibold">{a.status.replace(/_/g, " ")}{a.contract_ref && <span className="block font-normal text-adm-muted">{a.contract_ref}</span>}</td>
                    <td className="p-2 text-adm-muted">{a.status === "hold" && `Hold ends ${fmtDateTime(a.hold_expires_at)}`}{a.status === "active" && `${fmtDateTime(a.effective_at)} to ${fmtDateTime(a.expires_at)}`}</td>
                    <td className="p-2">
                      <div className="flex flex-wrap gap-2">
                        {a.status === "review_requested" && [24, 72, 168].map((h) => <button key={h} type="button" disabled={busy} className={BTN} onClick={() => run("operator_hold", { allocationId: a.id, holdHours: h }, "Hold placed.")}>Hold {h}h</button>)}
                        {a.status === "hold" && (
                          <>
                            <input aria-label="Agreement reference" placeholder="Agreement ref" value={f.contractRef} onChange={(e) => setF("contractRef", e.target.value)} className={`${INPUT} w-[140px]`} />
                            <input aria-label="Effective" type="datetime-local" value={f.effectiveAt} onChange={(e) => setF("effectiveAt", e.target.value)} className={INPUT} />
                            <input aria-label="Ends" type="datetime-local" value={f.expiresAt} onChange={(e) => setF("expiresAt", e.target.value)} className={INPUT} />
                            <button type="button" disabled={busy || !f.contractRef || !f.effectiveAt || !f.expiresAt} className={BTN}
                              onClick={() => run("operator_accept", { allocationId: a.id, contractRef: f.contractRef, effectiveAt: new Date(f.effectiveAt).toISOString(), expiresAt: new Date(f.expiresAt).toISOString() }, "Agreement accepted.")}>Accept</button>
                          </>
                        )}
                        {["review_requested", "hold", "active"].includes(a.status) && <button type="button" disabled={busy} className={BTN} onClick={() => run("operator_release", { allocationId: a.id }, a.status === "review_requested" ? "Request declined." : "Released.")}>{a.status === "review_requested" ? "Decline" : "Release"}</button>}
                      </div>
                    </td>
                  </tr>
                );
              })}
              {terr.data && terr.data.allocations.length === 0 && <tr><td colSpan={5} className="p-3 text-adm-muted">No territory requests yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="Territories">
        <ul className="divide-y divide-adm-border">
          {(terr.data?.territories ?? []).map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-[14px]">
              <span><b>{t.oem} · {t.name}</b> v{t.boundary_version} · {t.zips.length} ZIP codes · <span className="font-semibold">{t.status}</span>{t.quote_note && ` · ${t.quote_note}`}</span>
              <span className="flex gap-2">
                {t.status === "draft" && <button type="button" disabled={busy} className={BTN} onClick={() => run("operator_territory_status", { territoryId: t.id, status: "published" }, "Published. The boundary is now frozen.")}>Publish</button>}
                {t.status === "published" && <button type="button" disabled={busy} className={BTN} onClick={() => run("operator_territory_status", { territoryId: t.id, status: "retired" }, "Retired.")}>Retire</button>}
              </span>
            </li>
          ))}
        </ul>
        <form className="mt-4 grid gap-2 border-t border-adm-border pt-4 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); run("operator_territory_save", { ...draft, zips: draft.zips.split(/[\s,]+/).filter(Boolean) }, "Draft saved as a new boundary version."); }}>
          <input aria-label="OEM" placeholder="OEM, e.g. INFINITI" value={draft.oem} onChange={(e) => setDraft({ ...draft, oem: e.target.value })} className={INPUT} />
          <input aria-label="Territory name" placeholder="Territory name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={INPUT} />
          <textarea aria-label="ZIP codes" placeholder="ZIP codes, separated by spaces or commas" value={draft.zips} onChange={(e) => setDraft({ ...draft, zips: e.target.value })} className={`${INPUT} min-h-[72px] py-2 md:col-span-2`} />
          <input aria-label="Pricing note" placeholder="Pricing shown to the dealer (blank = Quote required)" value={draft.quoteNote} onChange={(e) => setDraft({ ...draft, quoteNote: e.target.value })} className={INPUT} />
          <input aria-label="Term note" placeholder="Term shown to the dealer (blank = Set by the agreement)" value={draft.termNote} onChange={(e) => setDraft({ ...draft, termNote: e.target.value })} className={INPUT} />
          <div><button type="submit" disabled={busy} className={PRIMARY}>Save draft territory</button></div>
        </form>
      </Panel>

      <Panel title="Plan offers and activation requests">
        <ul className="divide-y divide-adm-border">
          {(offers.data?.requests ?? []).map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-[14px]">
              <span><b>{r.tenants?.name ?? r.tenant_id}</b> · {r.rooftop_id} · {r.oem} · {r.plan === "autospy_premium" ? "Premium" : "AutoSpy"} · {r.status.replace("_", " ")} · {fmtDateTime(r.created_at)}</span>
              {r.status !== "closed" && (
                <span className="flex gap-2">
                  {r.status === "requested" && <button type="button" disabled={busy} className={BTN} onClick={() => run("operator_request_status", { requestId: r.id, status: "in_review" }, "Marked in review.")}>In review</button>}
                  <button type="button" disabled={busy} className={BTN} onClick={() => run("operator_request_status", { requestId: r.id, status: "closed" }, "Closed.")}>Close</button>
                </span>
              )}
            </li>
          ))}
          {(offers.data?.offers ?? []).map((o) => (
            <li key={o.id} className="py-2 text-[14px] text-adm-muted">Offer: {o.tenants?.name ?? o.tenant_id} · {o.rooftop_id} · {o.oem} · {o.premium_offered ? "Standard and Premium" : "Standard"} · open until {fmtDateTime(o.expires_at)}</li>
          ))}
        </ul>
        <form className="mt-4 grid gap-2 border-t border-adm-border pt-4 md:grid-cols-3" onSubmit={(e) => { e.preventDefault(); run("operator_offer_save", { ...offer, validDays: Number(offer.validDays) }, "Offer saved. The store's subscription admins can now open the plan page."); }}>
          <input aria-label="Tenant id" placeholder="Tenant id" value={offer.tenantId} onChange={(e) => setOffer({ ...offer, tenantId: e.target.value })} className={INPUT} />
          <input aria-label="Store id" placeholder="Store id" value={offer.rooftopId} onChange={(e) => setOffer({ ...offer, rooftopId: e.target.value })} className={INPUT} />
          <input aria-label="Offer OEM" placeholder="OEM" value={offer.oem} onChange={(e) => setOffer({ ...offer, oem: e.target.value })} className={INPUT} />
          <input aria-label="Standard pricing note" placeholder="AutoSpy pricing note (blank = to be confirmed)" value={offer.standardNote} onChange={(e) => setOffer({ ...offer, standardNote: e.target.value })} className={INPUT} />
          <input aria-label="Premium pricing note" placeholder="Premium pricing note (blank = Quote required)" value={offer.premiumNote} onChange={(e) => setOffer({ ...offer, premiumNote: e.target.value })} className={INPUT} />
          <input aria-label="Days open" type="number" min={1} max={90} value={offer.validDays} onChange={(e) => setOffer({ ...offer, validDays: e.target.value })} className={INPUT} />
          <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={offer.premiumOffered} onChange={(e) => setOffer({ ...offer, premiumOffered: e.target.checked })} />Offer Premium</label>
          <div><button type="submit" disabled={busy} className={PRIMARY}>Save offer</button></div>
        </form>
      </Panel>
    </div>
  );
}
