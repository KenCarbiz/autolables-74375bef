import { useState } from "react";
import { PrintQr } from "@/components/qr/PrintQr";
import { useDealerSettings } from "@/contexts/DealerSettingsContext";
import { useSmsDelivery } from "@/hooks/useSmsDelivery";
import { useLeads } from "@/hooks/useLeads";
import { useTenant } from "@/contexts/TenantContext";
import { supabase } from "@/integrations/supabase/client";
import { formatPhone } from "@/components/addendum/CustomerInfoSection";
import { toast } from "sonner";
import LegalNotice from "@/components/legal/LegalNotice";
import { STAFF_SMS_CONSENT_VERSION, STAFF_SMS_CONSENT_LABEL } from "@/lib/payment/disclosure";
import { recordStaffSmsAttestation } from "@/lib/consentCapture";

interface LeadCaptureModalProps {
  open: boolean;
  addendumId: string | null;
  signingUrl: string;
  vehicleInfo: string;
  vehicleVin?: string;
  onClose: () => void;
}

interface LeadInfo {
  name: string;
  phone: string;
  email: string;
}

const LeadCaptureModal = ({ open, addendumId, signingUrl, vehicleInfo, vehicleVin, onClose }: LeadCaptureModalProps) => {
  const { settings } = useDealerSettings();
  const { currentStore } = useTenant();
  const { sendSigningLink, sending: smsSending, lastResult: smsResult } = useSmsDelivery();
  const { addLead } = useLeads(currentStore?.id || "");
  const [lead, setLead] = useState<LeadInfo>({ name: "", phone: "", email: "" });
  const [captured, setCaptured] = useState(false);
  const [emailing, setEmailing] = useState(false);
  const [staffConfirmedTextConsent, setStaffConfirmedTextConsent] = useState(false);

  if (!open) return null;

  const handleCapture = async () => {
    // Persist to Supabase via useLeads. The tenant_id is auto-filled
    // server-side from the caller's current tenant (set_tenant_id_leads
    // trigger on public.leads).
    const saved = await addLead({
      store_id: currentStore?.id || "",
      name: lead.name,
      phone: lead.phone,
      email: lead.email,
      vehicle_interest: vehicleInfo,
      vehicle_vin: vehicleVin || "",
      source: "qr_scan",
      signing_url: signingUrl,
      status: "new",
      notes: staffConfirmedTextConsent ? `[sms_consent=${STAFF_SMS_CONSENT_VERSION}]` : "",
    });
    if (saved) {
      setCaptured(true);
      if (staffConfirmedTextConsent && saved.id) void recordStaffSmsAttestation({ leadId: saved.id, attestationText: STAFF_SMS_CONSENT_LABEL });
    }
    return saved;
  };

  const handleSms = async () => {
    if (!lead.phone.trim() || !staffConfirmedTextConsent) return;
    await handleCapture();
    await sendSigningLink(lead.phone, signingUrl, vehicleInfo);
  };

  const handleEmail = async () => {
    const to = lead.email.trim();
    if (!to || !addendumId) return;
    setEmailing(true);
    try {
      const saved = captured || await handleCapture();
      if (!saved) {
        toast.error("Save the customer's contact before emailing the link.");
        return;
      }
      const { error } = await supabase.functions.invoke("send-email", {
        body: {
          template: "addendum_signing_link",
          to: [to],
          data: { addendum_id: addendumId },
        },
      });
      if (error) {
        toast.error("Email failed to send. Copy the link or try again.");
        return;
      }
      toast.success(`Signing link emailed to ${to}`);
    } catch {
      toast.error("Email failed to send. Copy the link or try again.");
    } finally {
      setEmailing(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div className="bg-card rounded-2xl p-6 max-w-sm w-full text-center space-y-4" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-bold font-barlow-condensed text-foreground">Customer Signing</h2>

        <div className="flex justify-center py-3">
          <PrintQr value={signingUrl} size={180} />
        </div>
        <p className="text-[10px] text-muted-foreground break-all">{signingUrl}</p>

        {/* Lead capture */}
        <div className="border-t border-border pt-4 space-y-2">
          <p className="text-xs font-semibold text-muted-foreground">Customer Contact (optional lead capture)</p>
          <input
            value={lead.name}
            onChange={(e) => setLead({ ...lead, name: e.target.value })}
            placeholder="Customer name"
            className="w-full px-3 py-2 border border-border-custom rounded-lg text-sm bg-background text-foreground placeholder:text-muted-foreground/50"
          />
          <input
            value={lead.phone}
            onChange={(e) => setLead({ ...lead, phone: formatPhone(e.target.value) })}
            placeholder="(555) 555-5555"
            type="tel"
            className="w-full px-3 py-2 border border-border-custom rounded-lg text-sm bg-background text-foreground placeholder:text-muted-foreground/50"
          />
          <input
            value={lead.email}
            onChange={(e) => setLead({ ...lead, email: e.target.value })}
            placeholder="Email address"
            type="email"
            className="w-full px-3 py-2 border border-border-custom rounded-lg text-sm bg-background text-foreground placeholder:text-muted-foreground/50"
          />

          <div className="flex gap-2 flex-wrap">
            {!captured ? (
              <button
                onClick={handleCapture}
                disabled={!lead.name.trim() && !lead.phone.trim() && !lead.email.trim()}
                className="flex-1 min-w-[90px] py-2 bg-teal text-primary-foreground rounded-lg text-sm font-semibold disabled:opacity-40"
              >
                Save Lead
              </button>
            ) : (
              <p className="flex-1 py-2 text-xs text-teal font-semibold">Lead captured</p>
            )}

            <button
              onClick={handleEmail}
              disabled={emailing || !lead.email.trim() || !addendumId}
              className="flex-1 min-w-[90px] py-2 bg-action text-primary-foreground rounded-lg text-sm font-semibold disabled:opacity-40"
            >
              {emailing ? "Sending…" : "Email Link"}
            </button>

            {settings.feature_sms && (
              <button
                onClick={handleSms}
                disabled={smsSending || !lead.phone.trim() || !staffConfirmedTextConsent}
                className="flex-1 min-w-[90px] py-2 bg-action text-primary-foreground rounded-lg text-sm font-semibold disabled:opacity-40"
              >
                {smsSending ? "Sending…" : "Send SMS"}
              </button>
            )}
          </div>

          {settings.feature_sms && (
            <>
              <label className="flex items-start gap-2 text-left text-[11px] text-foreground leading-snug cursor-pointer">
                <input type="checkbox" checked={staffConfirmedTextConsent} onChange={(e) => setStaffConfirmedTextConsent(e.target.checked)} className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{STAFF_SMS_CONSENT_LABEL}</span>
              </label>
              <LegalNotice sms className="text-[10px] text-muted-foreground leading-snug" />
            </>
          )}
          {smsResult && (
            <p className={`text-[10px] ${smsResult.success ? "text-teal" : "text-red"}`}>
              {smsResult.message}
            </p>
          )}
        </div>

        <div className="flex gap-2 pt-2">
          <button
            onClick={() => navigator.clipboard.writeText(signingUrl).then(() => alert("Link copied!"))}
            className="flex-1 h-10 rounded-lg border-2 border-border text-sm font-semibold text-foreground hover:bg-muted"
          >
            Copy Link
          </button>
          <button onClick={onClose} className="flex-1 h-10 rounded-lg bg-navy text-primary-foreground text-sm font-semibold">
            Close
          </button>
        </div>
      </div>
    </div>
  );
};

export default LeadCaptureModal;
