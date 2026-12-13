import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProspectOnboarding } from "./ProspectOnboarding";
import type { StudioOnboardingResult, StudioOnboardingSubmission } from "../../../supabase/functions/autospy-studio/onboardingPolicy.ts";

const commandA = "1aa860fb-b2fc-4fc6-aaef-d65934844571";
const commandB = "2aa860fb-b2fc-4fc6-aaef-d65934844571";
const requestId = "3aa860fb-b2fc-4fc6-aaef-d65934844571";
const received: StudioOnboardingResult = { ok: true, requestId, state: "verification_pending", replayed: false };
const submit = vi.fn<(input: StudioOnboardingSubmission) => Promise<StudioOnboardingResult>>();
const props = () => ({ dealerName: "Example Chevrolet", sample: true, submit, backHref: "/spy/private-demo" });
const fields = () => ({ name: screen.getByLabelText("Your name"), email: screen.getByLabelText("Work email"), role: screen.getByLabelText("Role at the dealership"), consent: screen.getByRole("checkbox") });
function fill() {
  const form = fields();
  fireEvent.change(form.name, { target: { value: "  Alex Dealer  " } });
  fireEvent.change(form.email, { target: { value: "ALEX+SPY@EXAMPLE.COM" } });
  fireEvent.change(form.role, { target: { value: " General Manager " } });
  fireEvent.click(form.consent);
}
const send = () => fireEvent.click(screen.getByRole("button", { name: "Set up AutoSpy for this dealership" }));

beforeEach(() => {
  submit.mockReset().mockResolvedValue(received);
  vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(commandA).mockReturnValue(commandB);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe("prospect dealership setup request", () => {
  it("presents the named dealership, sample disclosure and explicit contact consent without submitting on load", () => {
    render(<ProspectOnboarding {...props()} />);
    expect(screen.getByRole("heading", { name: "Start dealership setup" })).toBeInTheDocument();
    expect(screen.getByText("Example Chevrolet")).toBeInTheDocument();
    expect(screen.getByText(/This demo uses sample data/)).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /you may contact me/ })).not.toBeChecked();
    expect(screen.getByRole("link", { name: "Return to demo" })).toHaveAttribute("href", "/spy/private-demo");
    expect(submit).not.toHaveBeenCalled();
  });

  it("requires valid contact details and affirmative consent before calling the server", () => {
    render(<ProspectOnboarding {...props()} />);
    send();
    expect(screen.getByRole("alert")).toHaveTextContent("Enter your name");
    expect(submit).not.toHaveBeenCalled();
    fill();
    fireEvent.click(fields().consent);
    send();
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(fields().consent);
    fireEvent.change(fields().email, { target: { value: "not-an-email" } });
    send();
    expect(submit).not.toHaveBeenCalled();
  });

  it("submits only normalized contact, consent and a cryptographic command, then clears the contact form", async () => {
    render(<ProspectOnboarding {...props()} />);
    fill(); send();
    await screen.findByText("Setup request received");
    expect(submit).toHaveBeenCalledExactlyOnceWith({ commandId: commandA, contact: { name: "Alex Dealer", email: "alex+spy@example.com", role: "General Manager" }, consent: true });
    expect(screen.getByRole("status")).toHaveTextContent("Verification pending");
    expect(screen.queryByLabelText("Work email")).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue(/ALEX/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("blocks duplicate submissions while the first outcome is pending", async () => {
    let resolve!: (value: StudioOnboardingResult) => void;
    submit.mockImplementation(() => new Promise(r => { resolve = r; }));
    render(<ProspectOnboarding {...props()} />); fill(); send();
    const button = screen.getByRole("button", { name: "Submitting setup request…" });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(submit).toHaveBeenCalledTimes(1);
    await act(async () => resolve(received));
    expect(screen.getByText("Setup request received")).toBeInTheDocument();
  });

  it("preserves the same immutable command and payload for an explicit retry after an unknown network outcome", async () => {
    submit.mockRejectedValueOnce(Error("sensitive provider internals")).mockResolvedValueOnce({ ...received, replayed: true });
    render(<ProspectOnboarding {...props()} />); fill(); send();
    const retry = await screen.findByRole("button", { name: "Retry this request" });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(fields().name).toBeDisabled();
    expect(fields().email).toBeDisabled();
    expect(fields().role).toBeDisabled();
    expect(fields().consent).toBeDisabled();
    expect(screen.queryByText(/sensitive provider internals/)).not.toBeInTheDocument();
    fireEvent.click(retry);
    await screen.findByText("Setup request received");
    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit.mock.calls[1][0]).toBe(submit.mock.calls[0][0]);
    expect(crypto.randomUUID).toHaveBeenCalledTimes(1);
  });

  it("treats malformed success and server uncertainty as unconfirmed without automatic retries", async () => {
    submit.mockResolvedValueOnce({ ok: true, requestId, state: "active", replayed: false } as unknown as StudioOnboardingResult);
    render(<ProspectOnboarding {...props()} />); fill(); send();
    await screen.findByRole("button", { name: "Retry this request" });
    expect(screen.queryByText("Setup request received")).not.toBeInTheDocument();
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("reuses an unchanged rejected command but creates a new one after a deliberate correction", async () => {
    submit.mockResolvedValue({ ok: false, error: "invalid_request", status: 400 });
    render(<ProspectOnboarding {...props()} />); fill(); send();
    await screen.findByText(/setup details were not accepted/);
    send();
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(2));
    expect(submit.mock.calls[1][0].commandId).toBe(commandA);
    await screen.findByText(/setup details were not accepted/);
    fireEvent.change(fields().role, { target: { value: "Owner" } });
    send();
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(3));
    expect(submit.mock.calls[2][0].commandId).toBe(commandB);
  });

  it("clears sensitive contact details and refuses another submission when the link is withdrawn", async () => {
    submit.mockResolvedValue({ ok: false, error: "not_found", status: 410 });
    render(<ProspectOnboarding {...props()} />); fill(); send();
    await screen.findByText(/no longer available/);
    expect(screen.queryByLabelText("Work email")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it.each([
    { error: "command_conflict", status: 409, message: /request reference conflicts/ },
    { error: "request_limit", status: 429, message: /reached the current limit/ },
    { error: "onboarding_unavailable", status: 503, message: /not available for this demo yet/ },
  ])("shows a definite $error refusal without an endless identical retry", async ({ error, status, message }) => {
    submit.mockResolvedValue({ ok: false, error, status });
    render(<ProspectOnboarding {...props()} />); fill(); send();
    await screen.findByText(message);
    expect(screen.queryByLabelText("Work email")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry this request" })).not.toBeInTheDocument();
    expect(screen.queryByText("Setup request received")).not.toBeInTheDocument();
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("keeps an explicit outcome_unknown response retryable with the original command", async () => {
    submit.mockResolvedValueOnce({ ok: false, error: "outcome_unknown", status: 503 }).mockResolvedValueOnce(received);
    render(<ProspectOnboarding {...props()} />); fill(); send();
    fireEvent.click(await screen.findByRole("button", { name: "Retry this request" }));
    await screen.findByText("Setup request received");
    expect(submit.mock.calls[1][0]).toBe(submit.mock.calls[0][0]);
  });

  it("clears state when the private link changes and ignores the old in-flight response", async () => {
    let resolve!: (value: StudioOnboardingResult) => void;
    submit.mockImplementation(() => new Promise(r => { resolve = r; }));
    const view = render(<ProspectOnboarding {...props()} />); fill(); send();
    view.rerender(<ProspectOnboarding {...props()} backHref="/spy/another-private-link" dealerName="Another Chevrolet" />);
    expect(fields().name).toHaveValue("");
    expect(fields().email).toHaveValue("");
    await act(async () => resolve(received));
    expect(screen.queryByText("Setup request received")).not.toBeInTheDocument();
    expect(screen.getByText("Another Chevrolet")).toBeInTheDocument();
  });

  it("times out a hung mutation and keeps its command for explicit retry, ignoring a late response", async () => {
    vi.useFakeTimers();
    let resolve!: (value: StudioOnboardingResult) => void;
    submit.mockImplementation(() => new Promise(r => { resolve = r; }));
    render(<ProspectOnboarding {...props()} />); fill(); send();
    await act(async () => vi.advanceTimersByTime(15_000));
    expect(screen.getByRole("button", { name: "Retry this request" })).toBeInTheDocument();
    expect(submit).toHaveBeenCalledTimes(1);
    await act(async () => resolve(received));
    expect(screen.queryByText("Setup request received")).not.toBeInTheDocument();
    expect(fields().email).toBeDisabled();
  });

  it("does not label a non-sample invitation as sample data", () => {
    render(<ProspectOnboarding {...props()} sample={false} />);
    expect(screen.queryByText(/This demo uses sample data/)).not.toBeInTheDocument();
  });
});
