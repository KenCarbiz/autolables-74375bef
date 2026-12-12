import { useMemo } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { AutospySourceProvider } from "@/components/autospy/AutospySource";
import { AutospyPricingSwitch } from "@/components/autospy/PricingSwitch";
import { PageBody, PageHeader, LocalTabs } from "@/components/product";
import { FixtureChrome } from "@/pages/admin/AdminDesignFixture";
import { FIXTURE_CAPS, fixtureCall } from "./fixtures";
import AutospyRoutes from "./AutospyRoutes";
import PlatformAutospy from "@/components/admin/PlatformAutospy";
import PlatformAutospyAppearance from "@/components/admin/PlatformAutospyAppearance";

// Development only: the AutoSpy screens on sample data, for the visual parity
// harness. Registered only when import.meta.env.DEV is true. ?setup=1 draws a
// store that has not finished setup; ?unpaid=1 draws a store with no access.
// ?territory=preview|unavailable|review|hold|active draws a Premium store;
// ?offer=blocked|none drives /plans; /autospy-fixture/operator is the console,
// /autospy-fixture/operator/appearance?variant=default|round_robin|selected the
// Super Admin appearance editor; ?unpaid=1&variant=<id>&action=<a> the access screen.
export default function AutospyDesignFixture() {
  const [sp] = useSearchParams();
  const { pathname } = useLocation();
  const setup = sp.get("setup") === "1";
  const unpaid = sp.get("unpaid") === "1";
  const territory = sp.get("territory") ?? undefined;
  const offer = sp.get("offer") ?? undefined;
  const variant = sp.get("variant") ?? undefined;
  const action = sp.get("action") ?? undefined;
  const caps = useMemo(() => ({ ...FIXTURE_CAPS, available: !unpaid, setupRequired: setup, ...(territory ? { plan: "autospy_premium" as const, canManageTerritory: true } : {}) }), [setup, unpaid, territory]);
  const value = useMemo(() => ({ caps, call: async (op: string, body: Record<string, unknown>) => fixtureCall(op, body, { setup, territory, offer, variant, action }) }), [caps, setup, territory, offer, variant, action]);
  const sub = pathname.replace(/^\/autospy-fixture/, "") || "/";
  const inventory = sub.startsWith("/inventory");
  const operator = sub.startsWith("/operator");
  return (
    <AutospySourceProvider value={value}>
      <div data-product-surface="dealer" className="flex min-h-screen bg-adm-workspace">
        <FixtureChrome railWidth={Number(sp.get("rail")) || 229} autospy={unpaid ? null : caps} activePath={inventory ? "/inventory" : `/autospy${sub === "/" ? "" : sub}`} storeName="Example INFINITI">
          {operator ? (
            <PageBody><PageHeader title="Platform Console" />{sub.startsWith("/operator/appearance") ? <PlatformAutospyAppearance /> : <PlatformAutospy />}</PageBody>
          ) : inventory ? (
            <PageBody width="wide">
              <PageHeader title="Inventory" description="All vehicles in your inventory with status, pricing and next steps." />
              <section className="flex flex-col gap-3">
                <LocalTabs label="Condition" tabs={[
                  { key: "all", label: "All", to: "/autospy-fixture/inventory", count: 150, active: false },
                  { key: "new", label: "New", to: "/autospy-fixture/inventory", count: 61, active: true },
                  { key: "used", label: "Used", to: "/autospy-fixture/inventory", count: 28, active: false },
                  { key: "cpo", label: "CPO", to: "/autospy-fixture/inventory", count: 61, active: false },
                ]} />
                {!unpaid && <AutospyPricingSwitch caps={caps} active />}
              </section>
            </PageBody>
          ) : (
            <AutospyRoutes />
          )}
        </FixtureChrome>
      </div>
    </AutospySourceProvider>
  );
}
