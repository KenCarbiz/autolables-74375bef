import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button, Panel, StatusText, type Tone } from "@/components/product";
import { SummaryList, fmtDateTime } from "@/components/detail/parts";
import { formatCents } from "@/lib/finance/fiMath";

// Server-recorded finance evidence for one deal: the terms the customer saw,
// paper signings, customer-copy delivery, refunds and what still blocks
// delivery. Every write goes through a fi_record_* function; the table is
// append-only, so nothing here edits or removes a record.

export const DELIVERY_REASON_LABEL: Record<string, string> = {
  FINANCE_TERMS_MISSING: "No cash, finance or lease terms are recorded for this signed deal.",
  FINANCE_TERMS_ILLUSTRATIVE: "Only illustrative terms are recorded. Record the lender's or lessor's actual terms.",
  FINANCE_TERMS_CHANGED_AFTER_CONSENT: "The terms changed after the customer signed. Revise the deal and have the customer consent again.",
  FINANCE_TERMS_RECORDED_AFTER_CONSENT: "Finance or lease terms were first recorded after the customer signed. Revise the deal and have the customer consent again.",
  COBUYER_NOT_SIGNED: "The co-buyer has not signed.",
  CUSTOMER_COPY_NOT_DELIVERED: "The buyer's signed copy has not been recorded as delivered.",
  COBUYER_COPY_NOT_DELIVERED: "The co-buyer's signed copy has not been recorded as delivered.",
};

export interface TermsToRecord {
  transactionType: "cash" | "finance" | "lease";
  basis: "actual" | "illustrative";
  terms: Record<string, number | string | undefined>;
  assumptions: string | null;
  summary: string;
}

interface FinanceTerms {
  transaction_type: string;
  basis: string;
  method: string;
  terms: Record<string, unknown>;
  computed?: Record<string, number>;
  assumptions?: string;
  recorded_at: string;
}

interface DealStatus {
  finance_terms: FinanceTerms | null;
  blocking_reasons: string[];
  signings: { signer_type: string; signature_type: string | null; signed_at: string }[];
  records: { kind: string; signer_type: string | null; created_at: string; details: Record<string, unknown> }[];
}

type Rpc = { rpc: (f: string, a: unknown) => Promise<{ data: unknown; error: { message?: string } | null }> };
const rpc = (f: string, a: unknown) => (supabase as unknown as Rpc).rpc(f, a);

const inputCls = "w-full rounded-[4px] border border-adm-border bg-adm-surface px-3 py-2 text-[14px]";
const labelCls = "block text-[13px] leading-[18px] text-adm-muted mb-1";

export async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function maskDestination(v: string): string | null {
  const s = v.trim();
  if (!s) return null;
  const at = s.indexOf("@");
  if (at > 0) return `${s[0]}***${s.slice(at)}`;
  const digits = s.replace(/\D/g, "");
  return digits.length >= 4 ? `***-${digits.slice(-4)}` : null;
}

const SERVER_ERROR: [RegExp, string][] = [
  [/not_authorized/, "Only finance and sales managers of this store can record this."],
  [/assumptions_required/, "Describe the assumed rate, term and amount (at least 20 characters)."],
  [/lender_required|lessor_required/, "Name the lender or lessor for actual terms."],
  [/item_election_missing/, "Every optional product needs the customer's written accept or decline."],
  [/already_signed/, "This signer has already signed."],
  [/signer_has_not_signed/, "That signer has not signed yet."],
  [/price_reconciliation_blocked/, "The price check blocks signing on this deal."],
  [/safety_inspection_required/, "The vehicle's safety inspection must be completed first."],
  [/attestation_required|reason_required|note_required/, "Add a fuller note (at least 20 characters)."],
  [/destination_must_be_masked/, "The destination could not be masked."],
  [/_invalid/, "One of the values is out of range."],
];
const explain = (m: string) => SERVER_ERROR.find(([re]) => re.test(m))?.[1] ?? "Not recorded. Nothing changed.";

export default function DealRecordsPanel({
  addendumId, tenantId, hasCobuyer, electable, termsToRecord, onRecorded,
}: {
  addendumId: string;
  tenantId: string;
  hasCobuyer: boolean;
  electable: { id: string; name: string }[];
  termsToRecord: TermsToRecord | null;
  onRecorded: () => void;
}) {
  const [status, setStatus] = useState<DealStatus | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [msg, setMsg] = useState<{ tone: Tone; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await rpc("fi_deal_status", { p_addendum_id: addendumId });
    setUnavailable(!!error);
    setStatus(error ? null : (data as DealStatus | null));
  }, [addendumId]);
  useEffect(() => { void load(); }, [load]);

  const run = async (f: string, args: Record<string, unknown>, ok: string) => {
    setBusy(true);
    const { error } = await rpc(f, args);
    setBusy(false);
    if (error) { setMsg({ tone: "danger", text: explain(error.message || "") }); return false; }
    setMsg({ tone: "success", text: ok });
    void load();
    onRecorded();
    return true;
  };

  // Paper signing
  const [signer, setSigner] = useState<"customer" | "cobuyer">("customer");
  const [signerName, setSignerName] = useState("");
  const [signedAt, setSignedAt] = useState("");
  const [paperReason, setPaperReason] = useState("customer_chose_paper");
  const [attestation, setAttestation] = useState("");
  const [choices, setChoices] = useState<Record<string, "accept" | "decline">>({});
  const [scan, setScan] = useState<File | null>(null);

  const recordPaper = async () => {
    if (!scan) { setMsg({ tone: "danger", text: "Attach the scan of the signed paper." }); return; }
    if (!signedAt) { setMsg({ tone: "danger", text: "Enter when it was signed." }); return; }
    setBusy(true);
    const buf = await scan.arrayBuffer();
    const sha = await sha256Hex(buf);
    const ext = (scan.name.split(".").pop() || "pdf").toLowerCase().replace(/[^a-z0-9]/g, "") || "pdf";
    const path = `${tenantId}/deal-paper/${addendumId}/${sha}.${ext}`;
    const up = await supabase.storage.from("vehicle-docs").upload(path, buf, { contentType: scan.type || "application/pdf", upsert: false });
    setBusy(false);
    if (up.error && !/exists/i.test(up.error.message)) { setMsg({ tone: "danger", text: "The scan did not upload. Nothing was recorded." }); return; }
    const ok = await run("fi_record_paper_signing", {
      p_addendum_id: addendumId, p_signer_type: signer, p_signer_name: signerName.trim(),
      p_signed_at: new Date(signedAt).toISOString(), p_scan_sha256: sha, p_scan_path: path,
      p_selections: choices, p_reason: paperReason, p_attestation: attestation.trim(),
    }, "Paper signing recorded with the scan's fingerprint.");
    if (ok) { setScan(null); setAttestation(""); setChoices({}); }
  };

  // Copy delivery
  const [copySigner, setCopySigner] = useState<"customer" | "cobuyer">("customer");
  const [copyMethod, setCopyMethod] = useState("printed_copy");
  const [copyDest, setCopyDest] = useState("");
  const [copyFile, setCopyFile] = useState<File | null>(null);
  const recordCopy = async () => {
    if (!copyFile) { setMsg({ tone: "danger", text: "Attach the exact document the customer received." }); return; }
    const sha = await sha256Hex(await copyFile.arrayBuffer());
    const masked = copyMethod === "email" || copyMethod === "secure_link" ? maskDestination(copyDest) : null;
    if ((copyMethod === "email" || copyMethod === "secure_link") && !masked) { setMsg({ tone: "danger", text: "Enter the email or phone it went to." }); return; }
    const ok = await run("fi_record_copy_delivery", {
      p_addendum_id: addendumId, p_signer_type: copySigner, p_method: copyMethod, p_document_sha256: sha, p_destination_masked: masked,
    }, "Copy delivery recorded.");
    if (ok) { setCopyFile(null); setCopyDest(""); }
  };

  // Refund or cancellation
  const [refundKind, setRefundKind] = useState("refund");
  const [refundItem, setRefundItem] = useState("");
  const [refundAmount, setRefundAmount] = useState("");
  const [refundReason, setRefundReason] = useState("");
  const recordRefund = async () => {
    const cents = Math.round(Number(refundAmount) * 100);
    if (!Number.isFinite(cents) || cents < 0 || refundAmount.trim() === "") { setMsg({ tone: "danger", text: "Enter the amount." }); return; }
    const ok = await run("fi_record_cancellation", {
      p_addendum_id: addendumId, p_kind: refundKind, p_item_id: refundItem || null, p_amount_cents: cents, p_reason: refundReason.trim(),
    }, refundKind === "refund" ? "Refund recorded." : "Cancellation recorded.");
    if (ok) { setRefundAmount(""); setRefundReason(""); }
  };

  if (unavailable) {
    return <Panel title="Deal records" titleSize="sm" inset="sm"><p className="text-[14px] text-adm-muted">Deal records are not available on this store yet.</p></Panel>;
  }

  const t = status?.finance_terms;
  const reasons = status?.blocking_reasons ?? [];
  const signedSigners = new Set((status?.signings ?? []).map((s) => s.signer_type));

  return (
    <Panel title="Deal records" titleSize="sm" inset="sm" description="What the customer was shown and signed, recorded by the server. Records are never edited; a change is a new record.">
      <div className="grid gap-6">
        <section aria-labelledby="fi-ready">
          <h3 id="fi-ready" className="text-[15px] font-semibold mb-2">Ready for delivery</h3>
          {!status ? <p className="text-[14px] text-adm-muted">Reading.</p>
            : (status.signings ?? []).length === 0 ? <p className="text-[14px] text-adm-muted">Nobody has signed yet, so nothing is checked.</p>
            : reasons.length === 0 ? <StatusText tone="success">Nothing in the deal records blocks delivery.</StatusText>
            : (
              <ul className="grid gap-1 text-[14px]">
                {reasons.map((r) => <li key={r}><StatusText tone="danger">{DELIVERY_REASON_LABEL[r] ?? r}</StatusText></li>)}
              </ul>
            )}
        </section>

        <section aria-labelledby="fi-terms-rec">
          <h3 id="fi-terms-rec" className="text-[15px] font-semibold mb-2">Terms on record</h3>
          {t ? (
            <SummaryList rows={[
              { label: "Deal type", value: t.transaction_type === "cash" ? "Cash" : t.transaction_type === "finance" ? "Finance" : "Lease" },
              { label: "Source", value: t.basis === "actual" ? "Actual terms" : "Illustration (assumed terms)" },
              ...(t.computed?.payment_cents !== undefined ? [{ label: "Monthly payment", value: formatCents(t.computed.payment_cents) }] : []),
              ...(t.computed?.base_payment_cents !== undefined ? [{ label: "Base monthly payment", value: formatCents(t.computed.base_payment_cents) }] : []),
              ...(t.assumptions ? [{ label: "Assumptions", value: t.assumptions }] : []),
              { label: "Recorded", value: fmtDateTime(t.recorded_at) },
            ]} />
          ) : <p className="text-[14px] text-adm-muted">No terms recorded.</p>}
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button variant="secondary" disabled={busy || !termsToRecord} onClick={() => termsToRecord && run("fi_record_finance_terms", {
              p_addendum_id: addendumId, p_transaction_type: termsToRecord.transactionType, p_basis: termsToRecord.basis,
              p_terms: termsToRecord.terms, p_assumptions: termsToRecord.assumptions,
            }, "Terms recorded.")}>Record the terms above</Button>
            <span className="text-[13px] text-adm-muted">{termsToRecord ? termsToRecord.summary : "Complete the cost comparison above to record its terms."}</span>
          </div>
        </section>

        <section aria-labelledby="fi-paper">
          <h3 id="fi-paper" className="text-[15px] font-semibold mb-2">Record a paper signing</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <div><label htmlFor="fi-p-signer" className={labelCls}>Signer</label>
              <select id="fi-p-signer" className={inputCls} value={signer} onChange={(e) => setSigner(e.target.value as "customer" | "cobuyer")}>
                <option value="customer">Buyer</option>{hasCobuyer && <option value="cobuyer">Co-buyer</option>}
              </select></div>
            <div><label htmlFor="fi-p-name" className={labelCls}>Name as signed</label><input id="fi-p-name" className={inputCls} value={signerName} onChange={(e) => setSignerName(e.target.value)} /></div>
            <div><label htmlFor="fi-p-at" className={labelCls}>Signed at</label><input id="fi-p-at" type="datetime-local" className={inputCls} value={signedAt} onChange={(e) => setSignedAt(e.target.value)} /></div>
            <div><label htmlFor="fi-p-why" className={labelCls}>Why paper</label>
              <select id="fi-p-why" className={inputCls} value={paperReason} onChange={(e) => setPaperReason(e.target.value)}>
                <option value="customer_chose_paper">Customer chose paper</option>
                <option value="network_unavailable">Network unavailable</option>
                <option value="accessibility">Accessibility</option>
                <option value="other">Other</option>
              </select></div>
            <div className="sm:col-span-2"><label htmlFor="fi-p-scan" className={labelCls}>Scan of the signed paper</label><input id="fi-p-scan" type="file" accept="application/pdf,image/*" className="text-[14px]" onChange={(e) => setScan(e.target.files?.[0] ?? null)} /></div>
          </div>
          {electable.length > 0 && (
            <fieldset className="mt-3">
              <legend className={labelCls}>The customer's written choice for each optional product (nothing is preselected)</legend>
              <div className="grid gap-2">
                {electable.map((p) => (
                  <div key={p.id} className="flex flex-wrap items-center gap-4 text-[14px]">
                    <span className="min-w-[180px] font-semibold">{p.name}</span>
                    {(["accept", "decline"] as const).map((d) => (
                      <label key={d} className="inline-flex items-center gap-2">
                        <input type="radio" className="h-5 w-5" name={`fi-p-${p.id}`} checked={choices[p.id] === d} onChange={() => setChoices((c) => ({ ...c, [p.id]: d }))} />
                        {d === "accept" ? "Accept" : "Decline"}
                      </label>
                    ))}
                  </div>
                ))}
              </div>
            </fieldset>
          )}
          <label htmlFor="fi-p-att" className={`${labelCls} mt-3`}>Staff attestation: who witnessed it and what was explained</label>
          <input id="fi-p-att" className={inputCls} value={attestation} onChange={(e) => setAttestation(e.target.value)} />
          <div className="mt-3"><Button variant="secondary" disabled={busy} onClick={recordPaper}>{busy ? "Recording" : "Record paper signing"}</Button></div>
        </section>

        <section aria-labelledby="fi-copy">
          <h3 id="fi-copy" className="text-[15px] font-semibold mb-2">Record a customer copy</h3>
          <div className="grid gap-3 sm:grid-cols-4">
            <div><label htmlFor="fi-c-signer" className={labelCls}>For</label>
              <select id="fi-c-signer" className={inputCls} value={copySigner} onChange={(e) => setCopySigner(e.target.value as "customer" | "cobuyer")}>
                <option value="customer" disabled={!signedSigners.has("customer")}>Buyer</option>
                {hasCobuyer && <option value="cobuyer" disabled={!signedSigners.has("cobuyer")}>Co-buyer</option>}
              </select></div>
            <div><label htmlFor="fi-c-method" className={labelCls}>How</label>
              <select id="fi-c-method" className={inputCls} value={copyMethod} onChange={(e) => setCopyMethod(e.target.value)}>
                <option value="printed_copy">Printed copy handed over</option>
                <option value="paper_original">Paper original handed over</option>
                <option value="email">Email</option>
                <option value="secure_link">Secure link by text</option>
              </select></div>
            {(copyMethod === "email" || copyMethod === "secure_link") && (
              <div><label htmlFor="fi-c-dest" className={labelCls}>Sent to (stored masked)</label><input id="fi-c-dest" className={inputCls} value={copyDest} onChange={(e) => setCopyDest(e.target.value)} /></div>
            )}
            <div><label htmlFor="fi-c-file" className={labelCls}>The document they received</label><input id="fi-c-file" type="file" accept="application/pdf,image/*" className="text-[14px]" onChange={(e) => setCopyFile(e.target.files?.[0] ?? null)} /></div>
          </div>
          <div className="mt-3"><Button variant="secondary" disabled={busy || signedSigners.size === 0} onClick={recordCopy}>Record copy delivery</Button></div>
        </section>

        <section aria-labelledby="fi-refund">
          <h3 id="fi-refund" className="text-[15px] font-semibold mb-2">Record a cancellation or refund</h3>
          <div className="grid gap-3 sm:grid-cols-4">
            <div><label htmlFor="fi-r-kind" className={labelCls}>Kind</label>
              <select id="fi-r-kind" className={inputCls} value={refundKind} onChange={(e) => setRefundKind(e.target.value)}>
                <option value="refund">Refund</option><option value="cancellation">Cancellation</option>
              </select></div>
            <div><label htmlFor="fi-r-item" className={labelCls}>Product</label>
              <select id="fi-r-item" className={inputCls} value={refundItem} onChange={(e) => setRefundItem(e.target.value)}>
                <option value="">Whole deal</option>
                {electable.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select></div>
            <div><label htmlFor="fi-r-amt" className={labelCls}>Amount</label><input id="fi-r-amt" inputMode="decimal" className={inputCls} value={refundAmount} onChange={(e) => setRefundAmount(e.target.value)} /></div>
            <div><label htmlFor="fi-r-why" className={labelCls}>Reason</label><input id="fi-r-why" className={inputCls} value={refundReason} onChange={(e) => setRefundReason(e.target.value)} /></div>
          </div>
          <div className="mt-3"><Button variant="secondary" disabled={busy} onClick={recordRefund}>Record</Button></div>
        </section>

        {msg && <StatusText tone={msg.tone}>{msg.text}</StatusText>}

        {(status?.records ?? []).length > 0 && (
          <section aria-labelledby="fi-history">
            <h3 id="fi-history" className="text-[15px] font-semibold mb-2">History</h3>
            <ul className="grid gap-1 text-[14px]">
              {(status?.records ?? []).map((r, i) => (
                <li key={i}>
                  <span className="font-semibold">{r.kind.replace(/_/g, " ")}</span>
                  {r.signer_type ? ` (${r.signer_type === "customer" ? "buyer" : "co-buyer"})` : ""}
                  <span className="text-adm-muted"> {fmtDateTime(r.created_at)}</span>
                  {typeof r.details.amount_cents === "number" ? ` ${formatCents(r.details.amount_cents)}` : ""}
                  {typeof r.details.method === "string" ? ` by ${String(r.details.method).replace(/_/g, " ")}` : ""}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Panel>
  );
}
