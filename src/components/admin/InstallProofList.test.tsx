import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

let rows: Record<string, unknown>[] = [];
let role = "service_manager";
const rpc = vi.fn();

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: () => ({ order: async () => ({ data: rows, error: null }) }) }) }),
    storage: { from: () => ({ createSignedUrl: async () => ({ data: null }) }) },
    rpc: (...a: unknown[]) => rpc(...a),
  },
}));
vi.mock("@/hooks/useEntitlements", () => ({ useEntitlements: () => ({ member: { role } }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isAdmin: false }) }));

import { InstallProofList } from "./InstallProofList";

const proof = (over: Record<string, unknown>) => ({
  id: "p1", product_name: "Paint protection", installer_name: "Vendor", installer_company: null,
  installed_at: null, photo_path: null, notes: null, created_at: "2026-12-17T09:00:00Z", ...over,
});

beforeEach(() => { rpc.mockReset(); role = "service_manager"; });

describe("install proof review on the vehicle's install list", () => {
  it("a pending proof can be verified by a reviewer role", async () => {
    rows = [proof({ review_state: "pending" })];
    rpc.mockResolvedValue({ data: { ok: true, review_state: "verified" }, error: null });
    render(<InstallProofList vin="5N1DL1FS0TC330815" />);
    expect(await screen.findByText("Waiting for review")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Verify" }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith("review_install_proof", { p_proof_id: "p1", p_decision: "verify", p_reason: null }));
  });

  it("reject needs a reason, and a server refusal is shown", async () => {
    rows = [proof({ review_state: "pending" })];
    rpc.mockResolvedValue({ data: null, error: { message: "already_reviewed" } });
    render(<InstallProofList vin="5N1DL1FS0TC330815" />);
    fireEvent.click(await screen.findByRole("button", { name: "Reject" }));
    const submit = screen.getByRole("button", { name: "Reject proof" });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/why is this proof rejected/i), { target: { value: "Wrong VIN in photo" } });
    fireEvent.click(submit);
    expect(await screen.findByRole("alert")).toHaveTextContent(/already decided/);
    expect(rpc).toHaveBeenCalledWith("review_install_proof", { p_proof_id: "p1", p_decision: "reject", p_reason: "Wrong VIN in photo" });
  });

  it("verifying a proof without a photo or signature shows the server's refusal", async () => {
    rows = [proof({ review_state: "pending" })];
    rpc.mockResolvedValue({ data: null, error: { message: "proof_incomplete" } });
    render(<InstallProofList vin="5N1DL1FS0TC330815" />);
    fireEvent.click(await screen.findByRole("button", { name: "Verify" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/no photo or no installer signature/);
  });

  it("a role without review permission sees the state but no actions", async () => {
    role = "salesperson";
    rows = [proof({ review_state: "pending" })];
    render(<InstallProofList vin="5N1DL1FS0TC330815" />);
    expect(await screen.findByText("Waiting for review")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Verify" })).toBeNull();
  });

  it("a rejected proof shows its reason; a legacy row reads verified", async () => {
    rows = [proof({ id: "p2", review_state: "rejected", review_reason: "Blurry photo" }), proof({ id: "p3" })];
    render(<InstallProofList vin="5N1DL1FS0TC330815" />);
    expect(await screen.findByText(/Blurry photo/)).toBeInTheDocument();
    expect(screen.getByText("Verified")).toBeInTheDocument();
  });
});
