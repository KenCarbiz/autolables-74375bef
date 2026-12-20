import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, CalendarDays, Check, Copy, Expand, Info } from "lucide-react";
import { ConsoleFrame } from "@/components/platformConsole/ConsoleFrame";
import { Card, ConsoleButton, ViewState } from "@/components/platformConsole/ui";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { checkLivePreview, loadLinkPreviews, saveLinkPreviews, LinkPreviewError, type LinkPreviewState, type LiveCheck } from "@/lib/linkPreviews/api";
import {
  ASSET_IDS, CADENCES, CADENCE_LABEL, HOMEPAGE_DOMAIN, HOMEPAGE_TITLE, HOMEPAGE_URL, LINK_PREVIEW_ASSETS, assetAlt, assetById,
  type AssetId, type Cadence, type LinkPreviewAsset, type Mode,
} from "../../../../supabase/functions/link-previews/policy";

interface Draft { mode: Mode; cadence: Cadence; rotationIds: AssetId[]; activeId: AssetId | null }

const SAVE_ERRORS: Record<string, string> = {
  rotation_needs_two: "Rotation needs at least two designs.",
  active_not_in_rotation: "The design you made active must be included in rotation.",
  stale: "Another admin saved changes first. Their settings are loaded below with your edits kept; review and save again.",
  unauthorized: "Your session ended. Sign in again, then save.",
  super_admin_required: "Only a platform super admin can change link previews.",
  unavailable: "The settings store did not answer. Nothing was saved; try again.",
  network: "The request did not reach the server. Nothing was saved; try again.",
};

const baseline = (s: LinkPreviewState): Draft => ({ mode: s.mode, cadence: s.cadence, rotationIds: [...s.rotation_ids], activeId: null });
const sameDraft = (a: Draft, b: Draft) =>
  a.mode === b.mode && a.cadence === b.cadence && a.activeId === b.activeId
  && a.rotationIds.length === b.rotationIds.length && a.rotationIds.every((x, i) => x === b.rotationIds[i]);

function formatAt(iso: string, timeZone: string) {
  const d = new Date(iso);
  return new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(d);
}

function validate(d: Draft): string | null {
  if (d.mode !== "rotate") return null;
  if (d.rotationIds.length < 2) return SAVE_ERRORS.rotation_needs_two;
  if (d.activeId && !d.rotationIds.includes(d.activeId)) return SAVE_ERRORS.active_not_in_rotation;
  return null;
}

const Thumb = ({ asset, className }: { asset: LinkPreviewAsset; className?: string }) => (
  <img src={asset.path} alt={assetAlt(asset)} width={1200} height={630} loading="lazy" className={cn("block aspect-[1200/630] w-full rounded-[6px] object-cover", className)} />
);

export default function LinkPreviewsView() {
  const [server, setServer] = useState<LinkPreviewState | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loadError, setLoadError] = useState<LinkPreviewError | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ tone: "good" | "bad"; text: string } | null>(null);
  const [full, setFull] = useState<LinkPreviewAsset | null>(null);
  const [copied, setCopied] = useState(false);
  const [check, setCheck] = useState<{ status: "idle" | "running" | "done" | "error"; result?: LiveCheck }>({ status: "idle" });

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const s = await loadLinkPreviews();
      setServer(s);
      setDraft(baseline(s));
    } catch (e) {
      setLoadError(e instanceof LinkPreviewError ? e : new LinkPreviewError("network", 0));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const dirty = !!server && !!draft && !sameDraft(draft, baseline(server));
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const invalid = draft ? validate(draft) : null;

  const save = async () => {
    if (!server || !draft || invalid || !dirty) return;
    setSaving(true);
    setNotice(null);
    try {
      const s = await saveLinkPreviews({ mode: draft.mode, cadence: draft.cadence, rotation_ids: draft.rotationIds, active_id: draft.activeId, expected_revision: server.revision });
      setServer(s);
      setDraft(baseline(s));
      const a = assetById(s.active_id);
      setNotice({ tone: "good", text: s.changed === false ? "No changes to save." : `Saved. ${a?.label ?? s.active_id} is live for fresh shares of ${HOMEPAGE_DOMAIN}.` });
    } catch (e) {
      const err = e instanceof LinkPreviewError ? e : new LinkPreviewError("network", 0);
      if (err.code === "stale" && err.current) setServer(err.current);
      setNotice({ tone: "bad", text: SAVE_ERRORS[err.code] ?? "Nothing was saved. Try again." });
    } finally {
      setSaving(false);
    }
  };

  const runCheck = async () => {
    setCheck({ status: "running" });
    try {
      setCheck({ status: "done", result: await checkLivePreview() });
    } catch {
      setCheck({ status: "error" });
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(HOMEPAGE_URL);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setNotice({ tone: "bad", text: `Copy was blocked by the browser. The link is ${HOMEPAGE_URL}` });
    }
  };

  if (loading && !server) return <Shell><ViewState status="loading" what="link previews" /></Shell>;
  if (loadError || !server || !draft) {
    const denied = loadError?.status === 401 || loadError?.status === 403;
    return <Shell><ViewState status={denied ? "denied" : "error"} error={loadError ? SAVE_ERRORS[loadError.code] ?? null : null} onRetry={() => void load()} what="link previews" /></Shell>;
  }

  const live = assetById(server.active_id) ?? LINK_PREVIEW_ASSETS[2];
  const shown = assetById(draft.activeId ?? server.active_id) ?? live;
  const setD = (patch: Partial<Draft>) => { setNotice(null); setDraft({ ...draft, ...patch }); };
  const makeActive = (id: AssetId) => setD({ activeId: id === server.active_id ? null : id });
  const toggleRotation = (id: AssetId) => {
    const on = draft.rotationIds.includes(id);
    setD({ rotationIds: on ? draft.rotationIds.filter((x) => x !== id) : [...draft.rotationIds, id] });
  };
  const move = (id: AssetId, by: -1 | 1) => {
    const ids = [...draft.rotationIds];
    const i = ids.indexOf(id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    setD({ rotationIds: ids });
  };

  const tz = server.timezone;
  let next: { title: string; detail: string } | null = null;
  if (draft.mode === "rotate") {
    if (!dirty && server.mode === "rotate" && server.next_id && server.next_change_at) {
      next = { title: assetById(server.next_id)?.label ?? server.next_id, detail: formatAt(server.next_change_at, tz) };
    } else if (!invalid) {
      const start = draft.activeId ?? (draft.rotationIds.includes(server.active_id) ? server.active_id : draft.rotationIds[0]);
      const after = draft.rotationIds[(draft.rotationIds.indexOf(start) + 1) % draft.rotationIds.length];
      next = { title: assetById(after)?.label ?? after, detail: `${CADENCE_LABEL[draft.cadence]} after you save` };
    }
  }

  return (
    <ConsoleFrame title="Link Previews" subtitle={`Choose how ${HOMEPAGE_DOMAIN} appears when shared.`} onRefresh={loading || saving ? undefined : () => void load()} refreshing={loading}>
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0">
          <Card className="flex min-h-[52px] flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2" aria-label="Currently active">
            <span className="inline-flex items-center gap-2 text-[15px] font-bold">
              <span aria-hidden className="h-[10px] w-[10px] rounded-full bg-[#11734E]" />
              <span className="sr-only">Currently live: </span>{live.label}
            </span>
            <span aria-hidden className="hidden h-5 w-px bg-[#D7E1ED] sm:block" />
            <span className="text-[14px] text-[#52677C]">{HOMEPAGE_DOMAIN}</span>
            {server.source === "default" && <span className="text-[12px] text-[#52677C]">Default; never saved</span>}
          </Card>

          <h2 className="mt-6 text-[17px] font-bold leading-[22px]">Preview library</h2>
          <ul className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2" aria-label="Preview library">
            {LINK_PREVIEW_ASSETS.map((a) => {
              const isLive = a.id === server.active_id;
              const isDraft = draft.activeId === a.id;
              const included = draft.rotationIds.includes(a.id);
              const cbId = `lp-rot-${a.id}`;
              return (
                <li key={a.id}>
                  <Card as="article" aria-label={a.label} className={cn("p-3", (isDraft || (isLive && !draft.activeId)) && "border-[#075BE8] ring-1 ring-[#075BE8]")}>
                    <button type="button" onClick={() => setFull(a)} className="block w-full rounded-[6px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#075BE8]" aria-label={`View ${a.label} full size`}>
                      <Thumb asset={a} />
                    </button>
                    <div className="mt-3 flex items-center justify-between gap-2">
                      <p className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="text-[15px] font-bold">{a.label}</span>
                        {isLive && <span className="rounded-[4px] bg-[#E8F5EF] px-2 py-[2px] text-[12px] font-bold text-[#11734E]">Live</span>}
                        {isDraft && <span className="rounded-[4px] bg-[#EDF4FF] px-2 py-[2px] text-[12px] font-bold text-[#075BE8]">Draft, not saved</span>}
                      </p>
                      <button type="button" onClick={() => setFull(a)} className="inline-flex shrink-0 items-center gap-1 rounded-[2px] text-[13px] text-[#075BE8] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#075BE8]">
                        <Expand size={20} aria-hidden />View full size
                      </button>
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <label htmlFor={cbId} className="inline-flex min-h-[44px] cursor-pointer items-center gap-2 text-[13px]">
                        <input id={cbId} type="checkbox" checked={included} onChange={() => toggleRotation(a.id)} className="h-5 w-5 accent-[#075BE8]" />
                        Include in rotation
                      </label>
                      {isDraft ? (
                        <ConsoleButton onClick={() => makeActive(server.active_id)} aria-label={`Undo making ${a.label} active`}>Undo</ConsoleButton>
                      ) : isLive && !draft.activeId ? (
                        <ConsoleButton disabled aria-label={`${a.label} is active now`}>Active now</ConsoleButton>
                      ) : (
                        <ConsoleButton onClick={() => makeActive(a.id)} aria-label={`Make ${a.label} active`}>
                          {isLive ? "Keep live" : "Make active"}
                        </ConsoleButton>
                      )}
                    </div>
                  </Card>
                </li>
              );
            })}
          </ul>
        </div>

        <aside className="flex flex-col gap-4 xl:sticky xl:top-4 xl:self-start" aria-label="Publishing">
          <div className="flex flex-col items-stretch gap-2">
            <ConsoleButton variant="primary" className="justify-center" onClick={() => void save()} disabled={!dirty || !!invalid || saving}>
              {saving ? "Saving..." : "Save changes"}
            </ConsoleButton>
            <p role="status" aria-live="polite" className={cn("min-h-[18px] text-[13px]", notice?.tone === "bad" ? "text-[#B42332]" : notice ? "text-[#11734E]" : "text-[#52677C]")}>
              {notice?.text ?? (dirty ? "Unsaved changes. Nothing is live until you save." : "")}
            </p>
          </div>

          <Card className="p-4" aria-labelledby="lp-mode">
            <h2 id="lp-mode" className="text-[15px] font-bold">Publishing mode</h2>
            <div role="radiogroup" aria-label="Publishing mode" className="mt-3 grid grid-cols-2 rounded-[6px] border border-[#D7E1ED] p-[3px]">
              {(["manual", "rotate"] as const).map((m) => (
                <button key={m} type="button" role="radio" aria-checked={draft.mode === m} onClick={() => setD({ mode: m })}
                  className={cn("h-10 rounded-[4px] text-[13px] font-bold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#075BE8]", draft.mode === m ? "bg-[#075BE8] text-white" : "text-[#132A42] hover:bg-[#F4F6F9]")}>
                  {m === "manual" ? "Manual" : "Rotate"}
                </button>
              ))}
            </div>
            {draft.mode === "manual" ? (
              <p className="mt-3 text-[13px] text-[#52677C]">The active design stays until you change it.</p>
            ) : (
              <>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <label className="flex flex-col gap-1 text-[12px] font-bold text-[#52677C]">
                    Rotate every
                    <select value={draft.cadence} onChange={(e) => setD({ cadence: e.target.value as Cadence })} className="h-11 rounded-[6px] border border-[#D7E1ED] bg-white px-2 text-[13px] font-normal text-[#132A42] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#075BE8]">
                      {(Object.keys(CADENCES) as Cadence[]).map((c) => <option key={c} value={c}>{CADENCE_LABEL[c]}</option>)}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-[12px] font-bold text-[#52677C]">
                    Order
                    <select value="sequence" disabled className="h-11 rounded-[6px] border border-[#D7E1ED] bg-[#F4F6F9] px-2 text-[13px] font-normal text-[#132A42]">
                      <option value="sequence">In sequence</option>
                    </select>
                  </label>
                </div>
                <ol className="mt-3 flex flex-col gap-1" aria-label="Rotation order">
                  {draft.rotationIds.map((id, i) => (
                    <li key={id} className="flex items-center gap-2 rounded-[6px] bg-[#F4F6F9] pl-3 pr-1 text-[13px]">
                      <span className="w-4 text-[#52677C]">{i + 1}</span>
                      <span className="flex-1 font-bold">{assetById(id)?.label}</span>
                      <button type="button" onClick={() => move(id, -1)} disabled={i === 0} aria-label={`Move ${assetById(id)?.label} earlier`} className="grid h-11 w-11 place-items-center rounded-[6px] text-[#52677C] hover:bg-white disabled:opacity-30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#075BE8]"><ArrowUp size={20} aria-hidden /></button>
                      <button type="button" onClick={() => move(id, 1)} disabled={i === draft.rotationIds.length - 1} aria-label={`Move ${assetById(id)?.label} later`} className="grid h-11 w-11 place-items-center rounded-[6px] text-[#52677C] hover:bg-white disabled:opacity-30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#075BE8]"><ArrowDown size={20} aria-hidden /></button>
                    </li>
                  ))}
                </ol>
                {invalid ? (
                  <p role="alert" className="mt-3 text-[13px] text-[#B42332]">{invalid}</p>
                ) : (
                  <div className="mt-3 flex items-center gap-3 border-t border-[#D7E1ED] pt-3">
                    <CalendarDays size={22} aria-hidden className="shrink-0 text-[#075BE8]" />
                    <div className="min-w-0 flex-1">
                      <p className="text-[12px] text-[#52677C]">Next change</p>
                      <p className="text-[15px] font-bold">{next?.title}</p>
                      <p className="text-[12px] text-[#52677C]">{next?.detail}</p>
                    </div>
                    <p className="shrink-0 text-right text-[12px] text-[#52677C]"><span className="block text-[15px] font-bold text-[#132A42]">{draft.rotationIds.length} designs</span>selected</p>
                  </div>
                )}
              </>
            )}
            <p className="mt-3 flex items-start gap-2 text-[12px] text-[#52677C]"><Info size={20} aria-hidden className="shrink-0" />Messaging apps may cache older previews.</p>
          </Card>

          <Card className="p-4" aria-labelledby="lp-msg">
            <h2 id="lp-msg" className="text-[15px] font-bold">Message preview</h2>
            {draft.activeId && <p className="mt-1 text-[12px] font-bold text-[#075BE8]">Draft, not live until you save</p>}
            <div className="mt-3 overflow-hidden rounded-[14px] bg-[#E9EDF2]">
              <Thumb asset={shown} className="rounded-none" />
              <div className="px-3 py-2">
                <p className="text-[14px] font-bold">{HOMEPAGE_TITLE}</p>
                <p className="text-[12px] text-[#52677C]">{HOMEPAGE_DOMAIN}</p>
              </div>
            </div>
            <p className="mt-2 text-[12px] text-[#52677C]">An illustration of the shared card. Each app draws its own.</p>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <ConsoleButton onClick={() => void copyLink()}>
                {copied ? <Check size={20} aria-hidden /> : <Copy size={20} aria-hidden />}
                {copied ? "Copied" : "Copy website link"}
              </ConsoleButton>
              <button type="button" onClick={() => void runCheck()} disabled={check.status === "running"} className="min-h-[44px] rounded-[2px] text-[13px] text-[#075BE8] hover:underline disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#075BE8]">
                {check.status === "running" ? "Checking..." : "Check live preview"}
              </button>
            </div>
            <LiveCheckResult check={check} tz={tz} />
          </Card>
        </aside>
      </div>

      {dirty && (
        <div className="fixed inset-x-0 bottom-0 z-40 flex items-center gap-3 border-t border-[#D7E1ED] bg-white px-4 py-3 xl:hidden">
          <p className="min-w-0 flex-1 text-[13px] text-[#52677C]">{invalid ?? "Unsaved changes"}</p>
          <ConsoleButton variant="primary" onClick={() => void save()} disabled={!!invalid || saving}>{saving ? "Saving..." : "Save changes"}</ConsoleButton>
        </div>
      )}

      <Dialog open={!!full} onOpenChange={(o) => !o && setFull(null)}>
        <DialogContent className="max-w-[1000px]">
          {full && (
            <>
              <DialogTitle>{full.label}</DialogTitle>
              <DialogDescription>{full.headline} Shown at 1200 x 630, the size shared to messaging apps.</DialogDescription>
              <Thumb asset={full} />
            </>
          )}
        </DialogContent>
      </Dialog>
    </ConsoleFrame>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <ConsoleFrame title="Link Previews" subtitle={`Choose how ${HOMEPAGE_DOMAIN} appears when shared.`}>{children}</ConsoleFrame>;
}

function LiveCheckResult({ check, tz }: { check: { status: string; result?: LiveCheck }; tz: string }) {
  if (check.status === "error") return <p role="status" className="mt-2 text-[12px] text-[#B42332]">The check could not run. Try again.</p>;
  if (check.status !== "done" || !check.result) return null;
  const r = check.result;
  const served = r.image?.served_id ? assetById(r.image.served_id)?.label ?? r.image.served_id : null;
  const ok = r.page?.status === 200 && r.image?.status === 200 && r.matches;
  return (
    <div role="status" className={cn("mt-3 rounded-[6px] p-3 text-[12px]", ok ? "bg-[#E8F5EF] text-[#11734E]" : "bg-[#FFF5DE] text-[#885608]")}>
      <p className="font-bold">{ok ? `Live: ${served} is served for fresh shares.` : "The live page does not serve the expected design yet."}</p>
      <ul className="mt-1 text-[#132A42]">
        <li>Homepage: {r.page?.status ? `HTTP ${r.page.status}` : "unreachable"}{r.page?.og_image_count !== undefined && `, ${r.page.og_image_count} og:image tag${r.page.og_image_count === 1 ? "" : "s"}`}</li>
        <li>Image: {r.image?.status ? `HTTP ${r.image.status}, ${r.image.content_type}${served ? `, ${served}` : ""}` : r.image?.error === "no_https_og_image" ? "no image tag found" : "unreachable"}</li>
        <li>Checked {formatAt(r.checked_at, tz)}</li>
      </ul>
      <p className="mt-1 text-[#52677C]">This checks the live site. It does not refresh any messaging app's cache.</p>
    </div>
  );
}
