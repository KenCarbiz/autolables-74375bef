import { useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { manualArtworkIntakeEnabled, submitManualArtwork, validManualArtwork, type ManualArtworkReceipt } from "@/lib/marketpass/manualArtworkIntake";

export function ManualArtworkIntake({ fixture }: { fixture: boolean }) {
  const [ticket, setTicket] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<ManualArtworkReceipt | null>(null);
  const [inputVersion, setInputVersion] = useState(0);
  const pending = useRef(false);
  if (fixture || !manualArtworkIntakeEnabled()) return null;
  const id = ticket.trim();
  const clear = () => { setError(null); setReceipt(null); };
  const submit = async () => {
    if (pending.current || !validManualArtwork(id, file)) return;
    pending.current = true; setBusy(true); clear();
    try {
      const result = await submitManualArtwork(id, file, async () => (await supabase.auth.getSession()).data.session?.access_token ?? null);
      setReceipt(result); setFile(null); setInputVersion((v) => v + 1);
    } catch (e) { setError(e instanceof Error ? e.message : "No intake receipt was confirmed."); }
    finally { pending.current = false; setBusy(false); }
  };
  const style = "mt-1 block min-h-11 w-full rounded-[6px] border border-[#D7E1ED] bg-white px-3 py-2 text-[14px] disabled:opacity-50";
  return (
    <form aria-label="Private retail artwork intake" className="mt-4 grid gap-3 rounded-[8px] border border-[#D7E1ED] p-4" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
      <h3 className="text-[15px] font-bold text-[#132A42]">Private retail artwork intake</h3>
      <p className="text-[13px] text-[#52677C]">Staging only. One 1920 × 1280 opaque Retail background PNG up to 2 MiB. Use the intake ticket issued for the exact file. Uploading does not approve or publish artwork.</p>
      <label className="block text-[13px] font-bold text-[#132A42]">Intake ticket
        <input className={style} value={ticket} maxLength={36} autoComplete="off" disabled={busy} onChange={(event) => { setTicket(event.target.value); clear(); }} />
      </label>
      <label className="block text-[13px] font-bold text-[#132A42]">Retail background PNG
        <input key={inputVersion} className={style} type="file" accept="image/png" disabled={busy} onChange={(event) => { setFile(event.target.files?.[0] ?? null); clear(); }} />
      </label>
      <button type="submit" disabled={busy || !validManualArtwork(id, file)} className="min-h-11 w-fit rounded-[6px] bg-[#075BE8] px-4 text-[13px] font-bold text-white disabled:opacity-50">{busy ? "Verifying private intake…" : "Submit for review"}</button>
      {error && <p role="alert" className="text-[13px] text-[#B42332]">{error}</p>}
      {receipt && <p role="status" className="break-words text-[13px] text-[#11734E]">Pending review. Candidate {receipt.candidateId}. SHA-256 {receipt.sha256}. {receipt.replayed ? "Existing receipt returned." : "Private file verified."} Not approved or published.</p>}
    </form>
  );
}
