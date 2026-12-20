import { lazy, Suspense } from "react";
import { useAutospyCapabilities } from "@/hooks/useAutospyCapabilities";

const Strip = lazy(() => import("./BriefingStripBody"));

// AL04: a manager's shortcut to the latest morning report on Today. Renders
// nothing at all unless the server granted reports: an unpaid store sees no
// tile, no placeholder and no blank slot.
export function AutospyBriefingStrip() {
  const caps = useAutospyCapabilities();
  if (!caps?.canViewReports) return null;
  return (
    <Suspense fallback={null}>
      <Strip />
    </Suspense>
  );
}
