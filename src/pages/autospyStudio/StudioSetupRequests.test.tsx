import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import StudioSetupRequests from "./StudioSetupRequests";
import { fixtureSource, StudioSourceProvider, type StudioSource } from "./studioSource";
import { StudioStoreProvider } from "./studioStore";
import type { StudioOnboardingQueueItem } from "@/lib/autospyStudio/onboardingQueue";

const contact: StudioOnboardingQueueItem = { requestId: "4e2857a2-ae3d-48f1-851f-2623c2357275", submittedAt: "2026-12-13T12:00:00Z", dealerName: "Pending Prospect Chevrolet", contactName: "Alex Dealer", email: "private.contact@example.com", role: "General Manager", sample: true, state: "verification_pending" };
function sourceWithQueue(): StudioSource {
  return { ...fixtureSource({ siteBase: "https://example.test/spy" }), listOnboardingRequests: vi.fn().mockResolvedValue({ ok: true, requests: [contact] }) };
}
function Harness({ source }: { source: StudioSource }) {
  return <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><StudioSourceProvider value={source}><StudioStoreProvider base="/autospy-studio" initial={{}}><StudioSetupRequests /></StudioStoreProvider></StudioSourceProvider></MemoryRouter>;
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe("global dealership setup request review", () => {
  it("loads the global queue even when the originating local draft is no longer in the Studio store", async () => {
    const source = sourceWithQueue();
    render(<Harness source={source} />);
    await screen.findByText(contact.email);
    expect(source.listOnboardingRequests).toHaveBeenCalledExactlyOnceWith();
    expect(screen.getByText(contact.dealerName)).toBeInTheDocument();
    expect(screen.getByText(/Verification pending/)).toHaveTextContent("From a sample demo");
    expect(screen.getByText(/keeps its current account, physical store, and inventory connection/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Return to Demo Studio" })).toHaveAttribute("href", "/autospy-studio");
  });

  it("clears previously displayed contacts during refresh and renders the accepted updated result", async () => {
    const source = sourceWithQueue();
    const list = vi.mocked(source.listOnboardingRequests);
    let resolve!: (value: Awaited<ReturnType<StudioSource["listOnboardingRequests"]>>) => void;
    list.mockResolvedValueOnce({ ok: true, requests: [contact] }).mockImplementationOnce(() => new Promise(r => { resolve = r; }));
    render(<Harness source={source} />);
    await screen.findByText(contact.email);
    fireEvent.click(screen.getByRole("button", { name: "Refresh requests" }));
    expect(screen.queryByText(contact.email)).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Loading requests");
    await act(async () => resolve({ ok: true, requests: [] }));
    expect(screen.getByText("No setup requests yet.")).toBeInTheDocument();
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("clears contacts when platform source access changes and exposes only a generic refusal", async () => {
    const first = sourceWithQueue();
    const view = render(<Harness source={first} />);
    await screen.findByText(contact.email);
    const second = { ...sourceWithQueue(), listOnboardingRequests: vi.fn().mockResolvedValue({ ok: false, error: "private platform role details" }) };
    view.rerender(<Harness source={second} />);
    expect(screen.queryByText(contact.email)).not.toBeInTheDocument();
    expect(await screen.findByRole("alert")).toHaveTextContent("Setup requests are unavailable");
    expect(screen.queryByText("private platform role details")).not.toBeInTheDocument();
  });

  it("does not restore contact data from a request that resolves after its timeout", async () => {
    vi.useFakeTimers();
    let resolve!: (value: Awaited<ReturnType<StudioSource["listOnboardingRequests"]>>) => void;
    const source = { ...sourceWithQueue(), listOnboardingRequests: vi.fn(() => new Promise<Awaited<ReturnType<StudioSource["listOnboardingRequests"]>>>(r => { resolve = r; })) };
    render(<Harness source={source} />);
    await act(async () => vi.advanceTimersByTime(15_000));
    expect(screen.getByRole("alert")).toHaveTextContent("timed out");
    await act(async () => resolve({ ok: true, requests: [contact] }));
    expect(screen.queryByText(contact.email)).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("timed out");
  });
});
