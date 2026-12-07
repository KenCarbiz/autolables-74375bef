import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useTenant } from "@/contexts/TenantContext";
import { useViewFixture } from "@/lib/admin/dataSource";
import { SAVE_ERROR_TEXT, parseBrandingState, saveErrorKind, type BrandingState, type SaveErrorKind } from "@/lib/admin/marketpassBranding";

type RpcResult = { data: unknown; error: { message?: string; code?: string } | null };
interface RpcClient { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<RpcResult> }

export type BrandingScope = "dealership" | "system";

export interface MarketpassBrandingData {
  status: "loading" | "ready" | "failed" | "no-tenant";
  error: string | null;
  tenantId: string | null;
  tenantName: string | null;
  state: BrandingState | null;
  reload: () => Promise<void>;
  /** Saves `variantId` (null clears) for the scope at the revision the editor loaded. */
  save: (scope: BrandingScope, variantId: string | null) => Promise<{ ok: true } | { ok: false; kind: SaveErrorKind; message: string }>;
}

const client = supabase as unknown as RpcClient;

export const MARKETPASS_BRANDING_VIEW_ID = "marketpass-branding";

export function useMarketpassBranding(): MarketpassBrandingData {
  const fixture = useViewFixture<Record<string, unknown>>(MARKETPASS_BRANDING_VIEW_ID);
  const live = useLiveMarketpassBranding(!fixture);
  if (!fixture) return live;
  return {
    status: "ready", error: null, tenantId: String(fixture.tenant_id), tenantName: String(fixture.tenant_name ?? ""),
    state: parseBrandingState(fixture), reload: async () => {},
    save: async () => ({ ok: false, kind: "other", message: "Design fixture: saving is disabled." }),
  };
}

function useLiveMarketpassBranding(enabled: boolean): MarketpassBrandingData {
  const { tenant } = useTenant();
  const tenantId = enabled && tenant?.id && tenant.id !== "house" ? tenant.id : null;
  const [status, setStatus] = useState<MarketpassBrandingData["status"]>("loading");
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<BrandingState | null>(null);
  // Responses for a dealership the admin has since switched away from are discarded.
  const current = useRef<string | null>(tenantId);
  current.current = tenantId;

  const reload = useCallback(async () => {
    if (!tenantId) { setStatus("no-tenant"); setState(null); return; }
    const asked = tenantId;
    setStatus("loading");
    const res = await client.rpc("get_marketpass_branding", { _tenant_id: asked });
    if (current.current !== asked) return;
    const parsed = res.error ? null : parseBrandingState(res.data);
    if (!parsed) {
      const kind = saveErrorKind(res.error);
      setError(kind === "missing_backend"
        ? "MarketPASS Branding settings are not installed on the server yet."
        : kind === "forbidden" ? "You are not a member of this dealership." : "MarketPASS Branding could not be loaded.");
      setStatus("failed");
      setState(null);
      return;
    }
    setState(parsed);
    setError(null);
    setStatus("ready");
  }, [tenantId]);

  useEffect(() => { void reload(); }, [reload]);

  const save = useCallback<MarketpassBrandingData["save"]>(async (scope, variantId) => {
    if (!tenantId || !state) return { ok: false, kind: "other", message: SAVE_ERROR_TEXT.other };
    const asked = tenantId;
    const res = await client.rpc("save_marketpass_branding", {
      _tenant_id: scope === "system" ? null : asked,
      _variant_id: variantId,
      _expected_revision: scope === "system" ? state.systemRevision : state.overrideRevision,
    });
    if (res.error) {
      const kind = saveErrorKind(res.error);
      if (kind === "stale" && current.current === asked) await reload();
      return { ok: false, kind, message: SAVE_ERROR_TEXT[kind] };
    }
    if (current.current === asked) await reload();
    return { ok: true };
  }, [tenantId, state, reload]);

  return { status, error, tenantId, tenantName: tenant?.name ?? null, state, reload, save };
}
