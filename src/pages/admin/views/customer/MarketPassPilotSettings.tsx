import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  MARKETPASS_LAYOUTS, parseMarketPassPilot, type MarketPassPilot,
} from "../../../../../supabase/functions/public-listing-view/marketpassPilot";
import { AdminButton } from "@/components/admin/v2/primitives";
import { AdminInput, AdminSelect, Field } from "../pricing/ui";

interface Props {
  saved: MarketPassPilot | null;
  onSave: (pilot: MarketPassPilot | null) => Promise<boolean>;
}

export function MarketPassPilotSettings({ saved, onSave }: Props) {
  const [vin, setVin] = useState(saved?.vin ?? "");
  const [layout, setLayout] = useState<string>(saved?.layout ?? MARKETPASS_LAYOUTS[0].id);
  const [theme, setTheme] = useState<string>(saved?.theme ?? "auto");
  const [active, setActive] = useState(saved);
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const draft = parseMarketPassPilot({ vin, layout, theme });

  const save = async (next: MarketPassPilot | null) => {
    setSaving(true);
    try {
      if (await onSave(next)) {
        setActive(next);
        setStatus(next ? "MarketPASS pilot saved." : "MarketPASS pilot turned off.");
      } else {
        setStatus("Could not save the MarketPASS pilot. The previous setting is still active.");
      }
    } catch {
      setStatus("Could not save the MarketPASS pilot. Reload to check the active setting.");
    } finally {
      setSaving(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (draft) void save(draft);
  };

  return (
    <form onSubmit={submit} className="space-y-3 rounded-md border border-adm-border px-3 py-2.5">
      <h3 className="text-[14px] font-semibold text-adm-ink">MarketPASS pilot</h3>
      <p className="text-[12px] text-adm-muted">Choose the layout for one published VIN. Preview it first, then save to update that vehicle’s existing customer link.</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Pilot VIN" htmlFor="marketpass-pilot-vin">
          <AdminInput id="marketpass-pilot-vin" value={vin} maxLength={17} autoComplete="off" onChange={(e) => setVin(e.target.value.toUpperCase())} />
        </Field>
        <Field label="Layout" htmlFor="marketpass-pilot-layout">
          <AdminSelect id="marketpass-pilot-layout" value={layout} onChange={(e) => setLayout(e.target.value)}>
            {MARKETPASS_LAYOUTS.map((option) => <option value={option.id} key={option.id}>{option.label}</option>)}
          </AdminSelect>
        </Field>
        <Field label="Theme" htmlFor="marketpass-pilot-theme">
          <AdminSelect id="marketpass-pilot-theme" value={theme} onChange={(e) => setTheme(e.target.value)}>
            <option value="auto">Match customer device</option><option value="light">Light</option><option value="dark">Dark</option>
          </AdminSelect>
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <AdminButton type="submit" disabled={!draft || saving}>Save pilot</AdminButton>
        {draft && <Link className="text-sm underline" to={`/v-next/${draft.vin}?mpLayout=${draft.layout}&mpTheme=${draft.theme}&controls=0`}>Preview VIN</Link>}
        {active && <AdminButton type="button" disabled={saving} onClick={() => void save(null)}>Turn off pilot</AdminButton>}
      </div>
      {active && <p className="text-[12px] text-adm-muted">Current pilot · <Link className="underline" to={`/v/${active.vin}`}>{active.vin}</Link></p>}
      {status && <p className="text-[12px] text-adm-muted" role="status">{status}</p>}
    </form>
  );
}
