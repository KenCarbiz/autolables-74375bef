import { useMemo } from "react";
import { StudioSourceProvider, serverSource } from "./studioSource";
import { StudioStoreProvider } from "./studioStore";
import StudioRoutes from "./StudioRoutes";

// Platform-only. Mounted under AdminLayout (AdminGate: user_roles admin), and
// every write goes through the autospy-studio function, which re-checks the
// role. It never reads the selected dealership's AutoSpy subscription.
export default function AutospyStudio() {
  const source = useMemo(() => serverSource(`${window.location.origin}/spy`), []);
  return (
    <StudioSourceProvider value={source}>
      <StudioStoreProvider base="/autospy-studio">
        <StudioRoutes />
      </StudioStoreProvider>
    </StudioSourceProvider>
  );
}
