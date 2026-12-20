import { parseYmm } from "../_shared/factorySticker/lib/ymm.ts";
import type { PvSimilarVehicles } from "../_shared/factorySticker/lib/marketPass/pageViewTypes.ts";
import { applyPriceProof, resolvePriceMismatchPolicy } from "../_shared/priceProof.ts";

// deno-lint-ignore no-explicit-any
type Admin = any;
type Row = Record<string, unknown>;
const str = (v: unknown) => typeof v === "string" ? v.trim() : "";
const idPattern = /^[a-f0-9-]{36}$/i;
const vinPattern = /^[A-HJ-NPR-Z0-9]{17}$/i;
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const integer = new Intl.NumberFormat("en-US");
const fields = "slug,vin,ymm,trim,condition,mileage,price,hero_image_url,store_id,owning_store_id,price_parse_status,price_last_verified_at,price_source_url";

function identity(row: Row) {
  const title = parseYmm(str(row.ymm));
  const trim = str(row.trim).toLowerCase();
  const modelWithTrim = title.model.toLowerCase();
  const model = trim && modelWithTrim.endsWith(` ${trim}`)
    ? modelWithTrim.slice(0, -(trim.length + 1))
    : modelWithTrim;
  return { ...title, model };
}

/** Raw market comparables have no path into this shopping list. */
export async function loadMarketPassInventory(db: Admin, subject: Row, settings: unknown): Promise<PvSimilarVehicles> {
  const empty: PvSimilarVehicles = { scope: "store_inventory", count: 0, items: [], emptyHeadline: "No close matches in our inventory", emptyBody: null };
  const tenantId = str(subject.tenant_id);
  const home = str(subject.owning_store_id) || str(subject.store_id);
  const condition = str(subject.condition).toLowerCase();
  const vehicle = identity(subject);
  const subjectVin = str(subject.vin).toUpperCase();
  if (!idPattern.test(tenantId) || !idPattern.test(home) || !vehicle.make || !vehicle.model || !vinPattern.test(subjectVin)) return empty;

  const modelPattern = vehicle.model.replace(/[%_\\]/g, "");
  if (!modelPattern) return empty;
  const inventory = () => db.from("vehicle_listings").select(fields).eq("tenant_id", tenantId)
    .eq("status", "published").is("archived_at", null).ilike("ymm", `% ${modelPattern}%`)
    .neq("vin", subjectVin).order("updated_at", { ascending: false }).limit(60);
  const project = (rows: Row[], allowed?: Map<string, Row>): PvSimilarVehicles => {
    const seen = new Set<string>();
    const items: PvSimilarVehicles["items"] = [];
    const trim = str(subject.trim).toLowerCase();
    const subjectMiles = typeof subject.mileage === "number" ? subject.mileage : null;
    rows.sort((a, b) => {
      const yearRank = (row: Row) => Math.abs(Number(identity(row).year || 0) - Number(vehicle.year || 0));
      const conditionRank = (row: Row) => Number(str(row.condition).toLowerCase() !== condition);
      const trimRank = (row: Row) => trim && str(row.trim).toLowerCase() === trim ? 0 : 1;
      const mileRank = (row: Row) => subjectMiles != null && typeof row.mileage === "number" ? Math.abs(row.mileage - subjectMiles) : Infinity;
      return yearRank(a) - yearRank(b) || conditionRank(a) - conditionRank(b) || trimRank(a) - trimRank(b) || mileRank(a) - mileRank(b) || str(a.vin).localeCompare(str(b.vin));
    });
    for (const row of rows) {
      const vin = str(row.vin).toUpperCase();
      const slug = str(row.slug);
      const storeId = str(row.owning_store_id) || str(row.store_id);
      const permission = allowed?.get(vin);
      const store = permission?.owning_store as Row | undefined;
      const match = identity(row);
      if (match.model !== vehicle.model || match.make.toLowerCase() !== vehicle.make.toLowerCase()
        || !vinPattern.test(vin) || seen.has(vin) || vin === subjectVin || !/^[\w-]+$/.test(slug)
        || (allowed ? str(store?.id) !== storeId : storeId !== home)) continue;
      seen.add(vin);
      const governed = { ...row };
      applyPriceProof(governed, resolvePriceMismatchPolicy(settings, storeId));
      const price = typeof governed.price === "number" && governed.price > 0 && (!allowed || permission?.price_status === "known")
        ? { amount: governed.price, display: usd.format(governed.price) } : null;
      const photo = str(allowed ? permission?.photo : row.hero_image_url);
      const miles = typeof row.mileage === "number" && row.mileage >= 0 ? row.mileage : null;
      items.push({
        ref: slug, ...(!allowed || (price && photo) ? { href: `/v/${encodeURIComponent(slug)}` } : {}),
        title: [match.year, match.make, match.model.toUpperCase()].filter(Boolean).join(" "), trim: str(row.trim) || null,
        miles, distanceMiles: null, image: /^https:\/\//i.test(photo) ? photo : null, price,
        priceDelta: 0, priceDeltaLabel: "", matchLabel: trim && str(row.trim).toLowerCase() === trim ? "Same trim" : "Similar model",
        detailLine: [miles == null ? "" : `${integer.format(miles)} mi`, allowed ? str(store?.name) : ""].filter(Boolean).join(" · "),
      });
    }
    return items.length ? { ...empty, emptyHeadline: null, count: items.length, items: items.slice(0, 8) } : empty;
  };

  const local = await inventory().or(`owning_store_id.eq.${home},and(owning_store_id.is.null,store_id.eq.${home})`);
  if (local.error) return empty;
  const homeOffers = project((local.data ?? []) as Row[]);
  if (homeOffers.count) return homeOffers;

  // Reuse the public customer-room sharing policy. It resolves the origin from
  // the published slug, honors expiry and store opt-ins, and masks photos/prices.
  const specs = subject.mc_attributes as Row | undefined;
  const make = str(specs?.make) || vehicle.make;
  const model = str(specs?.model) || vehicle.model;
  const { data } = await db.rpc("customer_group_inventory", {
    p_slug: str(subject.slug), p_channel: "customer_room",
    p_filters: { scope: "additional", make, model },
    p_limit: 60, p_offset: 0,
  });
  if (data?.enabled !== true || !Array.isArray(data.vehicles)) return empty;
  const permissions = new Map<string, Row>();
  for (const item of data.vehicles as Row[]) {
    const vin = str(item.vin).toUpperCase();
    if (item.inventory_group === "additional" && vinPattern.test(vin) && vin !== subjectVin) permissions.set(vin, item);
  }
  if (!permissions.size) return empty;
  const sister = await inventory().in("vin", [...permissions.keys()]);
  return sister.error ? empty : project((sister.data ?? []) as Row[], permissions);
}
