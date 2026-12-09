import type { StaffCapabilities } from "@/lib/autospy/contracts";
import { SpyHeader, SpyPage } from "@/components/autospy/ui";

export default function AutospyTerritory({ caps }: { caps: StaffCapabilities }) {
  return (
    <SpyPage>
      <SpyHeader caps={caps} eyebrow="Territory" title="Premium territory" />
    </SpyPage>
  );
}
