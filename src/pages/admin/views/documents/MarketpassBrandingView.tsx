import { useEffect, useMemo, useRef, useState } from "react";
import { AdminButton } from "@/components/admin/v2/primitives";
import { AdminIcon, EditorEmpty, ScopeLabel, SectionCard } from "@/components/admin/v3/editor";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
  LEGACY_OPTION,
  MAX_COMPARE,
  OTHER_TEMPLATES_NOTE,
  SHAPES,
  SHAPE_LABEL,
  TEMPLATE_SUPPORT,
  INHERITED_FROM_TEXT,
  LEVEL_LABEL,
  choiceTitle,
  initialDraft,
  levelView,
  pickRooftop,
  retiredInScopes,
  shapeCount,
  shownAtLevel,
  toggleCompare,
  variantById,
  variantsForShape,
  type BrandingDraft,
  type BrandingLevel,
  type BrandingShape,
} from "@/lib/admin/marketpassBranding";
import type { MarketpassBrandingVariant } from "@/lib/factorySticker/render/marketpassBranding/types";
import { useMarketpassBranding } from "./marketpass/useMarketpassBranding";
import { sampleStickerPreview } from "./marketpass/samplePreview";

// MarketPASS > MarketPASS Branding: choose which of the 25 approved MarketPASS
// designs prints in the sticker's MarketPASS box. A vehicle prints its
// rooftop's choice, else its dealer group's, else the platform default;
// clearing a level inherits the one above. Saves go through
// save_marketpass_rooftop_branding / save_marketpass_branding (server role
// check, revision check, audit).

const focusRing = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-adm-primary";

function Benefits({ items }: { items: string[] }) {
  return (
    <ul className="mt-2 space-y-1">
      {items.map((b) => (
        <li key={b} className="flex items-start gap-2 text-[13px] leading-[18px] text-adm-ink">
          <AdminIcon name="check" size="compact" className="mt-[1px] text-adm-primary shrink-0" />
          <span>{b}</span>
        </li>
      ))}
    </ul>
  );
}

function VariantCard({
  v, checked, onChoose, compared, onCompare, disabled,
}: {
  v: MarketpassBrandingVariant; checked: boolean; onChoose: () => void; compared: boolean; onCompare: () => void; disabled: boolean;
}) {
  const id = `mpb-${v.id}`;
  return (
    <li
      className={cn(
        "rounded-xl border bg-adm-surface p-4 flex gap-4 items-start max-sm:flex-col",
        checked ? "border-adm-primary ring-1 ring-adm-primary bg-adm-primary/5" : "border-adm-divider",
      )}
    >
      <label htmlFor={id} className="shrink-0 cursor-pointer">
        <img
          src={v.preview}
          alt={`${v.title} artwork`}
          loading="lazy"
          className={cn("rounded-md border border-adm-divider bg-white object-contain", v.shape === "wide" ? "w-[220px] h-[96px]" : "w-[150px] h-[170px]")}
        />
      </label>
      <div className="min-w-0 flex-1">
        <p className="text-[12px] font-semibold uppercase tracking-wide text-adm-muted">{v.style}</p>
        <div className="mt-1 flex items-center gap-2">
          <input
            id={id}
            type="radio"
            name="marketpass-branding"
            value={v.id}
            checked={checked}
            onChange={onChoose}
            disabled={disabled}
            className={cn("h-5 w-5 accent-[var(--adm-primary,#c2410c)]", focusRing)}
          />
          <label htmlFor={id} className="text-[16px] font-semibold text-adm-ink cursor-pointer">{v.title}</label>
        </div>
        <p className="mt-1 text-[14px] leading-[20px] text-adm-ink">{v.description}</p>
        <Benefits items={v.benefits} />
        <label className="mt-3 inline-flex items-center gap-2 text-[13px] text-adm-muted cursor-pointer">
          <input type="checkbox" checked={compared} onChange={onCompare} className={cn("h-4 w-4", focusRing)} aria-label={`Compare ${v.title}`} />
          Compare
        </label>
      </div>
    </li>
  );
}

export default function MarketpassBrandingView() {
  const data = useMarketpassBranding();
  const scopes = data.scopes;
  const [level, setLevel] = useState<BrandingLevel | null>(null);
  const [rooftopId, setRooftopId] = useState<string | null>(null);
  const [draft, setDraft] = useState<BrandingDraft>(() => initialDraft(null));
  const [notice, setNotice] = useState<{ tone: "ok" | "error" | "info"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<string | null | undefined>(undefined);
  const [comparing, setComparing] = useState(false);
  const lastTenant = useRef<string | null>(null);

  // A dealership switch discards the unsaved choice and says so.
  useEffect(() => {
    if (data.status !== "ready" || !scopes) return;
    if (lastTenant.current !== scopes.tenantId) {
      if (lastTenant.current && draft.pending !== undefined) {
        setNotice({ tone: "info", text: "You switched dealership, so the unsaved MarketPASS choice was discarded." });
      }
      lastTenant.current = scopes.tenantId;
      const roof = pickRooftop(scopes.stores, data.currentStoreId);
      const lvl: BrandingLevel = scopes.rooftopsInstalled && roof ? "rooftop" : "group";
      const v = levelView(scopes, lvl, roof);
      setRooftopId(roof);
      setLevel(lvl);
      setDraft({ pending: undefined, shape: variantById(shownAtLevel(v, undefined))?.shape ?? "vertical", compare: [] });
    } else if (rooftopId && !scopes.stores.some((s) => s.storeId === rooftopId)) {
      setRooftopId(pickRooftop(scopes.stores, data.currentStoreId));
    }
  }, [data.status, scopes, data.currentStoreId, draft.pending, rooftopId]);

  const activeLevel: BrandingLevel = level ?? "group";
  const view = scopes ? levelView(scopes, activeLevel, rooftopId) : null;
  const rooftop = scopes?.stores.find((s) => s.storeId === rooftopId) ?? null;
  const shown = view ? shownAtLevel(view, draft.pending) : LEGACY_OPTION.id;
  const dirty = !!view && draft.pending !== undefined && draft.pending !== view.saved;
  const canEdit = !!view?.canEdit;
  const retired = retiredInScopes(scopes);
  const list = useMemo(() => variantsForShape(draft.shape), [draft.shape]);
  const printName = activeLevel === "rooftop" ? rooftop?.name ?? data.tenantName : data.tenantName;
  const previewOut = useMemo(
    () => (preview === undefined ? null : sampleStickerPreview(preview === LEGACY_OPTION.id ? null : preview, printName)),
    [preview, printName],
  );

  if (data.status === "loading") {
    return <div role="status" aria-busy="true" aria-label="Loading MarketPASS Branding" className="h-48 rounded-xl border border-adm-divider bg-adm-surface animate-pulse" />;
  }
  if (data.status === "no-tenant") {
    return <div className="rounded-xl bg-adm-surface border border-adm-divider"><EditorEmpty title="Choose a dealership" description="MarketPASS Branding is set per rooftop and per dealer group." /></div>;
  }
  if (data.status === "failed" || !scopes || !view) {
    return (
      <div className="rounded-xl bg-adm-surface border border-adm-divider">
        <EditorEmpty tone="danger" title="Could not load MarketPASS Branding" description={data.error ?? "Nothing was changed."} action={<AdminButton variant="secondary" onClick={() => void data.reload()}>Try again</AdminButton>} />
      </div>
    );
  }

  const levels: BrandingLevel[] = [
    ...(scopes.rooftopsInstalled && scopes.stores.length ? ["rooftop" as const] : []),
    "group",
    ...(scopes.canEditSystem ? ["system" as const] : []),
  ];
  const switchTo = (next: { level?: BrandingLevel; rooftop?: string }) => {
    const nl = next.level ?? activeLevel;
    const nr = next.rooftop ?? rooftopId;
    setLevel(nl);
    setRooftopId(nr);
    const v = levelView(scopes, nl, nr);
    setDraft((d) => ({ ...d, pending: undefined, shape: variantById(shownAtLevel(v, undefined))?.shape ?? d.shape }));
    setNotice(null);
  };
  const choose = (id: string) => { setDraft((d) => ({ ...d, pending: id })); setNotice(null); };
  const onCompare = (id: string) => {
    const r = toggleCompare(draft.compare, id);
    setDraft((d) => ({ ...d, compare: r.compare }));
    if (r.refused) setNotice({ tone: "info", text: `Compare up to ${MAX_COMPARE} designs at a time.` });
  };
  const resetToInherited = () => {
    setDraft((d) => ({ ...d, pending: null }));
    setNotice({ tone: "info", text: activeLevel === "system"
      ? "Staged: no platform design (stickers keep their current panel). Save to apply."
      : `Staged: inherit ${choiceTitle(view.inherited)} from ${INHERITED_FROM_TEXT[view.inheritedFrom]}. Save to apply.` });
  };
  const save = async () => {
    if (!dirty || draft.pending === undefined) return;
    setSaving(true);
    const r = await data.save(activeLevel, rooftopId, draft.pending);
    setSaving(false);
    if (r.ok) {
      setDraft((d) => ({ ...d, pending: undefined }));
      setNotice({ tone: "ok", text: "Saved. Stickers generated or regenerated from now on use this choice; stickers already printed are unchanged." });
    } else {
      if (r.kind === "stale") setDraft((d) => ({ ...d, pending: undefined }));
      setNotice({ tone: "error", text: r.message });
    }
  };

  const compareVariants = draft.compare.map((id) => variantById(id)).filter((v): v is MarketpassBrandingVariant => !!v);
  const scopeName = activeLevel === "rooftop" ? rooftop?.name ?? "This rooftop" : activeLevel === "group" ? data.tenantName ?? "This dealer group" : "Every dealership";
  const lockText = activeLevel === "system"
    ? "Only platform administrators can change the platform default."
    : "Your role can view MarketPASS Branding but not change it.";

  return (
    <div className="space-y-4 pb-24">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <ScopeLabel scope="rooftop" rooftopName={scopeName} source={view.saved ? "custom" : "inherited"} />
        {levels.length > 1 && (
          <div role="group" aria-label="Where this choice applies" className="inline-flex rounded-md border border-adm-divider overflow-hidden">
            {levels.map((l) => (
              <button
                key={l}
                type="button"
                aria-pressed={activeLevel === l}
                disabled={dirty && activeLevel !== l}
                title={dirty && activeLevel !== l ? "Save or reset the unsaved choice first" : undefined}
                onClick={() => switchTo({ level: l })}
                className={cn("px-3 min-h-[36px] text-[14px] font-semibold", focusRing, activeLevel === l ? "bg-adm-primary text-white" : "bg-adm-surface text-adm-ink")}
              >
                {LEVEL_LABEL[l]}
              </button>
            ))}
          </div>
        )}
      </div>

      {activeLevel === "rooftop" && scopes.stores.length > 1 && (
        <label className="flex items-center gap-3 flex-wrap text-[14px] text-adm-ink">
          <span className="font-semibold">Rooftop</span>
          <select
            value={rooftopId ?? ""}
            disabled={dirty}
            title={dirty ? "Save or reset the unsaved choice first" : undefined}
            onChange={(e) => switchTo({ rooftop: e.target.value })}
            className={cn("min-h-[40px] rounded-md border border-adm-divider bg-adm-surface px-3 text-[14px]", focusRing)}
          >
            {scopes.stores.map((s) => (
              <option key={s.storeId} value={s.storeId}>{s.place ? `${s.name} (${s.place})` : s.name}</option>
            ))}
          </select>
        </label>
      )}

      <p className="text-[14px] text-adm-ink">
        {activeLevel === "rooftop" ? "Prints at this rooftop" : activeLevel === "group" ? "Dealer group choice" : "Platform default"}:{" "}
        <span className="font-semibold">{choiceTitle(shownAtLevel(view, undefined))}</span>
        <span className="text-adm-muted">. {view.saved ? (activeLevel === "rooftop" ? "Chosen for this rooftop" : activeLevel === "group" ? "Chosen for every rooftop in the group without its own choice" : "Chosen for every dealership without its own choice") : `Inherited from ${INHERITED_FROM_TEXT[view.inheritedFrom]}`}.</span>
        {activeLevel !== "system" && (
          <span className="text-adm-muted"> {activeLevel === "rooftop" && <>Dealer group: {choiceTitle(scopes.groupId)}. </>}Platform default: {choiceTitle(scopes.systemId)}.</span>
        )}
      </p>

      {activeLevel === "group" && scopes.stores.some((s) => s.overrideId) && (
        <p className="text-[13px] text-adm-muted">
          Rooftops with their own choice keep it: {scopes.stores.filter((s) => s.overrideId).map((s) => `${s.name}, ${choiceTitle(s.overrideId)}`).join("; ")}.
        </p>
      )}
      {!scopes.rooftopsInstalled && (
        <p className="rounded-lg border border-adm-divider bg-adm-surface px-4 py-3 text-[14px] text-adm-muted">
          Rooftop choices are not installed on the server yet, so a choice here applies to every rooftop in the dealer group.
        </p>
      )}
      {retired && (
        <p role="alert" className="rounded-lg bg-adm-danger-bg text-adm-danger px-4 py-3 text-[14px] font-medium">
          The saved design {retired} is no longer in the catalog. Stickers keep their current MarketPASS panel until a new design is saved.
        </p>
      )}
      {!canEdit && (
        <p className="rounded-lg border border-adm-divider bg-adm-surface px-4 py-3 text-[14px] text-adm-muted">
          <AdminIcon name="lock" size="compact" className="inline mr-1" />
          {lockText}
        </p>
      )}
      <div aria-live="polite" role="status">
        {notice && (
          <p className={cn("rounded-lg px-4 py-3 text-[14px] font-medium",
            notice.tone === "error" ? "bg-adm-danger-bg text-adm-danger" : notice.tone === "ok" ? "bg-adm-success-bg text-adm-success" : "bg-adm-surface border border-adm-divider text-adm-ink")}>
            {notice.text}
          </p>
        )}
      </div>

      <SectionCard icon="qr" title="MarketPASS on the window sticker" description="Choose how MarketPASS appears in the sticker's MarketPASS box. Filtering by shape keeps your choice.">
        <div role="tablist" aria-label="Design shape" className="flex gap-2 flex-wrap border-b border-adm-divider pb-3">
          {SHAPES.map((s: BrandingShape) => (
            <button
              key={s}
              role="tab"
              type="button"
              aria-selected={draft.shape === s}
              onClick={() => setDraft((d) => ({ ...d, shape: s }))}
              className={cn("rounded-md px-3 min-h-[36px] text-[14px] font-semibold border", focusRing,
                draft.shape === s ? "bg-adm-ink text-white border-adm-ink" : "bg-adm-surface text-adm-ink border-adm-divider")}
            >
              {SHAPE_LABEL[s]} <span className="ml-1 text-[12px] opacity-80">{shapeCount(s)}</span>
            </button>
          ))}
        </div>

        <fieldset className="mt-4" disabled={!canEdit || saving}>
          <legend className="sr-only">MarketPASS design</legend>
          <label className={cn("mb-3 flex items-start gap-3 rounded-xl border p-4 cursor-pointer", shown === LEGACY_OPTION.id ? "border-adm-primary ring-1 ring-adm-primary" : "border-adm-divider")}>
            <input type="radio" name="marketpass-branding" value={LEGACY_OPTION.id} checked={shown === LEGACY_OPTION.id} onChange={() => choose(LEGACY_OPTION.id)} className={cn("mt-1 h-5 w-5", focusRing)} />
            <span>
              <span className="block text-[16px] font-semibold text-adm-ink">{LEGACY_OPTION.title}</span>
              <span className="block text-[14px] text-adm-muted">{LEGACY_OPTION.description}</span>
            </span>
          </label>
          <ul className="grid grid-cols-1 xl:grid-cols-2 gap-4" aria-label={`${SHAPE_LABEL[draft.shape]} designs`}>
            {list.map((v) => (
              <VariantCard
                key={v.id}
                v={v}
                checked={shown === v.id}
                onChoose={() => choose(v.id)}
                compared={draft.compare.includes(v.id)}
                onCompare={() => onCompare(v.id)}
                disabled={!canEdit || saving}
              />
            ))}
          </ul>
          {shown && shown !== LEGACY_OPTION.id && variantById(shown)?.shape !== draft.shape && (
            <p className="mt-3 text-[13px] text-adm-muted">Your choice, {choiceTitle(shown)}, is in another shape.</p>
          )}
        </fieldset>
      </SectionCard>

      <SectionCard icon="printer" title="Where a design prints" description="A design prints only where a sticker template has an approved MarketPASS box and its QR meets the print minimum.">
        <ul className="space-y-3">
          {TEMPLATE_SUPPORT.map((t) => (
            <li key={t.family} className="text-[14px] text-adm-ink">
              <span className="font-semibold">{t.family}:</span> {t.shapes.map((s) => SHAPE_LABEL[s]).join(", ")}. <span className="text-adm-muted">{t.note}</span>
            </li>
          ))}
          <li className="text-[14px] text-adm-muted">{OTHER_TEMPLATES_NOTE}</li>
        </ul>
      </SectionCard>

      <div className="sticky bottom-0 z-10 flex items-center justify-between gap-3 flex-wrap rounded-xl border border-adm-divider bg-adm-surface px-4 py-3 shadow-[0_-2px_8px_rgba(27,43,59,0.06)]">
        <div className="flex gap-2 flex-wrap">
          <AdminButton variant="secondary" onClick={() => setPreview(shown ?? LEGACY_OPTION.id)}><AdminIcon name="eye" />Preview on window sticker</AdminButton>
          <AdminButton variant="secondary" disabled={compareVariants.length < 2} onClick={() => setComparing(true)}><AdminIcon name="layers" />Compare{compareVariants.length ? ` (${compareVariants.length})` : ""}</AdminButton>
          <AdminButton variant="secondary" disabled={!canEdit || saving || (view.saved === null && draft.pending === undefined)} onClick={resetToInherited}><AdminIcon name="refresh" />{activeLevel === "system" ? "Clear platform default" : activeLevel === "rooftop" ? "Use dealer group choice" : "Reset to default"}</AdminButton>
        </div>
        <AdminButton variant="primary" disabled={!canEdit || !dirty || saving} onClick={() => void save()}>{saving ? "Saving" : "Save changes"}</AdminButton>
      </div>

      <Dialog open={preview !== undefined} onOpenChange={(o) => { if (!o) setPreview(undefined); }}>
        <DialogContent className="max-w-[1100px] w-[96vw]">
          <DialogHeader>
            <DialogTitle>Window sticker preview: {choiceTitle(preview)}</DialogTitle>
            <DialogDescription>
              Sample vehicle on the INFINITI Letter sticker, drawn by the same renderer as the printed PDF. The sample QR opens a sample address and this page is never printed.
            </DialogDescription>
          </DialogHeader>
          {previewOut && (
            <>
              {previewOut.outcome && !previewOut.outcome.applied && (
                <p role="alert" className="rounded-lg bg-adm-danger-bg text-adm-danger px-4 py-3 text-[14px] font-medium">
                  This design does not print on this sticker: {previewOut.outcome.detail} The sticker keeps its current MarketPASS panel.
                </p>
              )}
              {previewOut.outcome?.applied && (
                <p className="text-[13px] text-adm-muted">QR prints {previewOut.outcome.qrTileMm} mm square with {previewOut.outcome.qrModuleMm} mm modules.</p>
              )}
              <div className="overflow-auto max-h-[70vh] border border-adm-divider rounded-md bg-white">
                <img src={previewOut.svgDataUrl} alt="Sample window sticker with the chosen MarketPASS design" className="w-full min-w-[720px]" />
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={comparing} onOpenChange={setComparing}>
        <DialogContent className="max-w-[1100px] w-[96vw]">
          <DialogHeader>
            <DialogTitle>Compare designs</DialogTitle>
            <DialogDescription>Comparing does not change your choice.</DialogDescription>
          </DialogHeader>
          <ul className="grid gap-4" style={{ gridTemplateColumns: `repeat(${Math.max(1, compareVariants.length)}, minmax(0, 1fr))` }}>
            {compareVariants.map((v) => (
              <li key={v.id} className="rounded-xl border border-adm-divider p-3">
                <img src={v.preview} alt={`${v.title} artwork`} className="w-full h-[180px] object-contain bg-white rounded-md border border-adm-divider" />
                <p className="mt-2 text-[12px] font-semibold uppercase tracking-wide text-adm-muted">{SHAPE_LABEL[v.shape]} . {v.style}</p>
                <p className="text-[16px] font-semibold text-adm-ink">{v.title}</p>
                <p className="mt-1 text-[14px] text-adm-ink">{v.description}</p>
                <Benefits items={v.benefits} />
                <AdminButton className="mt-3" variant="secondary" disabled={!canEdit} onClick={() => { choose(v.id); setComparing(false); }}>Choose this design</AdminButton>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  );
}
