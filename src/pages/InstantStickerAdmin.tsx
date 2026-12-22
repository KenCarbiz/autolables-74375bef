import Seo from "@/components/Seo";
import { AdminPageContainer } from "@/components/admin/v2/AdminShell";
import { V3Header } from "@/components/admin/v3/AdminV3";
import { StatusChip } from "@/components/admin/v2/primitives";
import InstantStickerAdminPanel from "@/components/instantSticker/InstantStickerAdminPanel";

// /admin/instant-sticker — activation, permissions, budget, provider health,
// data revisions, template coverage and speed for Instant Sticker. Read-only.
export default function InstantStickerAdmin() {
  return (
    <AdminPageContainer className="space-y-5">
      <Seo title="Instant Sticker — Administration" description="Instant Sticker activation, coverage and health." path="/admin/instant-sticker" noindex />
      <V3Header
        crumbs={[{ label: "Administration", href: "/admin" }, { label: "Instant Sticker" }]}
        title="Instant Sticker"
        badge={<StatusChip tone="neutral">Off</StatusChip>}
        description="Scan-to-sticker for vehicles that are not in inventory yet."
      />
      <InstantStickerAdminPanel />
    </AdminPageContainer>
  );
}
