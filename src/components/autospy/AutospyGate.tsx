import type { ReactNode } from "react";
import NotFound from "@/pages/NotFound";
import { AutospyAccessScreen } from "./AccessScreen";
import { RooftopPicker } from "./RooftopPicker";
import { useAutospyAccess } from "@/hooks/useAutospyCapabilities";
import type { StaffCapabilities } from "@/lib/autospy/contracts";

// Wraps every /autospy route. While the server answer is pending nothing is
// drawn. Without live paid access a direct link draws the subscription-required
// screen (no paid data, no navigation into auto(SPY)); a paid store whose role
// lacks the page gets the ordinary not-found page.
export function AutospyGate({
  allow,
  children,
}: {
  allow?: (caps: StaffCapabilities) => boolean;
  children: (caps: StaffCapabilities) => ReactNode;
}) {
  const access = useAutospyAccess();
  if (access.state === "loading") return null;
  if (access.state === "choose") return <RooftopPicker options={access.options} />;
  if (access.state !== "ready") return <AutospyAccessScreen />;
  if (allow && !allow(access.caps)) return <NotFound />;
  return <>{children(access.caps)}</>;
}
