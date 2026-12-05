import { useContext, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { DealerSettingsContext } from "@/contexts/DealerSettingsContext";
import { buildSigningLinkSms, isUsableDealerName } from "@/lib/smsTemplates";

interface SmsResult {
  success: boolean;
  message: string;
}

// SMS hook. Calls the send-sms edge function, which forwards to Signal House.
// Nothing is queued in the browser: a text that was not accepted is reported as failed.
export const useSmsDelivery = () => {
  const [sending, setSending] = useState(false);
  const [lastResult, setLastResult] = useState<SmsResult | null>(null);
  const dealerName = useContext(DealerSettingsContext)?.settings.dealer_name;

  const sendSigningLink = async (phone: string, signingUrl: string, vehicleInfo: string): Promise<SmsResult> => {
    setSending(true);

    const cleaned = phone.replace(/\D/g, "");
    if (cleaned.length < 10) {
      const result = { success: false, message: "Invalid phone number" };
      setLastResult(result);
      setSending(false);
      return result;
    }

    if (!isUsableDealerName(dealerName)) {
      const result = { success: false, message: "Add your dealership name in Settings before sending texts." };
      setLastResult(result);
      setSending(false);
      return result;
    }

    const message = buildSigningLinkSms(dealerName, vehicleInfo, signingUrl);

    try {
      const { data, error } = await supabase.functions.invoke("send-sms", {
        body: { to: cleaned, body: message },
      });
      if (!error && (data as { success?: boolean })?.success) {
        setSending(false);
        const result = { success: true, message: `Text sent to ${formatPhone(cleaned)}.` };
        setLastResult(result);
        return result;
      }
    } catch {
      /* reported as failed below */
    }

    setSending(false);
    const result = { success: false, message: `Text to ${formatPhone(cleaned)} could not be sent. Copy the link or try again.` };
    setLastResult(result);
    return result;
  };

  return { sendSigningLink, sending, lastResult };
};

function formatPhone(digits: string): string {
  if (digits.length === 10) return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  if (digits.length === 11 && digits[0] === "1") return `+1 (${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
  return digits;
}
