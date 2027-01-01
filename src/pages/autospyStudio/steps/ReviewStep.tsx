import { useCallback, useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Copy, ExternalLink, Image as ImageIcon, FileText } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DealerOverviewHero } from "@/components/autospyStudio/editorial/DealerSite";
import { day, vinTail, when } from "@/components/autospyStudio/format";
import { DEFAULT_LINK_DAYS, linkState, type StudioLink } from "../../../../supabase/functions/autospy-studio/policy.ts";
import { useStudioSource } from "../studioSource";
import { useStudioStore, type Demo } from "../studioStore";
import { Panel, Pill, StepFooter } from "./ui";
import { buildStudioOutreachDraft } from "@/lib/autospyStudio/outreachDraft";
import type { StudioOnboardingQueueItem } from "@/lib/autospyStudio/onboardingQueue";

const VIEWS = [{ key: "preview", label: "Preview & export" }, { key: "publish", label: "Publish access" }, { key: "links", label: "Published links" }, { key: "onboarding", label: "Setup requests" }] as const;
const ERRORS: Record<string, string> = {
  studio_disabled: "Publishing is off. The Studio service is not switched on yet.",
  unauthorized: "Sign in again to publish.",
  platform_admin_required: "Only a platform admin can publish a demo.",
  unavailable: "The Studio service did not answer.",
};

export function ReviewStep({ demo }: { demo: Demo }) {
  const src = useStudioSource();
  const { base } = useStudioStore();
  const [sp, setSp] = useSearchParams();
  const view = (sp.get("view") ?? "preview") as (typeof VIEWS)[number]["key"];
  const s = demo.snapshot!;
  const pv = `${base}/demos/${demo.id}/preview`;
  const [links, setLinks] = useState<StudioLink[]>([]);
  const [issued, setIssued] = useState<{ url: string; link: StudioLink; onboardingAvailable: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [label, setLabel] = useState(`${s.dealer.name} management`);
  const [days, setDays] = useState(DEFAULT_LINK_DAYS);
  const [busy, setBusy] = useState(false);
  const [queue, setQueue] = useState<{ demoId: string; items: StudioOnboardingQueueItem[]; error: string | null } | null>(null);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const refresh = useCallback(() => src.listLinks(demo.id).then(setLinks), [src, demo.id]);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    let live = true;
    if (view === "onboarding") {
      setQueue(null);
      src.listOnboardingRequests(demo.id).then(result => {
        if (live) setQueue({ demoId: demo.id, items: result.ok ? result.requests : [], error: result.ok ? null : "Setup requests are unavailable. Verify the intake deployment and your platform access." });
      }, () => { if (live) setQueue({ demoId: demo.id, items: [], error: "Setup requests are unavailable. Try again later." }); });
    }
    return () => { live = false; };
  }, [src, demo.id, view]);
  const now = src.mode === "fixture" && src.now ? src.now() : Date.now();
  const draft = issued && buildStudioOutreachDraft({ snapshot: s, link: issued.link, url: issued.url, siteBase: src.siteBase, now, onboardingAvailable: issued.onboardingAvailable });
  const copy = async (value: string) => {
    try { await navigator.clipboard.writeText(value); setCopyStatus("Copied to clipboard."); }
    catch { setCopyStatus("Select and copy the draft text manually."); }
  };
  const pages: [string, string][] = [["Overview", ""], ["Inventory", "/inventory"], ...s.comparisons.map((c): [string, string] => [`${c.label} ${vinTail(c.vin)}`, `/vin/${c.vin}`]), ["Market map", "/map"], ["Morning AutoSpy", "/morning"], ["How to read this", "/states"], ["Expired-link page", "/expired"]];
  const images: [string, string][] = [
    ...(s.outputs.png.executive ? [["Executive summary", "/png/executive"] as [string, string]] : []),
    ...(s.outputs.png.vin ? s.comparisons.map((c): [string, string] => [`${c.label} ${vinTail(c.vin)}`, `/png/vin/${c.vin}`]) : []),
    ...(s.outputs.png.morning ? [["Morning AutoSpy", "/png/morning"] as [string, string]] : []),
  ];

  const publish = async () => {
    setBusy(true); setError(null); setIssued(null);
    const saved = await src.saveSnapshot(s);
    const r = saved.ok ? await src.issueLink(s, demo.id, label.trim() || "Private link", days) : { ok: false as const, error: saved.error };
    setBusy(false);
    if (r.ok) { setIssued({ url: r.url, link: r.link, onboardingAvailable: r.onboardingAvailable === true }); void refresh(); } else setError(ERRORS[r.error] ?? `Publishing failed (${r.error}).`);
  };

  return (
    <div className="flex flex-col gap-6">
      <div role="tablist" aria-label="Review views" className="inline-flex max-w-full flex-wrap rounded-xl border border-adm-border bg-adm-surface p-1">
        {VIEWS.map((v) => (
          <button key={v.key} role="tab" aria-selected={view === v.key} onClick={() => setSp(prev => { const next = new URLSearchParams(prev); next.set("view", v.key); return next; }, { replace: true })} className={cn("h-9 rounded-lg px-3 text-[14px] font-semibold", view === v.key ? "bg-[#1253DD] text-white" : "text-adm-ink hover:bg-adm-workspace")}>{v.label}</button>
        ))}
      </div>

      {view === "preview" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(280px,1fr)]">
          <Panel id="pages-h" title="Dealer preview" description={s.outputs.site ? "Review what the prospect will see." : "The private site is not part of this demo."}>
            {s.outputs.site && <div className="mb-4"><DealerOverviewHero snapshot={s} linkBase={pv} compact /></div>}
            {s.outputs.site && <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {pages.map(([name, path]) => (
                <li key={path}><Link to={`${pv}${path}`} className="flex items-center gap-2 rounded-xl border border-adm-border px-3 py-2.5 text-[14px] font-semibold hover:bg-adm-workspace"><FileText className="h-5 w-5 text-adm-muted" aria-hidden="true" /><span className="truncate">{name}</span></Link></li>
              ))}
            </ul>}
          </Panel>
          <Panel id="images-h" title="Image exports" description={images.length ? "Each image renders from the same snapshot and downloads as PNG." : "No images chosen."}>
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {images.map(([name, path]) => (
                <li key={path}><Link to={`${pv}${path}`} className="flex items-center gap-2 rounded-xl border border-adm-border px-3 py-2.5 text-[14px] font-semibold hover:bg-adm-workspace"><ImageIcon className="h-5 w-5 text-adm-muted" aria-hidden="true" /><span className="truncate">{name}</span></Link></li>
              ))}
            </ul>
            {s.outputs.site && <Button variant="outline" className="mt-4" onClick={() => setSp(prev => { const next = new URLSearchParams(prev); next.set("view", "publish"); return next; }, { replace: true })}>Review private link settings</Button>}
            <p className="mt-3 text-[12px] text-adm-muted">Snapshot {s.id}, fingerprint {s.fingerprint}. Labeled as sample data in every page and image.</p>
          </Panel>
        </div>
      )}

      {view === "publish" && (
        <Panel id="publish-h" title="Publish private access" description="A private link opens the demo site for this snapshot only. It expires, can be withdrawn, and is checked on the server every time.">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_200px_auto] md:items-end">
            <label className="flex flex-col gap-1 text-[13px] font-semibold">Label (internal)<Input className="h-10" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} /></label>
            <label className="flex flex-col gap-1 text-[13px] font-semibold">Expires after
              <select className="h-10 rounded-md border border-adm-border bg-adm-surface px-2 text-[14px]" value={days} onChange={(e) => setDays(Number(e.target.value))}>
                {[3, 7, 14, 30].map((d) => <option key={d} value={d}>{d} days</option>)}
              </select>
            </label>
            <Button className="h-10" onClick={publish} disabled={busy || !s.outputs.site}>{busy ? "Publishing" : "Create private link"}</Button>
          </div>
          {!s.outputs.site && <p className="mt-3 text-[13px] text-adm-muted">Turn on the private demo site in Generate to publish a link.</p>}
          {error && <p role="alert" className="mt-4 rounded-xl bg-adm-danger-bg p-3 text-[14px] font-semibold text-adm-danger">{error}</p>}
          {issued && issued.link.snapshotId === s.id && (
            <div className="mt-4 rounded-xl border border-adm-success/30 bg-adm-success-bg p-4">
              <p className="text-[14px] font-semibold text-adm-success">Private link created. It is shown once; copy it now.</p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <code className="break-all rounded-md bg-white px-2 py-1 text-[13px]">{issued.url}</code>
                <Button variant="outline" className="h-9 gap-1" onClick={() => navigator.clipboard?.writeText(issued.url)}><Copy className="h-5 w-5" aria-hidden="true" />Copy</Button>
                {src.mode === "fixture" && <Button asChild variant="outline" className="h-9 gap-1"><a href={issued.url}><ExternalLink className="h-5 w-5" aria-hidden="true" />Open</a></Button>}
              </div>
              <p className="mt-2 text-[13px] text-adm-ink">Expires {when(issued.link.expiresAt)}. Share internally only while this is sample data.</p>
            </div>
          )}
          {draft && <section aria-labelledby="outreach-h" className="mt-5 border-t border-adm-divider pt-5">
            <h3 id="outreach-h" className="text-lg font-semibold">Outreach email draft</h3>
            <p className="mt-2 text-sm text-adm-muted">Review and copy this draft into your email. The private URL is available in this session; the draft is not saved or sent.</p>
            <label className="mt-4 block text-sm font-semibold">Subject<Input className="mt-2" value={draft.subject} readOnly /></label>
            <label className="mt-4 block text-sm font-semibold">Email<textarea className="mt-2 min-h-80 w-full rounded-md border border-adm-border bg-adm-surface p-3 text-sm font-normal leading-6" value={draft.body} readOnly /></label>
            <div className="mt-3 flex flex-wrap gap-2"><Button variant="outline" onClick={() => void copy(draft.subject)}>Copy subject</Button><Button variant="outline" onClick={() => void copy(draft.body)}>Copy email draft</Button></div>
            {copyStatus && <p role="status" className="mt-2 text-sm">{copyStatus}</p>}
          </section>}
        </Panel>
      )}

      {view === "onboarding" && <Panel id="onboarding-h" title="Dealership setup requests" description="Requests begin verification. Attach a verified prospect through the existing administrator onboarding flow; an existing AutoLabels dealer keeps its current account and physical store.">
        {!queue || queue.demoId !== demo.id ? <p role="status">Loading requests…</p> : queue.error ? <p role="alert">{queue.error}</p> : queue.items.length === 0 ? <p className="text-sm text-adm-muted">No setup requests for this demo.</p> : <ul className="divide-y divide-adm-divider">
          {queue.items.map(item => <li key={item.requestId} className="flex min-w-0 flex-col gap-2 py-4">
            <p className="break-words font-semibold">{item.contactName} · {item.role}</p>
            <p className="break-all text-sm">{item.email}</p>
            <p className="text-sm text-adm-muted">{item.dealerName} · {when(item.submittedAt)} · Verification pending{item.sample ? " · From a sample demo" : ""}</p>
          </li>)}
        </ul>}
      </Panel>}

      {view === "links" && (
        <Panel id="links-h" title="Published links" description="Withdraw a link and the next visit is refused by the server.">
          {links.length === 0 ? <p className="text-[14px] text-adm-muted">No links published for this demo.</p> : (
            <ul className="divide-y divide-adm-divider rounded-xl border border-adm-border">
              {links.map((l) => {
                const st = linkState(l, now);
                return (
                  <li key={l.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-semibold">{l.label}</span>
                      <span className="block text-[13px] text-adm-muted tabular-nums">Created {day(l.createdAt)} · {st === "revoked" ? `Withdrawn ${day(l.revokedAt)}` : `Expires ${when(l.expiresAt)}`} · snapshot {l.snapshotId}</span>
                    </span>
                    <Pill tone={st === "active" ? "ok" : st === "expired" ? "warn" : "bad"}>{st === "active" ? "Active" : st === "expired" ? "Expired" : "Withdrawn"}</Pill>
                    {st === "active" && <Button variant="outline" className="h-9" onClick={async () => { await src.revokeLink(l.id); void refresh(); }}>Withdraw</Button>}
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      )}

      <StepFooter back={`${base}/demos/${demo.id}/generate`} />
    </div>
  );
}
