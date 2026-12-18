import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button, Panel, StatusText, Td, Th, WorkTable, type Tone } from "@/components/product";
import { SummaryList, fmtDateTime } from "@/components/detail/parts";
import {
  compareFinancedProducts,
  formatCents,
  leasePayment,
  loanSchedule,
  RECONCILIATION_REASON_MIN,
  toCents,
  type Cents,
} from "@/lib/finance/fiMath";
import DealRecordsPanel, { type TermsToRecord } from "@/components/deals/DealRecordsPanel";
import { classifyProducts, latestElections, PRODUCT_CLASS_LABEL, type ElectionEvent, type SnapshotProduct } from "@/lib/finance/dealProducts";

// F&I workbench for one deal (the addendum). It records the price
// reconciliation through the server, shows each product's class and the
// customer's own elections, and works the cost comparison in cents. Nothing
// here signs, elects for the customer, or changes a price.

interface AddendumRow {
  id: string;
  tenant_id: string;
  vehicle_vin: string | null;
  selling_price: number | null;
  vehicle_price: number | null;
  products_snapshot: SnapshotProduct[] | null;
  customer_name: string | null;
  customer_signed_at: string | null;
  cobuyer_name: string | null;
  cobuyer_signed_at: string | null;
  esign_consent: unknown;
}

interface Reconciliation {
  id: string;
  created_at: string;
  outcome: "matches_advertised" | "below_advertised" | "above_advertised" | "no_website_evidence";
  evidence_basis: string;
  evidence_captured_at: string | null;
  advertised_cents: number | null;
  feed_reference_cents: number | null;
  agreed_cents: number;
  mandatory_charges_cents: number;
  difference_cents: number | null;
  blocks_finalization: boolean;
  reason: string | null;
}

interface ApprovalRow { reconciliation_id: string; approver_role: string; reason: string; created_at: string }

interface SigningRow { signer_type: string; signer_name: string | null; signed_at: string; server_ip: string | null }

const OUTCOME: Record<Reconciliation["outcome"], { label: string; tone: Tone }> = {
  matches_advertised: { label: "Matches advertised price", tone: "success" },
  below_advertised: { label: "Below advertised (negotiated)", tone: "success" },
  above_advertised: { label: "Above advertised: blocked", tone: "danger" },
  no_website_evidence: { label: "No advertised-price evidence", tone: "warning" },
};

const BASIS: Record<string, string> = {
  dealer_page_observation: "Dealer website, observed",
  dealer_confirmation: "Dealer confirmation",
  feed_reference_only: "Inventory feed only (reference, not proof)",
  none: "Nothing on file",
};

const inputCls = "w-full rounded-[4px] border border-adm-border bg-adm-surface px-3 py-2 text-[14px] tabular-nums";
const labelCls = "block text-[13px] leading-[18px] text-adm-muted mb-1";

const dollars = (c: Cents | null | undefined) => (c === null || c === undefined ? "" : (c / 100).toFixed(2));

export default function FinanceWorkbench({ addendumId }: { addendumId: string }) {
  const [addendum, setAddendum] = useState<AddendumRow | null>(null);
  const [recs, setRecs] = useState<Reconciliation[]>([]);
  const [events, setEvents] = useState<ElectionEvent[]>([]);
  const [signings, setSignings] = useState<SigningRow[]>([]);
  const [approvals, setApprovals] = useState<ApprovalRow[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState({ recs: false, events: false });

  const load = useCallback(async () => {
    setLoading(true);
    const sb = supabase as unknown as { from: (t: string) => any };
    const [a, r, e, s, ap] = await Promise.all([
      sb.from("addendums").select("id, tenant_id, vehicle_vin, selling_price, vehicle_price, products_snapshot, customer_name, customer_signed_at, cobuyer_name, cobuyer_signed_at, esign_consent").eq("id", addendumId).maybeSingle(),
      sb.from("deal_price_reconciliations").select("*").eq("addendum_id", addendumId).order("created_at", { ascending: false }).limit(20),
      sb.from("consent_item_events").select("item_id, signer_type, decision, decided_at").eq("addendum_id", addendumId),
      sb.from("addendum_signings").select("signer_type, signer_name, signed_at, server_ip").eq("addendum_id", addendumId).order("signed_at", { ascending: true }),
      sb.from("deal_price_reconciliation_approvals").select("reconciliation_id, approver_role, reason, created_at").eq("addendum_id", addendumId),
    ]);
    if (a.error || !a.data) {
      setLoadError("This deal could not be read.");
    } else {
      setLoadError(null);
      setAddendum(a.data as AddendumRow);
    }
    // A table that is not there yet (migration pending) reads as unavailable, never as empty.
    setRecs(r.error ? [] : (r.data as Reconciliation[]));
    setEvents(e.error ? [] : (e.data as ElectionEvent[]));
    setSignings(s.error ? [] : (s.data as SigningRow[]));
    setApprovals(ap.error ? [] : (ap.data as ApprovalRow[]));
    setUnavailable({ recs: !!r.error, events: !!e.error });
    setLoading(false);
  }, [addendumId]);

  useEffect(() => { void load(); }, [load]);

  const products = useMemo(() => classifyProducts(addendum?.products_snapshot), [addendum]);
  const elections = useMemo(() => latestElections(events), [events]);
  const docFeeCents = products.filter((p) => p.cls === "mandatory_charge").reduce((s, p) => s + p.priceCents, 0);
  const sellingCents = toCents(addendum?.selling_price ?? addendum?.vehicle_price ?? null);

  // Reconciliation form
  const [agreedDraft, setAgreedDraft] = useState<{ dealId: string; value: string } | null>(null);
  // Derive the initial price during render, not in a later effect. An explicit
  // user edit (including clearing the field) takes precedence for this deal.
  const agreed = agreedDraft?.dealId === addendumId ? agreedDraft.value : dollars(sellingCents);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<{ tone: Tone; text: string } | null>(null);

  const record = async () => {
    if (loading || addendum?.id !== addendumId || saving) return;
    const agreedCents = toCents(agreed);
    if (agreedCents === null || agreedCents < 0) { setSaveMsg({ tone: "danger", text: "Enter the agreed vehicle price." }); return; }
    setSaving(true);
    const charges = products.filter((p) => p.cls === "mandatory_charge").map((p) => ({ label: p.name, cents: p.priceCents }));
    const { data, error } = await (supabase as unknown as { rpc: (f: string, a: unknown) => Promise<{ data: any; error: { message?: string } | null }> })
      .rpc("fi_record_price_reconciliation", { p_addendum_id: addendumId, p_agreed_cents: agreedCents, p_mandatory_charges: charges, p_reason: reason.trim() || null });
    setSaving(false);
    if (error) {
      const m = error.message || "";
      setSaveMsg({ tone: "danger", text: /not_authorized/.test(m) ? "Only finance and sales managers of this store can record a reconciliation." : "The reconciliation was not recorded. Nothing changed." });
      return;
    }
    const o = OUTCOME[(data?.outcome as Reconciliation["outcome"]) || "no_website_evidence"];
    setSaveMsg({ tone: data?.blocks_finalization ? "danger" : "success", text: `Recorded: ${o.label}.${data?.blocks_finalization ? " This deal cannot be finalized on this price." : ""}` });
    setReason("");
    void load();
  };

  // Manager approval of a blocked reconciliation
  const [approveReason, setApproveReason] = useState("");
  const [approving, setApproving] = useState(false);
  const [approveMsg, setApproveMsg] = useState<{ tone: Tone; text: string } | null>(null);
  const approve = async (reconciliationId: string) => {
    if (approveReason.trim().length < RECONCILIATION_REASON_MIN) {
      setApproveMsg({ tone: "danger", text: `Explain the approved difference in at least ${RECONCILIATION_REASON_MIN} characters.` });
      return;
    }
    setApproving(true);
    const { error } = await (supabase as unknown as { rpc: (f: string, a: unknown) => Promise<{ error: { message?: string } | null }> })
      .rpc("fi_approve_price_reconciliation", { p_reconciliation_id: reconciliationId, p_reason: approveReason.trim() });
    setApproving(false);
    if (error) {
      const m = error.message || "";
      setApproveMsg({ tone: "danger", text:
        /approver_must_differ/.test(m) ? "A different manager must approve: the person who recorded the check cannot approve it."
        : /not_authorized/.test(m) ? "Only the owner, an admin, the general manager or a GSM can approve a price difference."
        : /superseded/.test(m) ? "A newer check was recorded. Reload and review the latest one."
        : "The approval was not recorded. Nothing changed." });
      return;
    }
    setApproveMsg({ tone: "success", text: "Approved. The deal can be signed and cleared on this price." });
    setApproveReason("");
    void load();
  };

  // Cost comparison
  const [mode, setMode] = useState<"cash" | "finance" | "lease">("finance");
  const [termsSource, setTermsSource] = useState<"actual" | "illustration">("actual");
  const [apr, setApr] = useState("");
  const [term, setTerm] = useState("60");
  const [down, setDown] = useState("0");
  const [capCost, setCapCost] = useState("");
  const [residual, setResidual] = useState("");
  const [mf, setMf] = useState("");
  const [lender, setLender] = useState("");

  const latest = recs[0] || null;
  const agreedForMath = latest?.agreed_cents ?? sellingCents ?? null;
  const electable = products.filter((p) => p.cls === "optional" || p.cls === "added_to_price");
  const accepted = electable.filter((p) => elections.get(p.id)?.customer?.decision === "accept");
  const compareSet = accepted.length ? accepted : electable;

  const financeView = (() => {
    const aprN = Number(apr), termN = Number(term), downC = toCents(down) ?? 0;
    if (agreedForMath === null || apr === "" || !Number.isFinite(aprN) || !Number.isInteger(termN)) return null;
    const base = agreedForMath + docFeeCents - downC;
    if (base < 0) return null;
    try {
      return { base, cmp: compareFinancedProducts(base, compareSet.map((p) => ({ id: p.id, name: p.name, priceCents: p.priceCents })), aprN, termN), loan: loanSchedule(base, aprN, termN) };
    } catch { return null; }
  })();

  const leaseView = (() => {
    const cap = toCents(capCost), res = toCents(residual), mfN = Number(mf), termN = Number(term);
    if (cap === null || res === null || mf === "" || !Number.isFinite(mfN) || !Number.isInteger(termN)) return null;
    try { return leasePayment({ adjustedCapCostCents: cap, residualCents: res, moneyFactor: mfN, termMonths: termN }); } catch { return null; }
  })();

  const termsToRecord: TermsToRecord | null = (() => {
    if (mode === "cash") {
      if (agreedForMath === null) return null;
      const total = agreedForMath + docFeeCents;
      return { transactionType: "cash", basis: "actual", terms: { cash_price_cents: total }, assumptions: null, summary: `Cash, ${formatCents(total)} before optional products and taxes.` };
    }
    if (mode === "finance") {
      if (!financeView) return null;
      const illustrative = termsSource === "illustration";
      return {
        transactionType: "finance", basis: illustrative ? "illustrative" : "actual",
        terms: { amount_financed_cents: financeView.base, apr_percent: Number(apr), term_months: Number(term), ...(lender.trim() ? { lender: lender.trim() } : {}) },
        assumptions: illustrative ? `Assumed ${apr}% APR for ${term} months on ${formatCents(financeView.base)} financed, before taxes` : null,
        summary: `${illustrative ? "Illustration" : "Actual"}: ${formatCents(financeView.loan.paymentCents)} a month for ${term} months.`,
      };
    }
    if (!leaseView) return null;
    return {
      transactionType: "lease", basis: "actual",
      terms: { adjusted_cap_cost_cents: leaseView.adjustedCapCostCents, residual_cents: leaseView.residualCents, money_factor: leaseView.moneyFactor, term_months: leaseView.termMonths, ...(lender.trim() ? { lessor: lender.trim() } : {}) },
      assumptions: null,
      summary: `Lease: ${formatCents(leaseView.basePaymentCents)} base a month for ${leaseView.termMonths} months.`,
    };
  })();

  if (loading && !addendum) return <Panel title="Finance" titleSize="sm" inset="sm"><p className="text-[14px] text-adm-muted">Reading the deal.</p></Panel>;
  if (loadError || !addendum) return <Panel title="Finance" titleSize="sm" inset="sm"><p className="text-[14px] text-adm-muted">{loadError}</p></Panel>;

  const customerSigned = signings.find((s) => s.signer_type === "customer");
  const cobuyerSigned = signings.find((s) => s.signer_type === "cobuyer");

  return (
    <div className="grid gap-6">
      <Panel title="Price reconciliation" titleSize="sm" inset="sm" description="The server finds the advertised price the store can prove for this vehicle and compares it with the agreed price. A lower negotiated price passes. A failed or unexplained check blocks customer signing and delivery until a different authorized manager approves it with a documented reason.">
        {unavailable.recs ? (
          <p className="text-[14px] text-adm-muted">Price reconciliation is not available on this store yet.</p>
        ) : latest ? (
          <div className="mb-4">
            <StatusText tone={OUTCOME[latest.outcome].tone}>{OUTCOME[latest.outcome].label}</StatusText>
            <SummaryList
              className="mt-2"
              rows={[
                { label: "Advertised price (evidence)", value: latest.advertised_cents === null ? "None on file" : formatCents(latest.advertised_cents) },
                { label: "Evidence", value: `${BASIS[latest.evidence_basis] || latest.evidence_basis}${latest.evidence_captured_at ? `, ${fmtDateTime(latest.evidence_captured_at)}` : ""}` },
                ...(latest.feed_reference_cents !== null ? [{ label: "Feed price (reference only)", value: formatCents(latest.feed_reference_cents) }] : []),
                { label: "Agreed vehicle price", value: formatCents(latest.agreed_cents) },
                { label: "Difference", value: latest.difference_cents === null ? "Not comparable" : formatCents(latest.difference_cents) },
                { label: "Mandatory charges (listed separately)", value: formatCents(latest.mandatory_charges_cents) },
                { label: "Recorded", value: fmtDateTime(latest.created_at) },
                ...(latest.reason ? [{ label: "Resolution note", value: latest.reason }] : []),
              ]}
            />
            {(() => {
              const ap = approvals.find((x) => x.reconciliation_id === latest.id);
              if (ap) return <p className="mt-3 text-[14px]"><StatusText tone="success">Approved by {ap.approver_role.replace(/_/g, " ")}</StatusText> <span className="text-adm-muted">{fmtDateTime(ap.created_at)}: {ap.reason}</span></p>;
              if (!latest.blocks_finalization) return null;
              return (
                <div className="mt-3 grid gap-2">
                  <StatusText tone="danger">Customer signing and delivery clearance are blocked on this price.</StatusText>
                  <label htmlFor="fi-approve" className={labelCls}>Manager approval of a legitimate difference (a different manager from the one who recorded it)</label>
                  <input id="fi-approve" className={inputCls} value={approveReason} onChange={(e) => setApproveReason(e.target.value)} />
                  <div className="flex flex-wrap items-center gap-3">
                    <Button variant="secondary" onClick={() => approve(latest.id)} disabled={approving}>{approving ? "Approving" : "Approve difference"}</Button>
                    {approveMsg && <StatusText tone={approveMsg.tone}>{approveMsg.text}</StatusText>}
                  </div>
                </div>
              );
            })()}
          </div>
        ) : (
          <p className="mb-4 text-[14px] text-adm-muted">No reconciliation recorded for this deal yet.</p>
        )}
        {!unavailable.recs && (
          <div className="grid gap-3 sm:grid-cols-[200px_minmax(0,1fr)] sm:items-end">
            <div>
              <label htmlFor="fi-agreed" className={labelCls}>Agreed vehicle price</label>
              <input id="fi-agreed" inputMode="decimal" className={inputCls} value={agreed} onChange={(e) => setAgreedDraft({ dealId: addendumId, value: e.target.value })} />
            </div>
            <div>
              <label htmlFor="fi-reason" className={labelCls}>Resolution note (required when there is no advertised-price evidence, at least {RECONCILIATION_REASON_MIN} characters)</label>
              <input id="fi-reason" className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
            <div className="sm:col-span-2 flex flex-wrap items-center gap-3">
              <Button variant="primary" onClick={record} disabled={saving || loading || addendum.id !== addendumId}>{saving ? "Recording" : "Record reconciliation"}</Button>
              <span className="text-[13px] text-adm-muted">Mandatory charges sent with it: {docFeeCents ? formatCents(docFeeCents) : "none on the addendum"}.</span>
              {saveMsg && <StatusText tone={saveMsg.tone}>{saveMsg.text}</StatusText>}
            </div>
          </div>
        )}
      </Panel>

      <Panel title="Products and customer elections" titleSize="sm" inset="sm" flush>
        <div className="px-4 pb-4">
          {products.length === 0 ? (
            <p className="text-[14px] text-adm-muted">No products on this addendum.</p>
          ) : (
            <WorkTable caption="Products on this deal and each signer's own election" minWidth={640}>
              <thead><tr><Th>Product</Th><Th>Price</Th><Th>Class</Th><Th>Buyer</Th>{addendum.cobuyer_name ? <Th>Co-buyer</Th> : null}</tr></thead>
              <tbody>
                {products.map((p) => {
                  const e = elections.get(p.id);
                  const electableRow = p.cls === "optional" || p.cls === "added_to_price";
                  const cell = (ev?: ElectionEvent) => !electableRow
                    ? <span className="text-adm-muted">Not elected</span>
                    : unavailable.events ? <span className="text-adm-muted">Unavailable</span>
                    : ev ? <StatusText tone={ev.decision === "accept" ? "success" : "neutral"}>{ev.decision === "accept" ? "Accepted" : "Declined"}</StatusText>
                    : <StatusText tone="warning">Undecided</StatusText>;
                  return (
                    <tr key={p.id}>
                      <Td className="font-semibold">{p.name}</Td>
                      <Td className="tabular-nums whitespace-nowrap">{formatCents(p.priceCents)}</Td>
                      <Td>{PRODUCT_CLASS_LABEL[p.cls]}</Td>
                      <Td>{cell(e?.customer)}</Td>
                      {addendum.cobuyer_name ? <Td>{cell(e?.cobuyer)}</Td> : null}
                    </tr>
                  );
                })}
              </tbody>
            </WorkTable>
          )}
          <p className="mt-2 text-[12px] leading-[18px] text-adm-muted">Elections come only from the customer's own signing. Installed does not mean required: a declined item is not charged.</p>
        </div>
      </Panel>

      <Panel title="Cost comparison" titleSize="sm" inset="sm">
        <div className="flex flex-wrap gap-2 mb-4" role="radiogroup" aria-label="Deal type">
          {(["cash", "finance", "lease"] as const).map((m) => (
            <Button key={m} variant={mode === m ? "primary" : "secondary"} size="sm" role="radio" aria-checked={mode === m} onClick={() => setMode(m)}>
              {m === "cash" ? "Cash" : m === "finance" ? "Finance" : "Lease"}
            </Button>
          ))}
        </div>

        {mode === "cash" && (
          <SummaryList rows={[
            { label: "Agreed vehicle price", value: formatCents(agreedForMath) },
            { label: "Mandatory charges", value: formatCents(docFeeCents) },
            ...compareSet.map((p) => ({ label: `${p.name} (optional)`, value: formatCents(p.priceCents) })),
            { label: "Total without optional products", value: agreedForMath === null ? "Unknown" : formatCents(agreedForMath + docFeeCents), strong: true },
            { label: "Total with the products listed", value: agreedForMath === null ? "Unknown" : formatCents(agreedForMath + docFeeCents + compareSet.reduce((s, p) => s + p.priceCents, 0)), strong: true },
          ]} />
        )}

        {mode === "finance" && (
          <>
            <fieldset className="mb-3">
              <legend className={labelCls}>Where the rate and term come from</legend>
              <div className="flex flex-wrap gap-4 text-[14px]">
                <label className="inline-flex items-center gap-2"><input type="radio" name="fi-terms" className="h-5 w-5" checked={termsSource === "actual"} onChange={() => setTermsSource("actual")} />Lender's actual terms</label>
                <label className="inline-flex items-center gap-2"><input type="radio" name="fi-terms" className="h-5 w-5" checked={termsSource === "illustration"} onChange={() => setTermsSource("illustration")} />Illustration (assumed terms)</label>
              </div>
            </fieldset>
            <div className="grid gap-3 sm:grid-cols-4 mb-4">
              <div><label htmlFor="fi-lender" className={labelCls}>Lender{termsSource === "actual" ? "" : " (if known)"}</label><input id="fi-lender" className={inputCls} value={lender} onChange={(e) => setLender(e.target.value)} /></div>
              <div><label htmlFor="fi-apr" className={labelCls}>APR %</label><input id="fi-apr" inputMode="decimal" className={inputCls} value={apr} onChange={(e) => setApr(e.target.value)} /></div>
              <div><label htmlFor="fi-term" className={labelCls}>Term (months)</label><input id="fi-term" inputMode="numeric" className={inputCls} value={term} onChange={(e) => setTerm(e.target.value)} /></div>
              <div><label htmlFor="fi-down" className={labelCls}>Down payment and trade credit</label><input id="fi-down" inputMode="decimal" className={inputCls} value={down} onChange={(e) => setDown(e.target.value)} /></div>
            </div>
            {termsSource === "illustration" && (
              <p className="mb-3 rounded-[4px] border border-amber-300 bg-amber-50 px-3 py-2 text-[13px] leading-[18px] text-amber-900">
                Illustration only, using an assumed {apr || "?"}% APR for {term || "?"} months{financeView ? ` on ${formatCents(financeView.base)} financed` : ""}, before taxes. It is not a credit offer and does not replace the contract's credit disclosures. Recalculate with the lender's terms before the customer gives final consent.
              </p>
            )}
            {financeView ? (
              <WorkTable caption="Monthly and total cost with and without each optional product" minWidth={560}>
                <thead><tr><Th>Scenario</Th><Th>Monthly</Th><Th>Added monthly</Th><Th>Total of payments</Th><Th>Added total</Th></tr></thead>
                <tbody>
                  <tr><Td className="font-semibold">Without optional products</Td><Td className="tabular-nums">{formatCents(financeView.cmp.without.monthlyCents)}</Td><Td>-</Td><Td className="tabular-nums">{formatCents(financeView.cmp.without.totalCents)}</Td><Td>-</Td></tr>
                  {financeView.cmp.rows.map((r) => (
                    <tr key={r.id}><Td>With {r.name} ({formatCents(r.priceCents)})</Td><Td className="tabular-nums">{formatCents(financeView.cmp.without.monthlyCents + r.addedMonthlyCents)}</Td><Td className="tabular-nums">{formatCents(r.addedMonthlyCents)}</Td><Td className="tabular-nums">{formatCents(financeView.cmp.without.totalCents + r.addedTotalCents)}</Td><Td className="tabular-nums">{formatCents(r.addedTotalCents)}</Td></tr>
                  ))}
                  {financeView.cmp.rows.length > 1 && (
                    <tr><Td className="font-semibold">With all of them</Td><Td className="tabular-nums">{formatCents(financeView.cmp.combined.monthlyCents)}</Td><Td className="tabular-nums">{formatCents(financeView.cmp.combined.addedMonthlyCents)}</Td><Td className="tabular-nums">{formatCents(financeView.cmp.combined.totalCents)}</Td><Td className="tabular-nums">{formatCents(financeView.cmp.combined.addedTotalCents)}</Td></tr>
                  )}
                </tbody>
              </WorkTable>
            ) : (
              <p className="text-[14px] text-adm-muted">Enter an APR and term to compare. Nothing is assumed.</p>
            )}
            <p className="mt-2 text-[12px] leading-[18px] text-adm-muted">
              {accepted.length ? "Showing the products the customer accepted." : "No elections yet, so every optional product is shown."} Interest is rounded to the cent each month; the last payment closes the balance.
            </p>
          </>
        )}

        {mode === "lease" && (
          <>
            <div className="grid gap-3 sm:grid-cols-5 mb-4">
              <div><label htmlFor="fi-lessor" className={labelCls}>Lessor</label><input id="fi-lessor" className={inputCls} value={lender} onChange={(e) => setLender(e.target.value)} /></div>
              <div><label htmlFor="fi-cap" className={labelCls}>Adjusted capitalized cost</label><input id="fi-cap" inputMode="decimal" className={inputCls} value={capCost} onChange={(e) => setCapCost(e.target.value)} /></div>
              <div><label htmlFor="fi-res" className={labelCls}>Residual value</label><input id="fi-res" inputMode="decimal" className={inputCls} value={residual} onChange={(e) => setResidual(e.target.value)} /></div>
              <div><label htmlFor="fi-mf" className={labelCls}>Money factor</label><input id="fi-mf" inputMode="decimal" className={inputCls} value={mf} onChange={(e) => setMf(e.target.value)} /></div>
              <div><label htmlFor="fi-lterm" className={labelCls}>Term (months)</label><input id="fi-lterm" inputMode="numeric" className={inputCls} value={term} onChange={(e) => setTerm(e.target.value)} /></div>
            </div>
            {leaseView ? (
              <SummaryList rows={[
                { label: "Depreciation per month", value: formatCents(leaseView.depreciationCents) },
                { label: "Rent charge per month", value: formatCents(leaseView.rentChargeCents) },
                { label: "Base monthly payment", value: formatCents(leaseView.basePaymentCents), strong: true },
                { label: "Total of base payments", value: formatCents(leaseView.totalBasePaymentsCents) },
              ]} />
            ) : (
              <p className="text-[14px] text-adm-muted">Enter the lessor's cap cost, residual, money factor and term. Lease payments are never worked out with a loan formula.</p>
            )}
            <p className="mt-2 text-[12px] leading-[18px] text-adm-muted">Before taxes and fees, from the lease terms entered here. The lease contract's disclosures govern.</p>
          </>
        )}
      </Panel>

      <Panel title="Signers and copies" titleSize="sm" inset="sm">
        <SummaryList rows={[
          { label: "Buyer", value: addendum.customer_name || "Not named" },
          { label: "Buyer signed", value: customerSigned ? fmtDateTime(customerSigned.signed_at) : addendum.customer_signed_at ? fmtDateTime(addendum.customer_signed_at) : "Not signed" },
          ...(addendum.cobuyer_name ? [
            { label: "Co-buyer", value: addendum.cobuyer_name },
            { label: "Co-buyer signed", value: cobuyerSigned ? fmtDateTime(cobuyerSigned.signed_at) : addendum.cobuyer_signed_at ? fmtDateTime(addendum.cobuyer_signed_at) : "Not signed" },
          ] : [{ label: "Co-buyer", value: "None on this deal" }]),
          { label: "Electronic records consent", value: addendum.esign_consent ? "Recorded at signing" : "Not recorded" },
          { label: "Request IP seen by the server", value: customerSigned?.server_ip || "Not recorded" },
        ]} />
        <p className="mt-2 text-[12px] leading-[18px] text-adm-muted">Customers can sign on paper instead and may ask for a paper copy at no charge. Record paper signings and copy delivery under Deal records.</p>
      </Panel>

      <DealRecordsPanel
        addendumId={addendum.id}
        tenantId={addendum.tenant_id}
        hasCobuyer={!!addendum.cobuyer_name}
        electable={electable.map((p) => ({ id: p.id, name: p.name }))}
        termsToRecord={termsToRecord}
        onRecorded={() => { void load(); }}
      />
    </div>
  );
}
