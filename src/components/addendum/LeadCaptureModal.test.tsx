import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import LeadCaptureModal from "./LeadCaptureModal";

const mocks = vi.hoisted(() => ({
  addLead: vi.fn(),
  invoke: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock("qrcode.react", () => ({ QRCodeSVG: () => <div data-testid="qr-code" /> }));
vi.mock("sonner", () => ({ toast: { error: mocks.toastError, success: mocks.toastSuccess } }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: mocks.invoke } } }));
vi.mock("@/contexts/DealerSettingsContext", () => ({
  useDealerSettings: () => ({ settings: { feature_sms: false, dealer_name: "Test Dealer" } }),
}));
vi.mock("@/contexts/TenantContext", () => ({
  useTenant: () => ({ currentStore: { id: "store-1", name: "Test Dealer" } }),
}));
vi.mock("@/hooks/useSmsDelivery", () => ({
  useSmsDelivery: () => ({ sendSigningLink: vi.fn(), sending: false, lastResult: null }),
}));
vi.mock("@/hooks/useLeads", () => ({ useLeads: () => ({ addLead: mocks.addLead }) }));

const renderModal = () => render(
  <LeadCaptureModal
    open
    addendumId="addendum-1"
    signingUrl="https://autolabels.io/sign/token-1"
    vehicleInfo="2026 Infiniti Q50"
    vehicleVin="JN1EV7AR6PM000001"
    onClose={vi.fn()}
  />,
);

const emailLink = async () => {
  fireEvent.change(screen.getByPlaceholderText("Email address"), { target: { value: "buyer@example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Email Link" }));
};

describe("LeadCaptureModal signing email", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.addLead.mockResolvedValue({ id: "lead-1" });
    mocks.invoke.mockResolvedValue({ data: { success: true }, error: null });
  });

  it("uses the secured addendum template instead of caller-supplied HTML", async () => {
    renderModal();
    await emailLink();

    await waitFor(() => expect(mocks.invoke).toHaveBeenCalledWith("send-email", {
      body: {
        template: "addendum_signing_link",
        to: ["buyer@example.com"],
        data: { addendum_id: "addendum-1" },
      },
    }));
    expect(mocks.toastSuccess).toHaveBeenCalledWith("Signing link emailed to buyer@example.com");
    await waitFor(() => expect(screen.getByRole("button", { name: "Email Link" })).toBeEnabled());
  });

  it("shows an error when the email request is rejected", async () => {
    mocks.invoke.mockResolvedValue({ data: null, error: { message: "request rejected" } });
    renderModal();
    await emailLink();

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith("Email failed to send. Copy the link or try again."));
    expect(mocks.toastSuccess).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole("button", { name: "Email Link" })).toBeEnabled());
  });

  it("does not send when the recipient could not be saved as a lead", async () => {
    mocks.addLead.mockResolvedValue(null);
    renderModal();
    await emailLink();

    await waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith("Save the customer's contact before emailing the link."));
    expect(mocks.invoke).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole("button", { name: "Email Link" })).toBeEnabled());
  });
});
