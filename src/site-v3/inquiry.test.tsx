import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter } from "react-router-dom";

type InsertResult = { error: { message: string } | null };

const { insert, from } = vi.hoisted(() => {
  const insert = vi.fn<(row: Record<string, unknown>) => Promise<InsertResult>>();
  const from = vi.fn((_table: string) => ({ insert }));
  return { insert, from };
});

vi.mock("@/integrations/supabase/client", () => ({ supabase: { from } }));

import DealerInquiryV3 from "./pages/DealerInquiryV3";
import { buildInquiryRow, inquiryPrefill } from "./inquiryIntake";

const renderInquiry = (entry = "/site-v3/dealer-inquiry") =>
  render(
    <HelmetProvider>
      <MemoryRouter initialEntries={[entry]}>
        <DealerInquiryV3 />
      </MemoryRouter>
    </HelmetProvider>,
  );

const field = (name: RegExp | string) => screen.getByLabelText(name, { selector: "input, select" });

const fillValid = () => {
  fireEvent.change(field("Full name"), { target: { value: "  Alex Morgan " } });
  fireEvent.change(field("Work email"), { target: { value: "Alex@Dealer.COM " } });
  fireEvent.change(field("Dealership"), { target: { value: " Riverside Motors" } });
};

const submit = () => fireEvent.click(screen.getByRole("button", { name: "Send inquiry" }));

beforeEach(() => {
  insert.mockReset();
  from.mockClear();
});

describe("Dealer inquiry validation", () => {
  it("blocks an empty submit, marks every required field and focuses the first one", () => {
    renderInquiry();
    submit();
    expect(insert).not.toHaveBeenCalled();
    expect(field("Full name")).toHaveFocus();
    expect(field("Full name")).toHaveAttribute("aria-invalid", "true");
    expect(field("Work email")).toHaveAttribute("aria-invalid", "true");
    expect(field("Dealership")).toHaveAttribute("aria-invalid", "true");
    expect(field("Full name")).toHaveAccessibleDescription("Enter your full name.");
    expect(screen.getByRole("status")).toHaveTextContent("Please complete the highlighted fields.");
    expect(screen.queryByText(/Thank you/)).not.toBeInTheDocument();
  });

  it("focuses the first invalid field in order when earlier fields are valid", () => {
    renderInquiry();
    fireEvent.change(field("Full name"), { target: { value: "Alex Morgan" } });
    fireEvent.change(field("Work email"), { target: { value: "not-an-email" } });
    submit();
    expect(field("Work email")).toHaveFocus();
    expect(field("Work email")).toHaveAccessibleDescription("Enter a valid work email.");
    expect(field("Full name")).not.toHaveAttribute("aria-invalid");
    expect(insert).not.toHaveBeenCalled();
  });

  it("clears a field error once the field is edited", () => {
    renderInquiry();
    submit();
    fireEvent.change(field("Full name"), { target: { value: "A" } });
    expect(field("Full name")).not.toHaveAttribute("aria-invalid");
  });
});

describe("Dealer inquiry submission", () => {
  it("silently succeeds without inserting when the honeypot is filled", () => {
    const { container } = renderInquiry();
    fireEvent.change(container.querySelector('input[name="website"]') as HTMLInputElement, {
      target: { value: "https://spam.example" },
    });
    submit();
    expect(insert).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { name: /Thank you/ })).toBeInTheDocument();
  });

  it("shows success only after the insert resolves without an error", async () => {
    let resolve: (value: InsertResult) => void = () => {};
    insert.mockReturnValue(new Promise<InsertResult>((r) => (resolve = r)));
    renderInquiry("/site-v3/dealer-inquiry?interest=recon&plan=unlimited");
    fillValid();
    submit();

    expect(from).toHaveBeenCalledWith("waitlist_signups");
    expect(insert).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("heading", { name: /Thank you/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sending…" })).toBeDisabled();

    const row = insert.mock.calls[0][0];
    expect(row).toEqual({
      full_name: "Alex Morgan",
      email: "alex@dealer.com",
      phone: null,
      dealership_name: "Riverside Motors",
      notes: "Workflow interest: Used inventory & recon\nPlan interest: Unlimited",
      source: "site_v3_dealer_inquiry",
      user_agent: navigator.userAgent,
    });
    expect(Object.keys(row).some((key) => /sms|consent|marketing/i.test(key))).toBe(false);

    await act(async () => resolve({ error: null }));
    const heading = await screen.findByRole("heading", { name: /Thank you/ });
    expect(heading).toHaveFocus();
    expect(screen.getByText("Used inventory & recon")).toBeInTheDocument();
    expect(screen.getByText("Unlimited")).toBeInTheDocument();
    expect(screen.getByText(/does not enroll you in marketing texts/)).toBeInTheDocument();
  });

  it("keeps the form and shows the error path when the insert returns an error", async () => {
    insert.mockResolvedValue({ error: { message: "permission denied" } });
    renderInquiry();
    fillValid();
    submit();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/couldn’t send your inquiry/));
    expect(screen.getByRole("link", { name: "hello@autolabels.io" })).toHaveAttribute("href", "mailto:hello@autolabels.io");
    expect(screen.queryByRole("heading", { name: /Thank you/ })).not.toBeInTheDocument();
    expect(field("Full name")).toHaveValue("  Alex Morgan ");
    expect(screen.getByRole("button", { name: "Send inquiry" })).toBeEnabled();
  });

  it("treats a thrown network failure as an error, not a success", async () => {
    insert.mockRejectedValue(new TypeError("Failed to fetch"));
    renderInquiry();
    fillValid();
    submit();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/couldn’t send your inquiry/));
    expect(screen.queryByRole("heading", { name: /Thank you/ })).not.toBeInTheDocument();
  });

  it("carries a chosen workflow interest and optional phone, and drops a removed plan", async () => {
    insert.mockResolvedValue({ error: null });
    renderInquiry("/site-v3/dealer-inquiry?plan=pro");
    fillValid();
    fireEvent.change(field(/Phone/), { target: { value: " 555-0100 " } });
    fireEvent.change(field("Workflow interest"), { target: { value: "evidence" } });
    expect(screen.getByText("Compliance Pro")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove plan interest" }));
    expect(screen.queryByText("Compliance Pro")).not.toBeInTheDocument();
    submit();
    await screen.findByRole("heading", { name: /Thank you/ });
    expect(insert.mock.calls[0][0]).toMatchObject({
      phone: "555-0100",
      notes: "Workflow interest: Evidence & customer choices",
    });
  });
});

describe("Dealer inquiry query-param preselection", () => {
  it("preselects reconditioning interest and the plan from the query string", () => {
    renderInquiry("/site-v3/dealer-inquiry?interest=recon&plan=pro");
    expect(field("Workflow interest")).toHaveValue("recon");
    expect(screen.getByText("Compliance Pro")).toBeInTheDocument();
  });

  it("ignores unknown interest and plan values", () => {
    renderInquiry("/site-v3/dealer-inquiry?interest=sms&plan=platinum");
    expect(field("Workflow interest")).toHaveValue("");
    expect(screen.queryByText(/Plan interest/)).not.toBeInTheDocument();
    expect(inquiryPrefill(new URLSearchParams("interest=sms&plan=platinum"))).toEqual({ interest: "", plan: "" });
  });

  it("maps Help me choose when no interest is set", () => {
    const row = buildInquiryRow(
      { full_name: "A", email: "a@b.co", dealership_name: "D", phone: "", interest: "", plan: "", website: "" },
      null,
    );
    expect(row.notes).toBe("Workflow interest: Help me choose");
    expect(row.user_agent).toBeNull();
  });
});
