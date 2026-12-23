import { useState } from "react";
import Seo from "@/components/Seo";
import { AdminPageContainer } from "@/components/admin/v2/AdminShell";
import { V3Header } from "@/components/admin/v3/AdminV3";
import { InlineNote, StatusChip } from "@/components/admin/v2/primitives";
import InstantStickerAdminPanel from "@/components/instantSticker/InstantStickerAdminPanel";
import { useAuth } from "@/contexts/AuthContext";
import type { Verdict } from "@/lib/instantVinAdmin";

// /admin/instant-sticker: Instant VIN Super Admin controls: activation,
// rooftops, products, caps, pull approvals, reconciliation, the emergency
// shutoff, provider health, latency, reference datasets and template
// coverage. Platform admins only; the functions behind it check the role again.
export default function InstantStickerAdmin() {
  const { isAdmin, loading } = useAuth();
  const [status, setStatus] = useState<Verdict | null>(null);
  return (
    <AdminPageContainer className="space-y-5">
      <Seo title="Instant Sticker — Administration" description="Instant VIN activation, budgets and health." path="/admin/instant-sticker" noindex />
      <V3Header
        crumbs={[{ label: "Administration", href: "/admin" }, { label: "Instant Sticker" }]}
        title="Instant Sticker"
        badge={status ? <StatusChip tone={status.tone}>{status.label}</StatusChip> : undefined}
        description="Scan-to-sticker for vehicles that are not in inventory yet, and the NeoVIN pulls behind it."
      />
      {loading ? null : isAdmin ? (
        <InstantStickerAdminPanel onStatus={setStatus} />
      ) : (
        <InlineNote tone="danger" title="Platform administrators only">
          Instant VIN controls are limited to platform administrators. Nothing was loaded.
        </InlineNote>
      )}
    </AdminPageContainer>
  );
}
