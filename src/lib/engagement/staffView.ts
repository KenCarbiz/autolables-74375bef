import { supabase } from "@/integrations/supabase/client";

// Ken's rule: staff previews, opens and watches are not customer metrics. A browser holding a signed-in
// AutoLabels session is a staff view. The session is read locally (no network) and, when present, the
// send travels by fetch carrying that bearer, because a beacon cannot carry a header; the server then
// answers suppressed_by_policy without storing. An expired or invalid token is still a staff view: the
// header's presence is what counts, never its validity.
export async function staffBearer(): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession();
    return data?.session?.access_token ?? null;
  } catch {
    return null;
  }
}
