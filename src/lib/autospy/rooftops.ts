// Which rooftops a tenant has, for AutoSpy access, billing and setup.
// Physical stores (dealer_stores) are the source of truth when a tenant has
// any: each active store is its own rooftop, keyed by its store id, the same
// id vehicle listings carry in store_id / owning_store_id. Only a tenant with
// no store rows falls back to the onboarding profile, and then to one
// synthesized rooftop keyed by the tenant id.

export interface RooftopRecord {
  id: string;
  name: string | null;
  street: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  point: { lat: number; lng: number } | null;
  source: "dealer_store" | "profile" | "tenant";
}

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);
const zip5 = (v: unknown): string | null => {
  const z = String(v ?? "").trim().slice(0, 5);
  return /^\d{5}$/.test(z) ? z : null;
};
const point = (lat: unknown, lng: unknown): RooftopRecord["point"] => {
  const a = Number(lat), b = Number(lng);
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180 && !(a === 0 && b === 0) ? { lat: a, lng: b } : null;
};

export function tenantRooftops(tenantId: string, dealerStores: unknown, profileStores: unknown): RooftopRecord[] {
  const out: RooftopRecord[] = [];
  const seen = new Set<string>();
  if (Array.isArray(dealerStores)) {
    for (const raw of dealerStores) {
      const s = rec(raw);
      const id = str(s.id);
      if (!id || s.status !== "active" || seen.has(id)) continue;
      seen.add(id);
      out.push({ id, name: str(s.display_name) ?? str(s.legal_name), street: str(s.street), city: str(s.city), state: str(s.state), zip: zip5(s.zip), point: null, source: "dealer_store" });
    }
  }
  if (out.length) return out;
  if (Array.isArray(profileStores)) {
    profileStores.forEach((raw, i) => {
      const s = rec(raw);
      const id = String(s.id || s.slug || `store-${i}`);
      if (seen.has(id)) return;
      seen.add(id);
      out.push({ id, name: str(s.name), street: str(s.address), city: str(s.city), state: str(s.state), zip: zip5(s.zip ?? s.postal_code),
        point: point(s.latitude ?? s.lat, s.longitude ?? s.lng), source: "profile" });
    });
  }
  if (out.length) return out;
  return [{ id: tenantId, name: null, street: null, city: null, state: null, zip: null, point: null, source: "tenant" }];
}

export const rooftopAddressLine = (r: RooftopRecord): string | null =>
  [r.street, r.city, [r.state, r.zip].filter(Boolean).join(" ")].filter((x): x is string => !!x).join(", ") || null;
