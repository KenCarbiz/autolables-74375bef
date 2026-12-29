import { MAKE_WIDE_MASTERS, MASTER_APPROVAL, type FuelClass } from "@/lib/factorySticker/render/contract.ts";
import { TEMPLATE_CATALOG, isRoutable } from "@/lib/factorySticker/oem/templateCatalog";

export interface CoverageRow {
  key: string;
  make: string;
  scope: string;
  fuel: readonly FuelClass[];
  approved: boolean;
  status: string;
}

const STATUS_LABEL: Record<string, string> = {
  approved: "Approved",
  pending_owner_approval: "Pending owner approval",
  superseded_by_approved_master: "Served by an approved master",
};

const title = (s: string): string => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

/** Which templates Instant Sticker may draw on, read from the existing registries; nothing is added here. */
export function templateCoverage(): CoverageRow[] {
  const masters: CoverageRow[] = Object.entries(MAKE_WIDE_MASTERS).map(([make, m]) => {
    const approval = MASTER_APPROVAL[m.variantKey] ?? "pending_owner_approval";
    return {
      key: m.variantKey,
      make: make === "INFINITI" ? make : title(make),
      scope: m.makeWide ? "Every model of the make" : "Its own configuration only",
      fuel: m.fuel,
      approved: approval === "approved",
      status: STATUS_LABEL[approval] ?? approval,
    };
  });
  const catalog: CoverageRow[] = TEMPLATE_CATALOG.map((t) => ({
    key: t.id,
    make: t.brand,
    scope: `${t.source.modelYear} ${t.source.model} ${t.source.trim}`.trim(),
    fuel: t.match.fuelClasses,
    approved: isRoutable(t),
    status: t.approval === "approved" && !isRoutable(t) ? "Approved, layout not finished" : STATUS_LABEL[t.approval] ?? t.approval,
  }));
  return [...masters, ...catalog].sort((a, b) => a.make.localeCompare(b.make) || a.key.localeCompare(b.key));
}

export function coverageSummary(rows: CoverageRow[] = templateCoverage()) {
  const approved = rows.filter((r) => r.approved);
  const fuels: FuelClass[] = ["gasoline", "diesel", "hybrid", "phev", "ev"];
  return {
    total: rows.length,
    approved: approved.length,
    makes: new Set(approved.map((r) => r.make.toUpperCase())).size,
    byFuel: fuels.map((f) => ({ fuel: f, approved: approved.filter((r) => r.fuel.includes(f)).length })),
  };
}
