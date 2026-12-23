import { useEffect, useMemo } from "react";
import Seo from "@/components/Seo";
import InstantStickerFlow from "@/components/instantSticker/flow/InstantStickerFlow";
import { useScanStore } from "@/components/instantSticker/flow/useScanStore";
import { InlineNote } from "@/components/admin/v2/primitives";
import { useAuth } from "@/contexts/AuthContext";
import { useTenant } from "@/contexts/TenantContext";
import { useEntitlements } from "@/hooks/useEntitlements";
import { instantStickerAccess, mayRepurchaseLookup } from "@/lib/instantSticker/access";
import { INSTANT_STICKER_FLAGS } from "@/lib/instantSticker/flags";
import { liveInstantVin, liveInventory, liveStores } from "@/lib/instantSticker/liveAdapters";
import { pageReuseStore } from "@/lib/instantSticker/sessionReuse";
import { localStorePreference, storeIdOf } from "@/lib/instantSticker/store";
import { lazyVinOcr } from "@/lib/instantSticker/vinOcr";
import { hasDealerCapability } from "@/lib/permissions/dealerRoleCapabilities";

// /instant-sticker — scan, read or type a VIN and get its window sticker from
// instant-vin. Off in production: the screen explains that and offers nothing
// to act on. When it is on, instant-vin decides per store whether a lookup
// may run, so the store's permission is left to it here; this screen only
// says which store the scan is for.
export default function InstantSticker() {
  const { user, isAdmin } = useAuth();
  const { member, entitlements, loading } = useEntitlements();
  const { currentStore } = useTenant();
  const tenantId = member?.tenant_id ?? null;
  // A lookup is a purchase: the roles that create documents are the ones allowed to make one.
  const canBuy = hasDealerCapability(member?.role, "can_create_documents", isAdmin);
  // A second, confirmed purchase of a recently decoded VIN is a manager's decision on the server,
  // so only those roles are offered it; anyone else is told a manager can.
  const canRebuy = canBuy && mayRepurchaseLookup(member?.role);
  const access = useMemo(() => instantStickerAccess({
    featureEnabled: INSTANT_STICKER_FLAGS.enabled,
    rooftopPermitted: null,
    autolabelsStatus: entitlements.find((e) => e.app_slug === "autolabels")?.status ?? null,
    canCreateDocuments: canBuy,
  }), [entitlements, canBuy]);
  const canPrint = hasDealerCapability(member?.role, "can_print", isAdmin);
  const preference = useMemo(() => localStorePreference(), []);
  const storeSelection = useScanStore({
    // Switched off, the screen reads nothing, the store list included.
    port: INSTANT_STICKER_FLAGS.enabled ? liveStores : null,
    userId: user?.id ?? null,
    tenantId,
    contextStoreId: currentStore?.id ?? null,
    preference,
  });
  const storeId = storeIdOf(storeSelection.choice);
  const identity = useMemo(
    () => (user && tenantId && storeId !== undefined ? { userId: user.id, tenantId, storeId } : null),
    [user, tenantId, storeId],
  );
  const inventory = useMemo(() => liveInventory(tenantId ?? ""), [tenantId]);
  // The page's one store, shared with /scan, so a VIN decoded there opens here with no second lookup.
  const store = useMemo(() => pageReuseStore(), []);
  const ocr = useMemo(() => lazyVinOcr(), []);
  useEffect(() => () => { void ocr.dispose(); }, [ocr]);

  return (
    <div className="min-h-full bg-adm-workspace">
      <Seo title="Instant Sticker — AutoLabels.io" description="Scan a VIN and build its window sticker." path="/instant-sticker" noindex />
      <div className="mx-auto w-full max-w-[1600px] space-y-5 px-4 py-5 text-adm-ink sm:px-6 lg:px-8 lg:py-7">
        <header>
          <h1 className="text-[28px] font-bold leading-[34px] tracking-[-0.01em] text-adm-ink">Instant Sticker</h1>
          <p className="mt-1.5 text-[15px] leading-[22px] text-adm-muted">Scan, read or type a VIN and see its window sticker on the approved factory template.</p>
        </header>
        {loading ? null : access.denial === "feature_off" ? (
          <InlineNote tone="neutral" title="Instant Sticker is switched off">
            This screen is not available in AutoLabels yet. Window stickers for vehicles in inventory work as before.
          </InlineNote>
        ) : (
          <InstantStickerFlow
            key={user && tenantId ? `${user.id}:${tenantId}` : "none"}
            access={access}
            identity={identity}
            inventory={inventory}
            instantVin={liveInstantVin}
            store={store}
            storeSelection={storeSelection}
            ocr={ocr}
            canPrint={canPrint}
            canRepurchase={canRebuy}
            liveLookups={INSTANT_STICKER_FLAGS.liveProvider}
          />
        )}
      </div>
    </div>
  );
}
