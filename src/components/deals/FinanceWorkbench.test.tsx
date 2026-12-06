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
  rpc.mockReset();
});

describe("FinanceWorkbench", () => {
  it("classifies products and shows only the customer's own elections", async () => {
    render(<FinanceWorkbench addendumId="a1" />);
    await screen.findByText("Vehicle service contract");
    expect(screen.getByText("Included in advertised price")).toBeTruthy();
    expect(screen.getByText("Mandatory charge")).toBeTruthy();
    expect(screen.getByText("Accepted")).toBeTruthy();
    expect(screen.getByText("Undecided")).toBeTruthy();
  });

  it("records the reconciliation in cents with the doc fee as a separate mandatory charge", async () => {
    rpc.mockResolvedValue({ data: { outcome: "above_advertised", blocks_finalization: true }, error: null });
    render(<FinanceWorkbench addendumId="a1" />);
    await screen.findByLabelText("Agreed vehicle price");
    fireEvent.click(screen.getByText("Record reconciliation"));
    await waitFor(() => expect(rpc).toHaveBeenCalled());
    expect(rpc.mock.calls[0][0]).toBe("fi_record_price_reconciliation");
    expect(rpc.mock.calls[0][1]).toEqual({
      p_addendum_id: "a1", p_agreed_cents: 3299510,
      p_mandatory_charges: [{ label: "Doc fee", cents: 49900 }], p_reason: null,
    });
    await screen.findByText(/cannot be finalized on this price/);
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

  it("says when reconciliation is not available instead of showing an empty history", async () => {
    tables.deal_price_reconciliations = { data: null, error: { message: "relation does not exist" } };
    render(<FinanceWorkbench addendumId="a1" />);
    expect(await screen.findByText("Price reconciliation is not available on this store yet.")).toBeTruthy();
  });
});
