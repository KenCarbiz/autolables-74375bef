import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { DEFAULT_SETTINGS, MAX_THRESHOLD_CENTS, validateSettings, type MonitoringSettings } from "@/lib/autospy/settings";
import type { StaffCapabilities } from "@/lib/autospy/contracts";
import { AutospyError, useAutospyMutation, useAutospyQuery } from "@/hooks/useAutospyCapabilities";
import { SpyIcon } from "@/components/autospy/NativeAsset";
import { Banner, SpyCard } from "@/components/autospy/ui";

const TIMES = Array.from({ length: 13 }, (_, i) => {
  const mins = 5 * 60 + i * 30;
  const v = `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
  const h = Math.floor(mins / 60);
  return { v, label: `${((h + 11) % 12) + 1}:${String(mins % 60).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}` };
});
const ZONES = ["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu"];
const ROLE_LABEL: Record<string, string> = { owner: "Owner", general_manager: "GM", gsm: "GSM", admin: "Admin", manager: "Manager", sales_manager: "Sales manager", inventory_manager: "Inventory manager", salesperson: "Salesperson" };

interface Recipient { userId: string; role: string | null; name: string | null }

const Toggle = ({ on, onChange, label, disabled }: { on: boolean; onChange?: (v: boolean) => void; label: string; disabled?: boolean }) => (
  <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange?.(!on)}
    className={cn("relative inline-flex h-8 w-[56px] shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed", on ? "bg-adm-primary" : "bg-[#CBD3DE]", disabled && !on && "opacity-70")}>
    <span className={cn("absolute h-6 w-6 rounded-full bg-white shadow transition-[left]", on ? "left-[28px]" : "left-1")} />
  </button>
);
const Radio = ({ checked, onChange, children, name }: { checked: boolean; onChange: () => void; children: ReactNode; name: string }) => (
  <label className={cn("inline-flex min-h-[44px] cursor-pointer items-center gap-3 rounded-lg px-2 text-[17px]", checked && "bg-[#E6EEFD] font-semibold")}>
    <input type="radio" name={name} checked={checked} onChange={onChange} className="h-6 w-6 accent-[#2454E6]" />
    {children}
  </label>
);
const Check = ({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) => (
  <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2.5 text-[17px]">
    <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-6 w-6 accent-[#2454E6]" />
    {children}
  </label>
);
const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <fieldset className="border-t border-adm-border py-4 first:border-t-0 first:pt-0">
    <legend className="float-left mb-3 w-full text-[21px] font-bold">{title}</legend>
    <div className="clear-both">{children}</div>
  </fieldset>
);

function RecipientsDrawer({ selected, onDone, onClose }: { selected: string[]; onDone: (ids: string[]) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [pick, setPick] = useState<Set<string>>(new Set(selected));
  const list = useAutospyQuery<{ recipients: Recipient[] }>("recipient_search", { q });
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prior = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLInputElement>("input")?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); prior?.focus(); };
  }, [onClose]);
  return (
    <>
      <div className="fixed inset-0 z-40 bg-[#0D213A]/30" aria-hidden="true" onClick={onClose} />
      <div ref={ref} role="dialog" aria-modal="true" aria-label="Select internal recipients" className="fixed bottom-0 right-0 top-0 z-50 flex w-full max-w-[440px] flex-col bg-adm-surface shadow-xl">
        <div className="flex items-center justify-between border-b border-adm-border px-5 py-4">
          <h2 className="text-[20px] font-bold">Internal recipients</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="inline-flex h-11 w-11 items-center justify-center rounded-lg hover:bg-adm-workspace"><SpyIcon name="close" size={20} /></button>
        </div>
        <div className="flex-1 overflow-y-auto p-5">
          <label className="relative block">
            <span className="sr-only">Search staff</span>
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"><SpyIcon name="search" size={20} /></span>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search staff by name or role" className="h-11 w-full rounded-lg border border-adm-border pl-10 pr-3 text-[15px]" />
          </label>
          <p className="mt-2 text-[13px] text-adm-muted">Only active staff of this dealership. Customer and outside addresses cannot be added.</p>
          <ul className="mt-3 flex flex-col divide-y divide-adm-border">
            {list.isPending && <li className="py-3 text-[15px] text-adm-muted">Loading staff...</li>}
            {list.isError && <li className="py-3 text-[15px]">Staff could not be loaded.</li>}
            {(list.data?.recipients ?? []).map((r) => (
              <li key={r.userId}>
                <label className="flex min-h-[52px] cursor-pointer items-center gap-3 py-2">
                  <input type="checkbox" className="h-5 w-5 accent-[#2454E6]" checked={pick.has(r.userId)} onChange={(e) => { const n = new Set(pick); if (e.target.checked) n.add(r.userId); else n.delete(r.userId); setPick(n); }} />
                  <span className="flex-1"><span className="block text-[15px] font-semibold">{r.name || "Staff member"}</span><span className="text-[13px] text-adm-muted">{ROLE_LABEL[r.role ?? ""] ?? r.role ?? "Role unknown"}</span></span>
                </label>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex justify-end gap-2 border-t border-adm-border p-4">
          <button type="button" onClick={onClose} className="min-h-[44px] rounded-lg px-4 text-[15px] font-semibold">Cancel</button>
          <button type="button" onClick={() => onDone([...pick])} className="min-h-[44px] rounded-lg bg-adm-primary px-5 text-[15px] font-semibold text-white">Use {pick.size} recipient{pick.size === 1 ? "" : "s"}</button>
        </div>
      </div>
    </>
  );
}

const ERR: Record<string, string> = {
  threshold_invalid: "Enter a minimum price drop between $0 and $10,000.",
  timezone_invalid: "Choose a valid time zone.",
  time_invalid: "Choose a valid delivery time.",
  channel_unsupported: "That delivery channel is not available.",
  scope_invalid: "Choose a scope.",
  recipients_invalid: "Recipients must be active staff of this dealership.",
  version_conflict: "Someone else saved these settings. Reload to see their changes.",
};

// S06/S07: daily monitoring and staff delivery. SMS stays off: there is no
// approved sender. Stale coverage is always disclosed and cannot be turned off.
export function MonitoringForm({ caps, initial, version, footer }: { caps: StaffCapabilities; initial: MonitoringSettings; version: number; footer: (save: () => Promise<boolean>, dirty: boolean, saving: boolean) => ReactNode }) {
  const [s, setS] = useState<MonitoringSettings>(initial);
  const [custom, setCustom] = useState(![0, 25_000, 50_000].includes(initial.thresholdCents));
  const [customText, setCustomText] = useState(custom ? String(initial.thresholdCents / 100) : "");
  const [drawer, setDrawer] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = useAutospyMutation<{ version: number }>("settings_save", ["watchlist_get", "overview"]);
  const staff = useAutospyQuery<{ recipients: Recipient[] }>("recipient_search", { q: "" }, caps.canManageRecipients);
  const names = new Map((staff.data?.recipients ?? []).map((r) => [r.userId, r.name || ROLE_LABEL[r.role ?? ""] || "Staff member"]));
  const dirty = JSON.stringify(s) !== JSON.stringify(initial);
  const set = <K extends keyof MonitoringSettings>(k: K, v: MonitoringSettings[K]) => setS((p) => ({ ...p, [k]: v }));
  const email = s.channels.includes("email");

  const doSave = async () => {
    setError(null);
    const v = validateSettings(s);
    if (!v.ok) { setError(v.errors.map((e) => ERR[e] ?? e).join(" ")); return false; }
    try {
      await save.mutateAsync({ settings: v.value, expectedVersion: version });
      return true;
    } catch (e) {
      setError(ERR[(e as AutospyError).code] ?? "Settings could not be saved. Nothing was changed.");
      return false;
    }
  };

  return (
    <>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <SpyCard>
          <Section title="Monitoring">
            <div className="flex items-center gap-3 text-[18px] font-semibold"><Toggle on={s.dailyMonitoring} onChange={(v) => set("dailyMonitoring", v)} label="Daily price changes" /> Daily price changes</div>
          </Section>
          <div className="grid gap-4 border-t border-adm-border py-4 sm:grid-cols-2">
            <label className="flex flex-col gap-2 text-[18px] font-bold">Morning delivery time
              <select value={s.deliveryLocalTime} onChange={(e) => set("deliveryLocalTime", e.target.value)} className="h-[52px] rounded-lg border border-adm-border bg-adm-surface px-4 text-[18px] font-medium">
                {TIMES.map((t) => <option key={t.v} value={t.v}>{t.label}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-2 text-[18px] font-bold">Time zone
              <select value={s.timezone} onChange={(e) => set("timezone", e.target.value)} className="h-[52px] rounded-lg border border-adm-border bg-adm-surface px-4 text-[18px] font-medium">
                {(ZONES.includes(s.timezone) ? ZONES : [s.timezone, ...ZONES]).map((z) => <option key={z} value={z}>{z}</option>)}
              </select>
            </label>
          </div>
          <Section title="Minimum price drop">
            <div className="flex flex-wrap items-center gap-2">
              {([[0, "Any decrease"], [25_000, "$250"], [50_000, "$500"]] as const).map(([c, label]) => (
                <Radio key={c} name="threshold" checked={!custom && s.thresholdCents === c} onChange={() => { setCustom(false); set("thresholdCents", c); }}>{label}</Radio>
              ))}
              <Radio name="threshold" checked={custom} onChange={() => setCustom(true)}>Custom</Radio>
              <label className="relative">
                <span className="sr-only">Custom minimum in dollars</span>
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[17px] text-adm-muted">$</span>
                <input inputMode="decimal" disabled={!custom} value={customText} onChange={(e) => {
                  setCustomText(e.target.value);
                  const n = Math.round(Number(e.target.value) * 100);
                  if (Number.isFinite(n) && n >= 0 && n <= MAX_THRESHOLD_CENTS) set("thresholdCents", n);
                }} className="h-11 w-[104px] rounded-lg border border-adm-border bg-[#F1F4F8] pl-7 pr-2 text-[17px] disabled:opacity-70" />
              </label>
            </div>
          </Section>
          <Section title="Scope">
            <div className="flex flex-col items-start gap-1">
              <Radio name="scope" checked={s.scope === "all_rivals"} onChange={() => set("scope", "all_rivals")}>All new VIN price drops at selected competitors</Radio>
              <Radio name="scope" checked={s.scope === "own_match"} onChange={() => set("scope", "own_match")}>Only drops matching our inventory</Radio>
            </div>
          </Section>
          <Section title="Event types">
            <div className="flex flex-wrap gap-x-6">
              <Check checked={s.includeDecreases} onChange={(v) => set("includeDecreases", v)}>Price decreases</Check>
              <Check checked={s.includeIncreases} onChange={(v) => set("includeIncreases", v)}>Price increases</Check>
              <Check checked={s.includeNewListings} onChange={(v) => set("includeNewListings", v)}>New listings</Check>
              <Check checked={s.includePositionLost} onChange={(v) => set("includePositionLost", v)}>Position lost</Check>
            </div>
          </Section>
        </SpyCard>

        <SpyCard className="self-start">
          <Section title="Delivery">
            <div className="flex flex-col gap-4">
              <div className="flex items-start gap-3"><Toggle on={s.channels.includes("in_app")} onChange={(v) => set("channels", v ? [...new Set([...s.channels, "in_app" as const])] : s.channels.filter((c) => c !== "in_app"))} label="In-app" /><div><p className="text-[18px] font-bold">In-app</p><p className="text-[15px] text-adm-muted">Show the briefing in auto(LABELS)</p></div></div>
              <div className="flex items-start gap-3"><Toggle on={email} onChange={(v) => set("channels", v ? [...new Set([...s.channels, "email" as const])] : s.channels.filter((c) => c !== "email"))} label="Email digest" />
                <div className="min-w-0">
                  <p className="text-[18px] font-bold">Email digest</p>
                  <p className="text-[15px] text-adm-muted">Send a summary to selected internal recipients</p>
                  {email && (
                    <>
                      <button type="button" onClick={() => setDrawer(true)} className="mt-2 inline-flex min-h-[44px] items-center rounded-lg border border-adm-primary px-4 text-[16px] font-semibold text-adm-primary hover:bg-adm-selected">Select internal recipients</button>
                      <ul className="mt-2 flex flex-wrap gap-2">
                        {s.recipientUserIds.map((id) => (
                          <li key={id} className="inline-flex items-center gap-1 rounded-full bg-[#DCE7FC] py-1 pl-3 pr-1 text-[15px] font-medium">
                            {names.get(id) ?? "Staff member"}
                            <button type="button" aria-label={`Remove ${names.get(id) ?? "recipient"}`} onClick={() => set("recipientUserIds", s.recipientUserIds.filter((x) => x !== id))} className="inline-flex h-8 w-8 items-center justify-center rounded-full hover:bg-white/60"><SpyIcon name="close" size={16} /></button>
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </div>
              </div>
              <div className="border-t border-adm-border pt-4">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-[18px] font-bold">SMS delivery</p>
                  <span className="rounded-full bg-[#FEF3C7] px-3 py-1 text-[13px] font-medium text-[#92400E]">Unavailable</span>
                </div>
                <p className="mt-1 text-[15px] text-adm-muted">Text delivery is not enabled.</p>
              </div>
            </div>
          </Section>
          <Section title="When there are no changes">
            <div className="flex flex-col items-start gap-1">
              <Radio name="nochange" checked={s.noChanges === "send_all_clear"} onChange={() => set("noChanges", "send_all_clear")}>Send a brief all-clear</Radio>
              <Radio name="nochange" checked={s.noChanges === "send_nothing"} onChange={() => set("noChanges", "send_nothing")}>Do not send anything</Radio>
            </div>
            <p className="mt-1 text-[13px] text-adm-muted">Only when every selected competitor has fresh, complete data.</p>
          </Section>
          <Section title="Incomplete-data disclosure">
            <span className="inline-flex rounded-full bg-[#DCE7FC] px-3 py-1 text-[13px] font-medium text-adm-primary">Always included</span>
            <p className="mt-2 text-[15px] text-adm-muted">Reports identify older, missing or failed coverage.</p>
            <p className="mt-1 text-[15px] text-adm-muted">This required disclosure cannot be disabled.</p>
          </Section>
        </SpyCard>
      </div>
      {error && <Banner tone="warning">{error}</Banner>}
      {footer(doSave, dirty, save.isPending)}
      {drawer && <RecipientsDrawer selected={s.recipientUserIds} onClose={() => setDrawer(false)} onDone={(ids) => { set("recipientUserIds", ids); setDrawer(false); }} />}
    </>
  );
}

export const defaultsFrom = (raw: Partial<MonitoringSettings> | undefined): MonitoringSettings => ({ ...DEFAULT_SETTINGS, ...(raw ?? {}) });
