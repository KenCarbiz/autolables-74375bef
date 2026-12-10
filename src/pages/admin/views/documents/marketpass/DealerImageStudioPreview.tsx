import { Building2, Camera, CarFront, CloudSun, Globe2, ImageIcon, LockKeyhole, MapPin, ShieldCheck, SlidersHorizontal } from "lucide-react";

// Presentation only. The eventual route must supply a fresh, server-authorized
// projection for the selected rooftop. Never authorize a mutation from this UI.
export type StudioProjection =
  | { state: "unavailable"; reason: string; editable: false; saveEnabled: false; sections: [] }
  | {
      state: "preview";
      editable: false;
      saveEnabled: false;
      sections: { id: string; available: boolean; reason?: string }[];
      channels: { channel: string; conditions: { condition: string; available: boolean }[] }[];
      revisions: { platform: string; rooftop: string; preferences: string };
    };

const sections = [
  { id: "new", title: "New vehicles", description: "Exact make, model, trim, exterior color and appearance matching.", icon: CarFront },
  { id: "used", title: "Pre-owned vehicles", description: "Enhance actual vehicle photographs while preserving condition and identifying details.", icon: Camera },
  { id: "cpo", title: "Certified pre-owned", description: "Independent CPO presentation; certification must come from verified inventory records.", icon: ShieldCheck },
  { id: "geographic", title: "Geographic intelligence", description: "Use verified rooftop location and climate rather than a national seasonal default.", icon: MapPin },
  { id: "seasonal", title: "Seasonal backgrounds", description: "Select approved regional scenes, with a neutral fallback for unknown climate.", icon: CloudSun },
  { id: "branding", title: "Dealership branding", description: "Approved dealership signage, identity and showroom appearance.", icon: Building2 },
  { id: "distribution", title: "Distribution channels", description: "Separate permissions by placement and vehicle condition.", icon: Globe2 },
  { id: "vin-overrides", title: "Individual VIN overrides", description: "Vehicle-specific preferences scoped to its current inventory stay.", icon: SlidersHorizontal },
] as const;

const channels = [
  ["marketpass", "MarketPASS"],
  ["customer-room", "Customer Room"],
  ["website-vdp", "Website vehicle detail"],
  ["website-srp", "Website inventory results"],
  ["inventory-feed", "Inventory feed"],
  ["my-domain-inventory", "My Domain inventory"],
  ["website-marketing", "Website marketing"],
  ["my-domain-marketing", "My Domain marketing"],
  ["social", "Social marketing"],
] as const;
const conditions = [["new", "New"], ["used", "Used"], ["cpo", "CPO"]] as const;
const reasonLabels: Record<string, string> = {
  "scope-required": "An authorized dealership administrator and rooftop are required.",
  "subscription-required": "A current subscription for this rooftop is required.",
  "preferences-unverified": "The current preference revision could not be verified.",
  "controls-unverified": "The current platform or rooftop controls could not be verified.",
};

function Eligibility({ available }: { available: boolean }) {
  return <span className={available
    ? "inline-flex rounded-md border border-adm-divider px-2 py-1 text-xs font-semibold text-adm-ink"
    : "inline-flex items-center gap-1 rounded-md border border-adm-divider px-2 py-1 text-xs text-adm-muted"}>
    {!available && <LockKeyhole aria-hidden="true" className="h-3 w-3 shrink-0" />}
    {available ? "Eligible in preview" : "Not eligible"}
  </span>;
}

export function DealerImageStudioPreview({ projection }: { projection: StudioProjection | null }) {
  if (!projection || projection.state !== "preview") {
    const reason = projection?.state === "unavailable" ? projection.reason : "";
    return <section aria-label="Dealer Image Studio" className="rounded-xl border border-adm-divider bg-adm-surface p-5">
      <h2 className="text-lg font-semibold text-adm-ink">Dealer Image Studio unavailable</h2>
      <p role="status" className="mt-2 text-sm text-adm-muted">
        {reasonLabels[reason] ?? "A verified rooftop configuration is required."} No configuration has been changed.
      </p>
    </section>;
  }
  return <section aria-label="Dealer Image Studio" className="min-w-0 space-y-5">
    <header className="rounded-xl border border-adm-divider bg-adm-surface p-5">
      <div className="flex flex-wrap items-center gap-3">
        <ImageIcon className="h-7 w-7 shrink-0 text-adm-primary" aria-hidden="true" />
        <h2 className="text-xl font-semibold text-adm-ink">Dealer Image Studio</h2>
        <span className="rounded-md border border-adm-divider px-2 py-1 text-xs font-semibold text-adm-muted">Read-only development preview</span>
      </div>
      <p className="mt-2 text-sm text-adm-muted">Eligibility is not approval or active publishing. No changes, artwork generation or distribution can be initiated here.</p>
      <dl className="mt-4 grid gap-2 text-xs sm:grid-cols-3">
        {([["Platform", projection.revisions.platform], ["Rooftop", projection.revisions.rooftop], ["Preferences", projection.revisions.preferences]] as const).map(([label, revision]) =>
          <div key={label} className="min-w-0 rounded-lg border border-adm-divider p-2">
            <dt className="text-adm-muted">{label} revision</dt><dd className="break-all font-mono text-adm-ink">{revision}</dd>
          </div>)}
      </dl>
    </header>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {sections.map(({ id, title, description, icon: Icon }) => {
        const available = projection.sections.filter(s => s.id === id);
        return <article key={id} aria-label={title} className="min-w-0 rounded-xl border border-adm-divider bg-adm-surface p-4">
          <Icon className="h-6 w-6 text-adm-primary" aria-hidden="true" />
          <h3 className="mt-2 text-sm font-semibold text-adm-ink">{title}</h3>
          <p className="mt-1 text-xs leading-relaxed text-adm-muted">{description}</p>
          <div className="mt-3"><Eligibility available={available.length === 1 && available[0].available === true} /></div>
        </article>;
      })}
    </div>
    <section aria-label="Channel eligibility" className="min-w-0 rounded-xl border border-adm-divider bg-adm-surface p-4">
      <h3 className="font-semibold text-adm-ink">Distribution channel eligibility</h3>
      <p className="mt-1 text-xs text-adm-muted">Current permission preview only. Existing photographs remain unchanged.</p>
      <div className="mt-3 overflow-x-auto" tabIndex={0} role="region" aria-label="Scrollable channel matrix">
        <table className="w-full min-w-[560px] border-collapse text-left text-xs">
          <thead><tr className="border-b border-adm-divider text-adm-muted">
            <th scope="col" className="p-2">Placement</th>
            {conditions.map(([id, label]) => <th key={id} scope="col" className="p-2">{label}</th>)}
          </tr></thead>
          <tbody>{channels.map(([id, label]) => {
            const matches = projection.channels.filter(c => c.channel === id);
            return <tr key={id} className="border-b border-adm-divider">
              <th scope="row" className="p-2 font-medium text-adm-ink">{label}</th>
              {conditions.map(([condition]) => {
                const matchesForCondition = matches.length === 1 ? matches[0].conditions.filter(c => c.condition === condition) : [];
                return <td key={condition} className="p-2"><Eligibility available={matchesForCondition.length === 1 && matchesForCondition[0].available === true} /></td>;
              })}
            </tr>;
          })}</tbody>
        </table>
      </div>
    </section>
  </section>;
}
