import { supabase } from "@/integrations/supabase/client";

export type PassportLead = {
  slug: string;
  vin?: string | null;
  intent: string;
  name: string;
  phone?: string | null;
  email?: string | null;
  source: string;
  sub_source: string;
  vehicle_interest: string;
  notes: string;
};

// Saves a shopper's request and alerts the store, or throws. It goes through
// lead-alert because the database refuses lead inserts from a signed-out browser.
export async function submitPassportLead(lead: PassportLead): Promise<void> {
  const { data, error } = await supabase.functions.invoke("lead-alert", { body: { create_lead: true, ...lead } });
  if (error) throw error;
  if ((data as { ok?: boolean } | null)?.ok !== true) throw new Error("lead_not_saved");
}
