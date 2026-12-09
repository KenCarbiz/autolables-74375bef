import type { ReactNode } from "react";
import NotFound from "@/pages/NotFound";
import { useAutospyAccess } from "@/hooks/useAutospyCapabilities";
import type { StaffCapabilities } from "@/lib/autospy/contracts";

// Wraps every /autospy route. While the server answer is pending nothing is
// drawn; without live paid access the app's ordinary not-found page is drawn,
// the same page an unknown URL gets, so a deep link discloses nothing.
export function AutospyGate({
  allow,
  children,
}: {
  allow?: (caps: StaffCapabilities) => boolean;
  children: (caps: StaffCapabilities) => ReactNode;
}) {
  const access = useAutospyAccess();
  if (access.state === "loading") return null;
  if (access.state !== "ready" || (allow && !allow(access.caps))) return <NotFound />;
  return <>{children(access.caps)}</>;
}
