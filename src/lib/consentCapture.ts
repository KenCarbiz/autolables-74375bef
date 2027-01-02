import { supabase } from "@/integrations/supabase/client";

export type PassportConsentSurface = "passport_test_drive" | "passport_todays_price";

// Best effort: a failure here never blocks the shopper's lead. The server
// derives tenant and store from the listing and verifies the exact text.
export async function recordPassportSmsConsent(args: {
  slug: string;
  surface: PassportConsentSurface;
  phone: string;
  consentText: string;
  interaction: "checkbox" | "submit";
}): Promise<void> {
  try {
    const issued = await supabase.functions.invoke("consent-capture", {
      body: { action: "issue", slug: args.slug, surface: args.surface },
    });
    const nonce = (issued.data as { nonce?: string } | null)?.nonce;
    if (issued.error || !nonce) return;
    await supabase.functions.invoke("consent-capture", {
      body: {
        action: "record",
        nonce,
        slug: args.slug,
        surface: args.surface,
        phone: args.phone,
        consent_text: args.consentText,
        sms_selected: true,
        interaction: args.interaction,
      },
    });
  } catch {
    /* consent evidence is retried by the next submit; the lead already saved */
  }
}

export async function recordStaffSmsAttestation(args: { leadId: string; attestationText: string }): Promise<void> {
  try {
    await supabase.functions.invoke("consent-capture", {
      body: { action: "staff_attest", lead_id: args.leadId, attestation_text: args.attestationText },
    });
  } catch {
    /* the lead is saved; staff can re-confirm on the next send */
  }
}
