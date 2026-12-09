// AutoSpy op table. Each handler runs only after resolveCaller granted paid
// access for the caller's tenant and rooftop, and checks its own permission.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { json } from "../_shared/http.ts";
import type { CallerContext } from "./context.ts";

export interface OpArgs {
  ctx: CallerContext;
  body: Record<string, unknown>;
  admin: SupabaseClient;
}

export type OpHandler = (args: OpArgs) => Promise<Response>;

export const forbidden = () => json(403, { error: "forbidden" });

export const OPS: Record<string, OpHandler> = {};
