import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { type MarketPassPublicContract } from "@/lib/intelligence/marketPass/contracts";

export { asPublicMarketPass } from "@/lib/intelligence/marketPass/publicContract";
import { asPublicMarketPass } from "@/lib/intelligence/marketPass/publicContract";

/**
 * Fetches the public MarketPass contract for a published listing. Off unless
 * `enabled`; a 404 (flag off for the dealer) or any error yields null.
 */
export function useMarketPassAssessment(slug: string, enabled: boolean): MarketPassPublicContract | null {
  const [contract, setContract] = useState<MarketPassPublicContract | null>(null);
  useEffect(() => {
    setContract(null);
    if (!enabled || !slug) return;
    let cancelled = false;
    supabase.functions
      .invoke(`marketpass-assessment?slug=${encodeURIComponent(slug)}`, { method: "GET" })
      .then(({ data, error }) => { if (!cancelled) setContract(error ? null : asPublicMarketPass(data)); })
      .catch(() => { if (!cancelled) setContract(null); });
    return () => { cancelled = true; };
  }, [slug, enabled]);
  return contract;
}
