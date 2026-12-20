import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { ProspectSiteView } from "./ProspectSite";
import { fixtureSource, type LinkResult, type StudioSource } from "./studioSource";
import { buildSnapshot } from "@/lib/autospyStudio/snapshot";
import { DEFAULT_COMPETITOR_IDS, DEFAULT_VINS, FIXTURE_COMPETITORS, FIXTURE_DEALERS, FIXTURE_OFFERS, FIXTURE_VEHICLES } from "@/lib/autospyStudio/fixture";

const tokenA = "a".repeat(43);
const tokenB = "b".repeat(43);
const snapshot = buildSnapshot({
  dealer: { ...FIXTURE_DEALERS[0], name: "First Prospect Chevrolet" },
  competitors: FIXTURE_COMPETITORS.filter(row => DEFAULT_COMPETITOR_IDS.includes(row.id)),
  vehicles: FIXTURE_VEHICLES.filter(row => DEFAULT_VINS.includes(row.vin)),
  offers: FIXTURE_OFFERS, outputs: { png: { executive: true, vin: true, morning: true }, site: true },
  createdAt: "2026-12-13T12:00:00Z", sample: true,
});
const secondSnapshot = { ...snapshot, dealer: { ...snapshot.dealer, name: "Second Prospect Chevrolet" } };
const resolved = (onboardingAvailable?: boolean): LinkResult => ({ ok: true, snapshot, onboardingAvailable });
function sourceWith(result: LinkResult = resolved(true)): StudioSource {
  return { ...fixtureSource({ siteBase: "https://example.test/spy" }), resolveLink: vi.fn().mockResolvedValue(result) };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((accept, refuse) => { resolve = accept; reject = refuse; });
  return { promise, resolve, reject };
}
function Harness({ source, path = `/spy/${tokenA}` }: { source: StudioSource; path?: string }) {
  return <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <Link to={`/spy/${tokenB}/setup`}>Switch private demo</Link>
    <Routes><Route path="/spy/:token/*" element={<ProspectSiteView source={source} base="/spy" />} /></Routes>
  </MemoryRouter>;
}
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe("actual prospect demo to setup route", () => {
  it.each([undefined, false])("hides the setup CTA without explicit onboarding capability (%s)", async capability => {
    render(<Harness source={sourceWith(resolved(capability))} />);
    await screen.findByRole("navigation", { name: "Demo pages" });
    expect(screen.queryByRole("link", { name: "Set up AutoSpy for this dealership" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Start dealership setup" })).not.toBeInTheDocument();
  });

  it("opens the real setup form for the exact resolved dealer through the capability-gated CTA", async () => {
    const source = sourceWith();
    render(<Harness source={source} />);
    const cta = await screen.findByRole("link", { name: "Set up AutoSpy for this dealership" });
    expect(cta).toHaveAttribute("href", `/spy/${tokenA}/setup`);
    fireEvent.click(cta);
    await screen.findByRole("heading", { name: "Start dealership setup" });
    expect(screen.getByText("First Prospect Chevrolet")).toBeInTheDocument();
    expect(screen.getByText(/This demo uses sample data/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Return to demo" })).toHaveAttribute("href", `/spy/${tokenA}`);
    expect(source.resolveLink).toHaveBeenCalledWith(tokenA);
  });

  it("submits from a valid private link into the request queue with the route token, without granting tenant authority", async () => {
    const source = fixtureSource({ siteBase: "https://example.test/spy" });
    const link = await source.issueLink(snapshot, "demo-real-route", "Manager", 7);
    if (!link.ok) throw new Error("link issuance failed");
    const token = link.url.split("/").pop()!;
    const send = vi.spyOn(source, "requestOnboarding");
    render(<Harness source={source} path={`/spy/${token}/setup`} />);
    await screen.findByRole("heading", { name: "Start dealership setup" });
    fireEvent.change(screen.getByLabelText("Your name"), { target: { value: "Alex Dealer" } });
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "alex@example.com" } });
    fireEvent.change(screen.getByLabelText("Role at the dealership"), { target: { value: "General Manager" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /you may contact me/ }));
    fireEvent.click(screen.getByRole("button", { name: "Set up AutoSpy for this dealership" }));
    await screen.findByText("Setup request received");
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toEqual({ token, commandId: expect.any(String), contact: { name: "Alex Dealer", email: "alex@example.com", role: "General Manager" }, consent: true });
    expect(screen.getByRole("status")).toHaveTextContent("Verification pending");
    const queue = await source.listOnboardingRequests("demo-real-route");
    expect(queue.ok && queue.requests[0].dealerName).toBe("First Prospect Chevrolet");
  });

  it("refuses direct setup navigation when the server has not enabled conversion", async () => {
    render(<Harness source={sourceWith(resolved(false))} path={`/spy/${tokenA}/setup`} />);
    await screen.findByRole("heading", { name: "This private link is no longer available." });
    expect(screen.queryByLabelText("Work email")).not.toBeInTheDocument();
    expect(screen.queryByText("First Prospect Chevrolet")).not.toBeInTheDocument();
  });

  it("refuses an invalid token through the actual fixture policy without showing the setup form", async () => {
    const source = fixtureSource({ siteBase: "https://example.test/spy" });
    render(<Harness source={source} path="/spy/invalid/setup" />);
    await screen.findByRole("heading", { name: "This private link is no longer available." });
    expect(screen.queryByLabelText("Work email")).not.toBeInTheDocument();
  });

  it("reduces denied resolution to the generic unavailable page", async () => {
    const source = sourceWith({ ok: false, error: "private diagnostic", status: 404 });
    render(<Harness source={source} path={`/spy/${tokenA}/setup`} />);
    await screen.findByRole("heading", { name: "This private link is no longer available." });
    expect(screen.queryByText("private diagnostic")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Work email")).not.toBeInTheDocument();
  });

  it("clears the displayed dealer and entered contact as soon as a different token is selected", async () => {
    const next = deferred<LinkResult>();
    const source = sourceWith();
    source.resolveLink = vi.fn(token => token === tokenA ? Promise.resolve(resolved(true)) : next.promise);
    render(<Harness source={source} path={`/spy/${tokenA}/setup`} />);
    await screen.findByRole("heading", { name: "Start dealership setup" });
    fireEvent.change(screen.getByLabelText("Work email"), { target: { value: "private@example.com" } });
    fireEvent.click(screen.getByRole("link", { name: "Switch private demo" }));
    expect(screen.queryByText("First Prospect Chevrolet")).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue("private@example.com")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Work email")).not.toBeInTheDocument();
    await act(async () => next.resolve({ ok: true, snapshot: secondSnapshot, onboardingAvailable: true }));
    expect(screen.getByText("Second Prospect Chevrolet")).toBeInTheDocument();
    expect(screen.getByLabelText("Work email")).toHaveValue("");
  });

  it("ignores a late response from a previously selected token", async () => {
    const old = deferred<LinkResult>();
    const source = sourceWith();
    source.resolveLink = vi.fn(token => token === tokenA ? old.promise : Promise.resolve({ ok: true, snapshot: secondSnapshot, onboardingAvailable: true } as LinkResult));
    render(<Harness source={source} path={`/spy/${tokenA}/setup`} />);
    fireEvent.click(screen.getByRole("link", { name: "Switch private demo" }));
    await screen.findByText("Second Prospect Chevrolet");
    await act(async () => old.resolve(resolved(true)));
    expect(screen.getByText("Second Prospect Chevrolet")).toBeInTheDocument();
    expect(screen.queryByText("First Prospect Chevrolet")).not.toBeInTheDocument();
  });

  it("clears old dealer data on a changed source and handles rejection without leaving a stale form", async () => {
    const first = sourceWith();
    const next = deferred<LinkResult>();
    const second = { ...sourceWith(), resolveLink: vi.fn(() => next.promise) };
    const view = render(<Harness source={first} path={`/spy/${tokenA}/setup`} />);
    await screen.findByText("First Prospect Chevrolet");
    view.rerender(<Harness source={second} path={`/spy/${tokenA}/setup`} />);
    expect(screen.queryByText("First Prospect Chevrolet")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Work email")).not.toBeInTheDocument();
    await act(async () => next.reject(Error("server diagnostic")));
    expect(screen.getByRole("heading", { name: "This private link is no longer available." })).toBeInTheDocument();
    expect(screen.queryByText("server diagnostic")).not.toBeInTheDocument();
  });

  it("times out a hung resolution and ignores its subsequent success", async () => {
    vi.useFakeTimers();
    const next = deferred<LinkResult>();
    const source = { ...sourceWith(), resolveLink: vi.fn(() => next.promise) };
    render(<Harness source={source} path={`/spy/${tokenA}/setup`} />);
    expect(screen.queryByLabelText("Work email")).not.toBeInTheDocument();
    await act(async () => vi.advanceTimersByTime(15_000));
    expect(screen.getByRole("heading", { name: "This private link is no longer available." })).toBeInTheDocument();
    await act(async () => next.resolve(resolved(true)));
    expect(screen.queryByText("First Prospect Chevrolet")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Work email")).not.toBeInTheDocument();
  });

  it.each(["expired", "png/executive"])("does not expose the conversion form through the unavailable %s route", async path => {
    render(<Harness source={sourceWith()} path={`/spy/${tokenA}/${path}`} />);
    await screen.findByRole("heading", { name: "This private link is no longer available." });
    expect(screen.queryByLabelText("Work email")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Set up AutoSpy for this dealership" })).not.toBeInTheDocument();
  });
});
