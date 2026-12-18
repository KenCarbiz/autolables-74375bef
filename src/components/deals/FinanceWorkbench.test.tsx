import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import FinanceWorkbench from "./FinanceWorkbench";

const ADDENDUM = {
  id: "a1", tenant_id: "t1", vehicle_vin: "5N1AL1F87VC331335", selling_price: 32995.1, vehicle_price: 32995.1,
  products_snapshot: [
    { id: "ppf", name: "Paint protection film", badge_type: "installed", price: 995, price_in_advertised: true },
    { id: "vsc", name: "Vehicle service contract", badge_type: "optional", price: 2500 },
    { id: "gap", name: "GAP coverage", badge_type: "optional", price: 795 },
    { id: "doc", name: "Doc fee", badge_type: "installed", price: 499 },
  ],
  customer_name: "Pat Buyer", customer_signed_at: null, cobuyer_name: null, cobuyer_signed_at: null, esign_consent: null,
};

const tables: Record<string, { data: unknown; error: unknown }> = {};
const rpc = vi.fn();

vi.mock("@/integrations/supabase/client", () => {
  const chainFor = (t: string) => {
    const chain: Record<string, unknown> = {};
    for (const k of ["select", "eq", "order", "limit"]) chain[k] = () => chain;
    chain.maybeSingle = async () => tables[t];
    chain.then = (ok: (v: unknown) => unknown) => Promise.resolve(tables[t]).then(ok);
    return chain;
  };
  return { supabase: { from: (t: string) => chainFor(t), rpc: (...a: unknown[]) => rpc(...a) } };
});

beforeEach(() => {
  tables.addendums = { data: ADDENDUM, error: null };
  tables.deal_price_reconciliations = { data: [], error: null };
  tables.consent_item_events = { data: [{ item_id: "vsc", signer_type: "customer", decision: "accept", decided_at: "2026-12-06T20:00:00Z" }], error: null };
  tables.addendum_signings = { data: [], error: null };
  tables.deal_price_reconciliation_approvals = { data: [], error: null };
  rpc.mockReset();
  rpc.mockResolvedValue({ data: null, error: null });
});

describe("FinanceWorkbench", () => {
  it("classifies products and shows only the customer's own elections", async () => {
    render(<FinanceWorkbench addendumId="a1" />);
    await screen.findByRole("cell", { name: "Vehicle service contract" });
    expect(screen.getByText("Included in advertised price")).toBeTruthy();
    expect(screen.getByText("Mandatory charge")).toBeTruthy();
    expect(screen.getByText("Accepted")).toBeTruthy();
    expect(screen.getByText("Undecided")).toBeTruthy();
  });

  it("records the reconciliation in cents with the doc fee as a separate mandatory charge", async () => {
    rpc.mockResolvedValue({ data: { outcome: "above_advertised", blocks_finalization: true }, error: null });
    render(<FinanceWorkbench addendumId="a1" />);
    const price = await screen.findByLabelText("Agreed vehicle price");
    expect(price).toHaveValue("32995.10");
    const record = screen.getByRole("button", { name: "Record reconciliation" });
    expect(record).toBeEnabled();
    fireEvent.click(record);
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("fi_record_price_reconciliation", expect.anything()));
    expect(rpc.mock.calls.find((c) => c[0] === "fi_record_price_reconciliation")?.[1]).toEqual({
      p_addendum_id: "a1", p_agreed_cents: 3299510,
      p_mandatory_charges: [{ label: "Doc fee", cents: 49900 }], p_reason: null,
    });
    await screen.findByText(/cannot be finalized on this price/);
  });

  it("preserves an intentionally cleared price and refuses to record it", async () => {
    render(<FinanceWorkbench addendumId="a1" />);
    const price = await screen.findByLabelText("Agreed vehicle price");
    fireEvent.change(price, { target: { value: "" } });
    expect(price).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "Record reconciliation" }));
    expect(await screen.findByText("Enter the agreed vehicle price.")).toBeTruthy();
    expect(rpc).not.toHaveBeenCalledWith("fi_record_price_reconciliation", expect.anything());
  });

  it("records an explicitly negotiated amount in cents without folding in the documentation fee", async () => {
    rpc.mockResolvedValue({ data: { outcome: "below_advertised", blocks_finalization: false }, error: null });
    render(<FinanceWorkbench addendumId="a1" />);
    const price = await screen.findByLabelText("Agreed vehicle price");
    fireEvent.change(price, { target: { value: "32000.25" } });
    fireEvent.click(screen.getByRole("button", { name: "Record reconciliation" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("fi_record_price_reconciliation", {
      p_addendum_id: "a1", p_agreed_cents: 3200025,
      p_mandatory_charges: [{ label: "Doc fee", cents: 49900 }], p_reason: null,
    }));
  });

  it("labels an illustration and never assumes a rate", async () => {
    render(<FinanceWorkbench addendumId="a1" />);
    await screen.findByText("Enter an APR and term to compare. Nothing is assumed.");
    fireEvent.click(screen.getByLabelText("Illustration (assumed terms)"));
    fireEvent.change(screen.getByLabelText("APR %"), { target: { value: "7.5" } });
    expect(await screen.findByText(/Illustration only, using an assumed 7.5% APR for 60 months/)).toBeTruthy();
    expect(screen.getByText(/With Vehicle service contract/)).toBeTruthy();
    expect(screen.queryByText(/With GAP coverage/)).toBeNull();
  });

  it("works a lease with lease arithmetic", async () => {
    render(<FinanceWorkbench addendumId="a1" />);
    await screen.findByText("Lease");
    fireEvent.click(screen.getByText("Lease"));
    fireEvent.change(screen.getByLabelText("Adjusted capitalized cost"), { target: { value: "36000" } });
    fireEvent.change(screen.getByLabelText("Residual value"), { target: { value: "20000" } });
    fireEvent.change(screen.getByLabelText("Money factor"), { target: { value: "0.0025" } });
    fireEvent.change(screen.getByLabelText("Term (months)"), { target: { value: "36" } });
    expect(await screen.findByText("$584.44")).toBeTruthy();
  });

  it("blocks on a failed check and records a documented manager approval", async () => {
    const rec = { id: "r1", outcome: "above_advertised", advertised_cents: 3199500, evidence_basis: "dealer_confirmation", evidence_captured_at: null,
      feed_reference_cents: null, agreed_cents: 3299510, difference_cents: 100010, mandatory_charges_cents: 49900,
      created_at: "2026-12-06T20:00:00Z", reason: null, blocks_finalization: true };
    tables.deal_price_reconciliations = { data: [rec], error: null };
    rpc.mockResolvedValue({ data: null, error: null });
    render(<FinanceWorkbench addendumId="a1" />);
    await screen.findByText("Customer signing and delivery clearance are blocked on this price.");
    fireEvent.click(screen.getByText("Approve difference"));
    expect(await screen.findByText("Explain the approved difference in at least 20 characters.")).toBeTruthy();
    expect(rpc).not.toHaveBeenCalledWith("fi_approve_price_reconciliation", expect.anything());
    fireEvent.change(screen.getByLabelText(/Manager approval of a legitimate difference/), { target: { value: "Customer added a dealer-installed hitch after the ad" } });
    tables.deal_price_reconciliation_approvals = { data: [{ reconciliation_id: "r1", approver_role: "general_manager", reason: "Customer added a dealer-installed hitch after the ad", created_at: "2026-12-06T21:00:00Z" }], error: null };
    fireEvent.click(screen.getByText("Approve difference"));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("fi_approve_price_reconciliation", { p_reconciliation_id: "r1", p_reason: "Customer added a dealer-installed hitch after the ad" }));
    expect(await screen.findByText("Approved by general manager")).toBeTruthy();
    expect(screen.queryByText("Customer signing and delivery clearance are blocked on this price.")).toBeNull();
  });

  it("records the terms shown, a paper signing and a masked copy delivery through the server", async () => {
    rpc.mockImplementation(async (f: string) => f === "fi_deal_status"
      ? { data: { finance_terms: null, blocking_reasons: ["FINANCE_TERMS_ILLUSTRATIVE", "CUSTOMER_COPY_NOT_DELIVERED"], signings: [{ signer_type: "customer", signature_type: "paper", signed_at: "2026-12-06T20:00:00Z" }], records: [] }, error: null }
      : { data: null, error: null });
    render(<FinanceWorkbench addendumId="a1" />);
    expect(await screen.findByText(/Only illustrative terms are recorded/)).toBeTruthy();
    expect(screen.getByText(/signed copy has not been recorded as delivered/)).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Illustration (assumed terms)"));
    fireEvent.change(screen.getByLabelText("APR %"), { target: { value: "7.5" } });
    fireEvent.click(await screen.findByText("Record the terms above"));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("fi_record_finance_terms", expect.objectContaining({
      p_addendum_id: "a1", p_transaction_type: "finance", p_basis: "illustrative",
      p_terms: expect.objectContaining({ apr_percent: 7.5, term_months: 60 }),
      p_assumptions: expect.stringMatching(/^Assumed 7.5% APR for 60 months on \$/),
    })));
    fireEvent.click(screen.getByText("Record paper signing"));
    expect(await screen.findByText("Attach the scan of the signed paper.")).toBeTruthy();
    expect(rpc).not.toHaveBeenCalledWith("fi_record_paper_signing", expect.anything());
  });

  it("says when reconciliation is not available instead of showing an empty history", async () => {
    tables.deal_price_reconciliations = { data: null, error: { message: "relation does not exist" } };
    render(<FinanceWorkbench addendumId="a1" />);
    expect(await screen.findByText("Price reconciliation is not available on this store yet.")).toBeTruthy();
  });
});

describe("deal record helpers", () => {
  it("masks a destination and never returns the raw value", async () => {
    const { maskDestination, sha256Hex } = await import("./DealRecordsPanel");
    expect(maskDestination("sam@example.com")).toBe("s***@example.com");
    expect(maskDestination("(860) 555-0142")).toBe("***-0142");
    expect(maskDestination("12")).toBeNull();
    expect(await sha256Hex(new TextEncoder().encode("abc").buffer as ArrayBuffer)).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});
