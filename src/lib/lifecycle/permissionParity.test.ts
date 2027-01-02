import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { hasDealerCapability, type DealerCapability } from "@/lib/permissions/dealerRoleCapabilities";
import { canDispatchGetReady } from "@/lib/commandCenter/dispatchAuthority";

// Increment E: every lifecycle write is gated twice, by a client capability
// and by a server role list. This pins the two to the same roles so a change
// to one side cannot silently widen or narrow the other.
const ROLES = [
  "owner", "general_manager", "gsm", "admin", "manager", "sales_manager", "salesperson", "used_car_manager",
  "inventory_manager", "service_manager", "service_advisor", "detail", "third_party_vendor", "office", "finance",
  "compliance", "biller", "readonly",
] as const;

const root = resolve(__dirname, "../../..");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");
const sqlRoles = (file: string, anchor: string): string[] => {
  const src = read(file);
  const at = src.indexOf(anchor);
  expect(at, `${anchor} in ${file}`).toBeGreaterThan(-1);
  const arr = src.slice(at).match(/ARRAY\[([^\]]+)\]/);
  return (arr?.[1] ?? "").split(",").map((s) => s.trim().replace(/^'|'$/g, "")).sort();
};
const capRoles = (cap: DealerCapability) => ROLES.filter((r) => hasDealerCapability(r, cap, false)).sort();

describe("client capability and server role lists agree", () => {
  it("delivery handover: can_manage_deals = record_vehicle_handover", () => {
    expect(sqlRoles("supabase/proposed/20261217110000_record_vehicle_handover.sql", "FUNCTION public.vehicle_handover_role")).toEqual(capRoles("can_manage_deals"));
  });

  it("install proof review: can_approve_service_work = review_install_proof", () => {
    expect(sqlRoles("supabase/proposed/20261217130000_install_proof_review.sql", "FUNCTION public.review_install_proof")).toEqual(capRoles("can_approve_service_work"));
  });

  it("print markers and lot-label tasks: can_print = marker guard = lot_label_print_role", () => {
    const print = capRoles("can_print");
    expect(sqlRoles("supabase/proposed/20261217120000_lifecycle_marker_event_guard.sql", "tenant_role_in(NEW.tenant_id")).toEqual(print);
    expect(sqlRoles("supabase/proposed/20261217100000_lot_label_replacement_capability_hardening.sql", "FUNCTION public.lot_label_print_role")).toEqual(print);
  });

  it("Get Ready dispatch: canDispatchGetReady = notify-getready MANAGER_ROLES = marker guard", () => {
    const client = ROLES.filter((r) => canDispatchGetReady(r, false)).sort();
    const fn = read("supabase/functions/notify-getready/index.ts");
    const set = fn.slice(fn.indexOf("const MANAGER_ROLES")).match(/new Set\(\[([^\]]+)\]/)?.[1] ?? "";
    expect(set.split(",").map((s) => s.trim().replace(/^"|"$/g, "")).filter(Boolean).sort()).toEqual(client);
    expect(sqlRoles("supabase/proposed/20261217120000_lifecycle_marker_event_guard.sql", "tenant_role_in(NEW.tenant_id")).toEqual(client);
  });

  it("Get Ready authorization: authorize_vehicle_for_get_ready (live definition) = canDispatchGetReady", () => {
    const src = read("supabase/migrations/20260727192651_63836f78-c055-4c90-a678-a7140e1b3439.sql");
    const fn = src.slice(src.indexOf("FUNCTION public.authorize_vehicle_for_get_ready"));
    const list = fn.match(/lower\(trim\(tm\.role\)\) IN \(([^)]+)\)/)?.[1] ?? "";
    expect(list.split(",").map((s) => s.trim().replace(/^'|'$/g, "")).sort()).toEqual(ROLES.filter((r) => canDispatchGetReady(r, false)).sort());
  });

  it("no lifecycle write is open to a vendor, detailer, read-only or biller role", () => {
    for (const cap of ["can_manage_deals", "can_approve_service_work", "can_print"] as const) {
      for (const r of ["third_party_vendor", "detail", "readonly", "biller"] as const) expect(hasDealerCapability(r, cap, false)).toBe(false);
    }
  });
});
