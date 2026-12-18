import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AutospyError, useAutospyCall } from "@/hooks/useAutospyCapabilities";
import { ACCESS_VARIANTS, accessVariant, type AccessVariantId } from "@/components/autospy/accessVariants";
import { AccessCard } from "@/components/autospy/AccessScreen";
import card1 from "@/assets/autospy/access/option-1-card.png";
import card2 from "@/assets/autospy/access/option-2-card.png";
import card3 from "@/assets/autospy/access/option-3-card.png";
import card4 from "@/assets/autospy/access/option-4-card.png";

// Super Admin: the one global setting for which approved artwork an unpaid
// store sees on a direct auto(SPY) link. The server refuses every other caller,
// validates the setting, and refuses a save made against an older version.
// Previewing an option here never moves the live round-robin cursor.

type Mode = "default" | "round_robin" | "selected";
interface Config { version: number; mode: Mode; selected_variant_id: AccessVariantId; enabled_variant_ids: AccessVariantId[]; updated_at: string | null }
const CARDS: Record<AccessVariantId, { src: string; h: number }> = {
  "spy-gear": { src: card1, h: 462 }, "cover-blown": { src: card2, h: 462 }, rooftop: { src: card3, h: 454 }, "mission-control": { src: card4, h: 454 },
};
const MODES: { id: Mode; title: string; body: string }[] = [
  { id: "default", title: "Default", body: "Use Option 1 — Spy gear." },
  { id: "round_robin", title: "Round robin", body: "Rotate the enabled options." },
  { id: "selected", title: "Selected", body: "Always show one chosen option." },
];
const ERR: Record<string, string> = {
  version_conflict: "Another Super Admin saved a newer setting. Reload it, then make your change again.",
  enabled_empty: "Choose at least one screen for round robin.",
  enabled_invalid: "Only the four approved screens can be enabled.",
  selected_invalid: "Select an approved screen.",
  config_invalid: "The setting is incomplete.",
};

export default function PlatformAutospyAppearance() {
  const call = useAutospyCall();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["autospy", "operator_appearance_get"], queryFn: () => call<{ config: Config }>("operator_appearance_get"), retry: false });
  const saved = q.data?.config;
  const [draft, setDraft] = useState<Config | null>(null);
  const [state, setState] = useState<{ kind: "idle" | "saving" | "saved" | "error"; text?: string }>({ kind: "idle" });
  const [preview, setPreview] = useState<AccessVariantId | null>(null);
  useEffect(() => { if (saved && !draft) setDraft(saved); }, [saved, draft]);

  const dirty = useMemo(() => !!draft && !!saved && JSON.stringify({ ...draft, updated_at: null }) !== JSON.stringify({ ...saved, updated_at: null }), [draft, saved]);
  const invalid = draft?.mode === "round_robin" && draft.enabled_variant_ids.length === 0 ? ERR.enabled_empty : null;

  if (q.error && (q.error as AutospyError).status === 404) return <p className="text-[14px] text-adm-muted">Only a Super Admin can view this setting.</p>;
  if (q.isError) return <p role="alert" className="text-[14px] text-[#7A3E00]">The appearance setting could not be loaded. <button type="button" onClick={() => q.refetch()} className="font-semibold text-adm-primary underline">Retry</button></p>;
  if (!draft) return <p className="text-[14px] text-adm-muted">Loading…</p>;

  const set = (patch: Partial<Config>) => { setDraft({ ...draft, ...patch }); setState({ kind: "idle" }); };
  const toggle = (id: AccessVariantId) => {
    const on = draft.enabled_variant_ids.includes(id);
    set({ enabled_variant_ids: ACCESS_VARIANTS.map((v) => v.id).filter((x) => (x === id ? !on : draft.enabled_variant_ids.includes(x))) });
  };
  const save = async () => {
    if (invalid) return;
    setState({ kind: "saving" });
    try {
      await call("operator_appearance_save", { version: draft.version, mode: draft.mode, selectedVariantId: draft.selected_variant_id, enabledVariantIds: draft.enabled_variant_ids });
      const fresh = await qc.fetchQuery({ queryKey: ["autospy", "operator_appearance_get"], queryFn: () => call<{ config: Config }>("operator_appearance_get") });
      setDraft(fresh.config);
      setState({ kind: "saved", text: "Saved. New access visits use this setting." });
    } catch (e) {
      const code = e instanceof AutospyError ? e.code : "request_failed";
      setState({ kind: "error", text: ERR[code] ?? "Not saved. Check your connection and try again." });
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <header>
        <p className="text-[14px] text-adm-muted"><span className="font-bold text-adm-primary">auto(SPY)</span> · Super Admin</p>
        <h2 className="text-[28px] font-bold leading-[36px]">Access screen appearance</h2>
        <p className="text-[15px] text-adm-muted">Global configuration for the subscription-required screen · exact approved artwork</p>
      </header>
      <div className="grid gap-4 xl:grid-cols-[380px_minmax(0,1fr)]">
        <section aria-label="Display mode" className="flex flex-col gap-4 rounded-xl border border-adm-border bg-adm-surface p-5">
          <h3 className="text-[22px] font-bold">Display mode</h3>
          <div role="radiogroup" aria-label="Display mode" className="flex flex-col gap-3">
            {MODES.map((m) => (
              <label key={m.id} className={`flex cursor-pointer flex-col gap-1 rounded-xl border p-4 ${draft.mode === m.id ? "border-adm-primary bg-[#EEF3FD]" : "border-adm-border"}`}>
                <span className="flex items-center gap-3 text-[19px] font-bold">
                  <input type="radio" name="autospy-mode" value={m.id} checked={draft.mode === m.id} onChange={() => set({ mode: m.id })} className="h-5 w-5 accent-[#1D4ED8]" />
                  {m.title}
                </span>
                <span className="pl-8 text-[14px] text-adm-muted">{m.body}</span>
              </label>
            ))}
          </div>
          <label className="flex flex-col gap-2">
            <span className="text-[16px] font-bold">Selected screen</span>
            <select value={draft.selected_variant_id} onChange={(e) => set({ selected_variant_id: e.target.value as AccessVariantId })}
              className="min-h-[44px] rounded-lg border border-adm-border bg-adm-surface px-3 text-[15px]">
              {ACCESS_VARIANTS.map((v) => <option key={v.id} value={v.id}>Option {v.option} — {v.name}</option>)}
            </select>
            <span className="text-[13px] text-adm-muted">{draft.mode === "selected" ? "Every new visit shows this screen." : "Used only in Selected mode."}</span>
          </label>
          <ul className="flex flex-col gap-1 text-[14px] text-adm-muted">
            <li>New visit: advance once</li>
            <li>Refresh: keep the same choice</li>
            <li>Preview: no rotation side effects</li>
          </ul>
          {invalid && <p role="alert" className="text-[14px] font-semibold text-[#7A3E00]">{invalid}</p>}
          {state.kind === "error" && <p role="alert" className="text-[14px] font-semibold text-[#7A3E00]">{state.text}</p>}
          {state.kind === "saved" && <p role="status" className="text-[14px] font-semibold text-[#166534]">{state.text}</p>}
          {dirty && state.kind === "idle" && <p className="text-[14px] text-adm-muted">Unsaved changes.</p>}
          <div className="flex gap-3">
            <button type="button" onClick={save} disabled={!dirty || !!invalid || state.kind === "saving"} className="min-h-[44px] flex-1 rounded-lg bg-adm-primary px-4 text-[16px] font-semibold text-white hover:bg-adm-primary-hover disabled:opacity-50">
              {state.kind === "saving" ? "Saving…" : "Save appearance"}
            </button>
            <button type="button" onClick={() => { setDraft(saved ?? draft); setState({ kind: "idle" }); }} disabled={!dirty || state.kind === "saving"} className="min-h-[44px] rounded-lg border border-adm-primary px-5 text-[16px] font-semibold text-adm-primary disabled:opacity-50">Cancel</button>
          </div>
          <p className="text-[14px] text-adm-muted">Appearance never grants access. Version {draft.version}{saved?.updated_at ? ` · saved ${new Date(saved.updated_at).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })}` : ""}.</p>
        </section>

        <div className="grid gap-4 lg:grid-cols-2">
          {ACCESS_VARIANTS.map((v) => {
            const live = draft.mode === "default" ? v.id === "spy-gear" : draft.mode === "selected" ? v.id === draft.selected_variant_id : draft.enabled_variant_ids.includes(v.id);
            return (
              <section key={v.id} aria-label={`Option ${v.option}`} className={`flex flex-col gap-3 rounded-xl border bg-adm-surface p-4 ${live ? "border-adm-primary" : "border-adm-border"}`}>
                <h3 className="text-[16px] font-bold">Option {v.option} — {v.id}</h3>
                <img src={CARDS[v.id].src} width={728} height={CARDS[v.id].h} alt={`Option ${v.option} approved card: ${v.headline}`} className="block h-auto w-full rounded-md border border-adm-border" style={{ aspectRatio: `728 / ${CARDS[v.id].h}`, objectFit: "contain" }} />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {draft.mode === "round_robin" ? (
                    <label className="inline-flex min-h-[44px] items-center gap-2 text-[14px] font-semibold text-adm-primary">
                      <input type="checkbox" checked={draft.enabled_variant_ids.includes(v.id)} onChange={() => toggle(v.id)} className="h-5 w-5 accent-[#1D4ED8]" />Included in round robin
                    </label>
                  ) : (
                    <span className="text-[14px] font-semibold text-adm-muted">{live ? "Shown to new visits" : "Not shown in this mode"}</span>
                  )}
                  <button type="button" onClick={() => setPreview(v.id)} className="min-h-[44px] rounded-lg border border-adm-border px-3 text-[14px] font-semibold hover:bg-adm-workspace">Preview</button>
                </div>
              </section>
            );
          })}
        </div>
      </div>
      {preview && (
        <>
          <div className="fixed inset-0 z-40 bg-[#0D213A]/40" aria-hidden="true" onClick={() => setPreview(null)} />
          <div role="dialog" aria-modal="true" aria-label="Preview" className="fixed inset-x-4 top-8 z-50 mx-auto flex max-h-[calc(100vh-4rem)] max-w-[780px] flex-col items-center gap-3 overflow-y-auto rounded-xl bg-adm-workspace p-5">
            <div className="flex w-full items-center justify-between"><span className="text-[15px] font-semibold">Preview only · the live rotation does not move</span><button type="button" onClick={() => setPreview(null)} className="min-h-[44px] rounded-lg px-4 text-[15px] font-semibold">Close</button></div>
            <AccessCard variant={accessVariant(preview)} action="view_plans" preview />
          </div>
        </>
      )}
    </div>
  );
}
