import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useTenant } from "@/contexts/TenantContext";
import { useViewFixture } from "@/lib/admin/dataSource";
import { adminCommand, adminRead, AdminCommandError, createSameOriginAdminTransport, readStudioProjection, studioRouteEnabled, TransportRefused, type AdminTransport } from "@/lib/marketpass/adminTransport";
import { parseStudioRead, type StudioDocument, type StudioRead } from "@/lib/marketpass/studioDocument";
import { isUuid, parseStudioProjection, type StudioProjection } from "@/lib/marketpass/imageStudio";

export const IMAGE_STUDIO_VIEW_ID = "marketpass-image-studio";

export type StudioLoad =
  | { status: "loading" | "not-connected" | "no-store" | "denied" | "invalid"; projection: null; transport: AdminTransport | null; storeName: string | null; fixture: boolean }
  | { status: "ready"; projection: StudioProjection; transport: AdminTransport | null; storeName: string | null; fixture: boolean };

export interface StudioFixture { storeId: string; storeName: string; projection: unknown; transport?: AdminTransport }

export function useImageStudio(): StudioLoad {
  const fixture = useViewFixture<StudioFixture>(IMAGE_STUDIO_VIEW_ID);
  const live = useLiveImageStudio(!fixture);
  return useMemo<StudioLoad>(() => {
    if (!fixture) return live;
    const p = parseStudioProjection(fixture.projection, fixture.storeId);
    return p
      ? { status: "ready", projection: p, transport: fixture.transport ?? null, storeName: fixture.storeName, fixture: true }
      : { status: "invalid", projection: null, transport: null, storeName: fixture.storeName, fixture: true };
  }, [fixture, live]);
}

const accessToken = async (): Promise<string | null> => {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
};

function useLiveImageStudio(enabled: boolean): StudioLoad {
  const { currentStore } = useTenant();
  const sid = currentStore?.id;
  const storeId = enabled && isUuid(sid) ? sid : null;
  const storeName = currentStore?.name ?? null;
  const connected = enabled && studioRouteEnabled();
  const transport = useMemo(() => (connected ? createSameOriginAdminTransport({ getAccessToken: accessToken }) : null), [connected]);
  const [state, setState] = useState<{ key: string; load: StudioLoad } | null>(null);
  const key = `${storeId}|${connected}`;

  useEffect(() => {
    if (!enabled || !connected || !storeId || !transport) return;
    const controller = new AbortController();
    setState({ key, load: { status: "loading", projection: null, transport, storeName, fixture: false } });
    readStudioProjection(transport, storeId, controller.signal)
      .then((raw) => {
        if (controller.signal.aborted) return;
        const p = parseStudioProjection(raw, storeId);
        setState({ key, load: p ? { status: "ready", projection: p, transport, storeName, fixture: false } : { status: "invalid", projection: null, transport, storeName, fixture: false } });
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        const denied = e instanceof TransportRefused && e.message === "denied";
        setState({ key, load: { status: denied ? "denied" : "not-connected", projection: null, transport, storeName, fixture: false } });
      });
    return () => controller.abort();
  }, [enabled, connected, storeId, transport, key, storeName]);

  if (!enabled) return { status: "loading", projection: null, transport: null, storeName, fixture: false };
  if (!connected) return { status: "not-connected", projection: null, transport: null, storeName, fixture: false };
  if (!storeId) return { status: "no-store", projection: null, transport, storeName, fixture: false };
  return state?.key === key ? state.load : { status: "loading", projection: null, transport, storeName, fixture: false };
}

export type DocumentLoad =
  | { status: "off" | "loading" | "denied" | "unavailable" | "invalid"; read: null }
  | { status: "ready"; read: StudioRead };

/** The persisted Image Studio document (mp_dealer_image_studio). Saving resolves only on a server-confirmed revision. */
export function useStudioDocument(transport: AdminTransport | null, storeId: string | null) {
  const [load, setLoad] = useState<DocumentLoad>({ status: transport && storeId ? "loading" : "off", read: null });
  const seq = useRef(0);
  const path = storeId ? `/api/marketpass/admin/image-studio/${storeId}/document` : null;
  const reload = useCallback(async () => {
    if (!transport || !path || !storeId) { setLoad({ status: "off", read: null }); return; }
    const mine = ++seq.current;
    try {
      const read = parseStudioRead(await adminRead(transport, path), storeId);
      if (mine === seq.current) setLoad(read ? { status: "ready", read } : { status: "invalid", read: null });
    } catch (e) {
      if (mine === seq.current) setLoad({ status: e instanceof AdminCommandError && e.kind === "forbidden" ? "denied" : "unavailable", read: null });
    }
  }, [transport, path, storeId]);
  useEffect(() => { void reload(); return () => { seq.current++; }; }, [reload]);
  const save = useCallback(async (expectedRevision: string, document: StudioDocument): Promise<string> => {
    if (!transport || !path) throw new AdminCommandError("unavailable", "Saving is not connected in this build.");
    const result = (await adminCommand(transport, path, { expectedRevision, document, reason: "Saved from Image Studio" })) as { revision?: unknown } | null;
    if (!result || typeof result.revision !== "string") throw new AdminCommandError("unavailable", "The server answer did not confirm a revision.");
    return result.revision;
  }, [transport, path]);
  // A previous rooftop's response must never be editable under the new
  // rooftop's save URL, even for a render before the reload effect runs.
  const scopedLoad: DocumentLoad = !transport || !storeId ? { status: "off", read: null } :
    load.status === "ready" && load.read.storeId !== storeId ? { status: "loading", read: null } : load;
  return { load: scopedLoad, reload, save };
}
