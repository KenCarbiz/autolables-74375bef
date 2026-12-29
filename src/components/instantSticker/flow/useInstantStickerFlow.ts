import { useEffect, useMemo, useSyncExternalStore } from "react";
import { InstantStickerFlow, type FlowDeps, type FlowView } from "@/lib/instantSticker/flow";

/**
 * The scan flow for one person in one tenant and store. A switch of either
 * makes a new flow, so nothing of the previous one's scan stays on screen;
 * lookups it already sent finish on their own and are kept under its key.
 */
export function useInstantStickerFlow(deps: FlowDeps): { flow: InstantStickerFlow; view: FlowView } {
  const who = deps.identity ? `${deps.identity.userId}:${deps.identity.tenantId}:${deps.identity.storeId ?? "-"}` : "";
  const { store, inventory, instantVin, registry } = deps;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new flow only for a new person, tenant, store or backend
  const flow = useMemo(() => new InstantStickerFlow(deps), [who, store, inventory, instantVin, registry]);
  useEffect(() => () => flow.dispose(), [flow]);
  useEffect(() => {
    flow.update({ access: deps.access, liveLookups: deps.liveLookups, canRepurchase: deps.canRepurchase });
  }, [flow, deps.access, deps.liveLookups, deps.canRepurchase]);
  const view = useSyncExternalStore(flow.subscribe, flow.getState, flow.getState);
  return { flow, view };
}
