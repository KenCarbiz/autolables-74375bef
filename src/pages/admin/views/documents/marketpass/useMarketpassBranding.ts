import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useTenant } from "@/contexts/TenantContext";
import { useViewFixture } from "@/lib/admin/dataSource";
import {
  SAVE_ERROR_TEXT, parseBrandingScopes, parseBrandingState, saveErrorKind, scopesFromGroupState,
  type BrandingLevel, type BrandingScopes, type SaveErrorKind,
} from "@/lib/admin/marketpassBranding";

type RpcResult = { data: unknown; error: { message?: string; code?: string } | null };
interface RpcClient { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<RpcResult> }

export interface MarketpassBrandingData {
  status: "loading" | "ready" | "failed" | "no-tenant";
  error: string | null;
  tenantId: string | null;
  tenantName: string | null;
  /** The app's current store, used to open on the rooftop the admin is working in. */
  currentStoreId: string | null;
  scopes: BrandingScopes | null;
  reload: () => Promise<void>;
  /** Saves `variantId` (null clears) at one level, at the revision the editor loaded. */
  save: (level: BrandingLevel, storeId: string | null, variantId: string | null) => Promise<{ ok: true } | { ok: false; kind: SaveErrorKind; message: string }>;
}

const client = supabase as unknown as RpcClient;

export const MARKETPASS_BRANDING_VIEW_ID = "marketpass-branding";

const scopesOf = (raw: unknown): BrandingScopes | null => {
  const scopes = parseBrandingScopes(raw);
  if (scopes) return scopes;
  const group = parseBrandingState(raw);
  return group ? scopesFromGroupState(group) : null;
};

export function useMarketpassBranding(): MarketpassBrandingData {
  const fixture = useViewFixture<Record<string, unknown>>(MARKETPASS_BRANDING_VIEW_ID);
  const live = useLiveMarketpassBranding(!fixture);
  if (!fixture) return live;
  return {
    status: "ready", error: null, tenantId: String(fixture.tenant_id), tenantName: String(fixture.tenant_name ?? ""),
    currentStoreId: typeof fixture.current_store_id === "string" ? fixture.current_store_id : null,
    scopes: scopesOf(fixture), reload: async () => {},
    save: async () => ({ ok: false, kind: "other", message: "Design fixture: saving is disabled." }),
  };
}

function useLiveMarketpassBranding(enabled: boolean): MarketpassBrandingData {
  const { tenant, currentStore } = useTenant();
  const tenantId = enabled && tenant?.id && tenant.id !== "house" ? tenant.id : null;
  const [status, setStatus] = useState<MarketpassBrandingData["status"]>("loading");
  const [error, setError] = useState<string | null>(null);
  const [scopes, setScopes] = useState<BrandingScopes | null>(null);
  // Responses for a dealership the admin has since switched away from are discarded.
  const current = useRef<string | null>(tenantId);
  current.current = tenantId;

  const reload = useCallback(async () => {
    if (!tenantId) { setStatus("no-tenant"); setScopes(null); return; }
    const asked = tenantId;
    setStatus("loading");
    let res = await client.rpc("get_marketpass_branding_scopes", { _tenant_id: asked });
    // A server without rooftop settings still has the group and platform levels.
    if (res.error && saveErrorKind(res.error) === "missing_backend") {
      res = await client.rpc("get_marketpass_branding", { _tenant_id: asked });
    }
    if (current.current !== asked) return;
    const parsed = res.error ? null : scopesOf(res.data);
    if (!parsed) {
      const kind = saveErrorKind(res.error);
      setError(kind === "missing_backend"
        ? "MarketPASS Branding settings are not installed on the server yet."
        : kind === "forbidden" ? "You are not a member of this dealership." : "MarketPASS Branding could not be loaded.");
      setStatus("failed");
      setScopes(null);
      return;
    }
    setScopes(parsed);
    setError(null);
    setStatus("ready");
  }, [tenantId]);

  useEffect(() => { void reload(); }, [reload]);

  const save = useCallback<MarketpassBrandingData["save"]>(async (level, storeId, variantId) => {
    if (!tenantId || !scopes) return { ok: false, kind: "other", message: SAVE_ERROR_TEXT.other };
    const asked = tenantId;
    let res: RpcResult;
    if (level === "rooftop") {
      const store = scopes.stores.find((s) => s.storeId === storeId);
      if (!store) return { ok: false, kind: "other", message: SAVE_ERROR_TEXT.other };
      res = await client.rpc("save_marketpass_rooftop_branding", {
        _tenant_id: asked, _store_id: store.storeId, _variant_id: variantId, _expected_revision: store.overrideRevision,
      });
    } else {
      res = await client.rpc("save_marketpass_branding", {
        _tenant_id: level === "system" ? null : asked,
        _variant_id: variantId,
        _expected_revision: level === "system" ? scopes.systemRevision : scopes.groupRevision,
      });
    }
    if (res.error) {
      const kind = saveErrorKind(res.error);
      if (kind === "stale" && current.current === asked) await reload();
      return { ok: false, kind, message: SAVE_ERROR_TEXT[kind] };
    }
    if (current.current === asked) await reload();
    return { ok: true };
  }, [tenantId, scopes, reload]);

  return { status, error, tenantId, tenantName: tenant?.name ?? null, currentStoreId: currentStore?.id ?? null, scopes, reload, save };
}
