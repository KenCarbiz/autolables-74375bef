import { useMemo } from "react";
import Seo from "@/components/Seo";
import InstantStickerView from "@/components/instantSticker/InstantStickerView";
import { InlineNote } from "@/components/admin/v2/primitives";
import { useAuth } from "@/contexts/AuthContext";
import { useEntitlements } from "@/hooks/useEntitlements";
import { instantStickerAccess } from "@/lib/instantSticker/access";
import { INSTANT_STICKER_FLAGS } from "@/lib/instantSticker/flags";
import { liveIntelligence, liveInventory } from "@/lib/instantSticker/liveAdapters";
import { hasDealerCapability } from "@/lib/permissions/dealerRoleCapabilities";

// /instant-sticker — scan or type a VIN and get its window sticker. Off in
// production: the screen explains that and offers nothing to act on. Rooftop
// permission has no source until the shared VIN service is connected, so it
// is passed as unknown and refused.
export default function InstantSticker() {
  const { isAdmin } = useAuth();
  const { member, entitlements, loading } = useEntitlements();
  const access = useMemo(() => instantStickerAccess({
    featureEnabled: INSTANT_STICKER_FLAGS.enabled,
    rooftopPermitted: null,
    autolabelsStatus: entitlements.find((e) => e.app_slug === "autolabels")?.status ?? null,
    canCreateDocuments: hasDealerCapability(member?.role, "can_create_documents", isAdmin),
  }), [entitlements, member?.role, isAdmin]);
  const canPrint = hasDealerCapability(member?.role, "can_print", isAdmin);

  return (
    <div className="min-h-full bg-adm-workspace">
      <Seo title="Instant Sticker — AutoLabels.io" description="Scan a VIN and build its window sticker." path="/instant-sticker" noindex />
      <div className="mx-auto w-full max-w-[1600px] space-y-5 px-4 py-5 text-adm-ink sm:px-6 lg:px-8 lg:py-7">
        <header>
          <h1 className="text-[28px] font-bold leading-[34px] tracking-[-0.01em] text-adm-ink">Instant Sticker</h1>
          <p className="mt-1.5 text-[15px] leading-[22px] text-adm-muted">Scan or type a VIN and see its window sticker on the approved factory template.</p>
        </header>
        {loading ? null : access.denial === "feature_off" ? (
          <InlineNote tone="neutral" title="Instant Sticker is switched off">
            It has not been turned on for any dealership. Window stickers for vehicles in inventory work as before.
          </InlineNote>
        ) : (
          <InstantStickerView inventory={liveInventory} intelligence={liveIntelligence} access={access} canPrint={canPrint} />
        )}
      </div>
    </div>
  );
}
