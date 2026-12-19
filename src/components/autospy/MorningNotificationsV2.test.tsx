import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AutospyScope } from "@/lib/autospy/contracts";
import type { MorningNotificationItemV2, MorningNotificationsV2 as MorningNotificationsEnvelope, MorningNotificationSeenV2 } from "@/lib/autospy/morningNotificationsV2Contract";
import { MorningNotificationsV2, type MorningNotificationSeenAction } from "./MorningNotificationsV2";

// Synthetic component inputs only. The application has no route or import for
// these fixtures, and these tests never contact a hosted API or provider.
const scope: AutospyScope = { tenantId: "11111111-1111-4111-8111-111111111111", rooftopId: "22222222-2222-4222-8222-222222222222", oem: "CHEVROLET" };
const userId = "33333333-3333-4333-8333-333333333333";
const reportId = "44444444-4444-4444-8444-444444444444";
const otherReportId = "44444444-4444-4444-8444-444444444445";
const commandId = "66666666-6666-4666-8666-666666666666";
const itemVersion = "a".repeat(64);
const dueAt = "2026-12-13T10:00:00.000Z";
const publishedAt = "2026-12-13T10:02:00.000Z";
const seenAt = "2026-12-13T10:30:00.000Z";

function item(overrides: Partial<MorningNotificationItemV2> = {}): MorningNotificationItemV2 {
  return { reportId, itemVersion, reportDate: "2026-12-13", timezone: "America/New_York", publishedAt, dueAt, expiresAt: "2026-12-13T13:00:00.000Z", seenAt: null, ...overrides };
}
function listFixture(items = [item()], currentScope = scope): MorningNotificationsEnvelope {
  const at = Date.now();
  return { schema: "autospy-morning-notifications/2", scope: { ...currentScope, oem: "CHEVROLET" }, asOf: new Date(at).toISOString(), validUntil: new Date(at + 15_000).toISOString(), items, unseenCount: items.filter(value => value.seenAt === null).length };
}
function seenFixture(action: MorningNotificationSeenAction = { reportId, itemVersion, commandId }, currentScope = scope): MorningNotificationSeenV2 {
  const at = Date.now();
  return { schema: "autospy-morning-notification-seen/2", scope: { ...currentScope, oem: "CHEVROLET" }, asOf: new Date(at).toISOString(), validUntil: new Date(at + 15_000).toISOString(), reportId: action.reportId, seenAt: new Date(at).toISOString(), commandId: action.commandId, replayed: false };
}
function loaders() {
  return {
    loadList: vi.fn<(_signal: AbortSignal) => Promise<unknown>>(async () => listFixture()),
    markSeen: vi.fn<(_action: MorningNotificationSeenAction, _signal: AbortSignal) => Promise<unknown>>(async action => seenFixture(action)),
  };
}
function deferred() {
  let resolve!: (value: unknown) => void;
  const promise = new Promise<unknown>(done => { resolve = done; });
  return { promise, resolve };
}
async function flush() { await act(async () => { await Promise.resolve(); }); }
async function advance(ms: number) { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); }
const seenButton = () => screen.getByRole("button", { name: "Mark notification for 2026-12-13 seen" });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-13T11:00:00.000Z"));
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  vi.spyOn(crypto, "randomUUID").mockReturnValue(commandId);
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe("authenticated morning notification inbox", () => {
  it("shows exact due/unseen/seen counts, original times and a report link without acknowledging it", async () => {
    const calls = loaders();
    calls.loadList.mockResolvedValue(listFixture([item(), item({ reportId: otherReportId, reportDate: "2026-12-12", seenAt })]));
    const view = render(<MorningNotificationsV2 userId={userId} scope={scope} {...calls} />); await flush();
    expect(screen.getByText("1 unseen · 1 seen · 2 due notifications")).toBeInTheDocument();
    expect(screen.getByText("Unseen")).toBeInTheDocument();
    expect(screen.getByText("Seen")).toBeInTheDocument();
    for (const time of [dueAt, publishedAt, seenAt, item().expiresAt]) expect(view.container.querySelector(`time[datetime="${time}"]`)).toBeInTheDocument();
    expect(screen.getByText(/It does not confirm that the report has been read/)).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Open report for 2026-12-13" });
    expect(link).toHaveAttribute("href", `/autospy/chevrolet/morning-reports?report=${reportId}`);
    // Prevent jsdom navigation after exercising the component's click handler.
    link.addEventListener("click", event => event.preventDefault());
    fireEvent.click(link);
    expect(calls.markSeen).not.toHaveBeenCalled();
    expect(crypto.randomUUID).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Mark notification for 2026-12-12 seen" })).toBeDisabled();
    expect(calls.loadList).toHaveBeenCalledTimes(1);
  });

  it("shows an authorized empty inbox without a sample or automatic mutation", async () => {
    const calls = loaders(); calls.loadList.mockResolvedValue(listFixture([]));
    render(<MorningNotificationsV2 userId={userId} scope={scope} {...calls} />); await flush();
    expect(screen.getByText("0 unseen · 0 seen · 0 due notifications")).toBeInTheDocument();
    expect(screen.getByText("No morning notifications are due for this store.")).toBeInTheDocument();
    expect(screen.queryByRole("article")).not.toBeInTheDocument();
    expect(calls.markSeen).not.toHaveBeenCalled();
  });

  it.each(["denied", "wrong count", "future item", "wrong scope", "extra metadata"] as const)("rejects %s list data and stops automatic reads", async kind => {
    const calls = loaders(), raw = listFixture();
    if (kind === "denied") calls.loadList.mockRejectedValue(Error("private refusal detail"));
    else calls.loadList.mockResolvedValue(kind === "wrong count" ? { ...raw, unseenCount: 4 } :
      kind === "future item" ? listFixture([item({ dueAt: "2026-12-13T12:00:00.000Z" })]) :
      kind === "wrong scope" ? { ...raw, scope: { ...scope, rooftopId: "22222222-2222-4222-8222-222222222223" } } :
      { ...raw, catalogFingerprint: "private-catalog" });
    render(<MorningNotificationsV2 userId={userId} scope={scope} {...calls} />); await flush();
    expect(screen.getByText(/Morning notifications are unavailable/)).toBeInTheDocument();
    expect(screen.queryByText("Report for 2026-12-13")).not.toBeInTheDocument();
    expect(screen.queryByText("private refusal detail")).not.toBeInTheDocument();
    await advance(60_000);
    expect(calls.loadList).toHaveBeenCalledTimes(1);
    expect(calls.markSeen).not.toHaveBeenCalled();
  });

  it("uses one command per explicit action, serializes acknowledgement and refresh, and waits for authoritative seen state", async () => {
    const calls = loaders(), receipt = deferred(), refreshed = deferred();
    calls.markSeen.mockImplementation(() => receipt.promise);
    calls.loadList.mockImplementationOnce(async () => listFixture()).mockImplementationOnce(() => refreshed.promise);
    render(<MorningNotificationsV2 userId={userId} scope={scope} {...calls} />); await flush();
    const button = seenButton();
    fireEvent.click(button); fireEvent.click(button); await flush();
    expect(calls.markSeen).toHaveBeenCalledTimes(1);
    expect(calls.markSeen).toHaveBeenCalledWith({ reportId, itemVersion, commandId }, expect.any(AbortSignal));
    expect(crypto.randomUUID).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Unseen")).toBeInTheDocument();
    expect(screen.queryByText("Seen")).not.toBeInTheDocument();
    expect(button).toBeDisabled();
    expect(screen.getByRole("button", { name: "Refresh notifications" })).toBeDisabled();
    expect(screen.getByRole("link", { name: "Open report for 2026-12-13" })).toHaveAttribute("aria-disabled", "true");
    await advance(13_000);
    expect(calls.loadList).toHaveBeenCalledTimes(1);
    receipt.resolve(seenFixture()); await flush();
    expect(calls.loadList).toHaveBeenCalledTimes(2);
    expect(screen.queryByText("Unseen")).not.toBeInTheDocument();
    expect(screen.queryByText("Seen")).not.toBeInTheDocument();
    expect(screen.getByText("Loading authorized morning notifications…")).toBeInTheDocument();
    refreshed.resolve(listFixture([item({ seenAt: new Date(Date.now()).toISOString() })])); await flush();
    expect(screen.getByText("0 unseen · 1 seen · 1 due notification")).toBeInTheDocument();
    expect(screen.getByText("Seen")).toBeInTheDocument();
    expect(seenButton()).toBeDisabled();
    expect(calls.markSeen).toHaveBeenCalledTimes(1);
  });

  it("does not infer seen success when the post-acknowledgement authorized list still says unseen", async () => {
    const calls = loaders();
    render(<MorningNotificationsV2 userId={userId} scope={scope} {...calls} />); await flush();
    fireEvent.click(seenButton()); await flush();
    expect(calls.markSeen).toHaveBeenCalledTimes(1);
    expect(calls.loadList).toHaveBeenCalledTimes(2);
    expect(screen.getByText("1 unseen · 0 seen · 1 due notification")).toBeInTheDocument();
    expect(screen.getByText("Unseen")).toBeInTheDocument();
    expect(seenButton()).toBeEnabled();
  });

  it.each(["rejected", "wrong command", "wrong report", "expired receipt"] as const)("clears metadata for a %s acknowledgement without replaying or refreshing automatically", async kind => {
    const calls = loaders();
    if (kind === "rejected") calls.markSeen.mockRejectedValue(Error("private mutation result"));
    else calls.markSeen.mockImplementation(async action => {
      const raw = seenFixture(action);
      return kind === "wrong command" ? { ...raw, commandId: "66666666-6666-4666-8666-666666666667" } :
        kind === "wrong report" ? { ...raw, reportId: otherReportId } : { ...raw, validUntil: raw.asOf };
    });
    render(<MorningNotificationsV2 userId={userId} scope={scope} {...calls} />); await flush();
    fireEvent.click(seenButton()); await flush();
    expect(screen.getByText(/acknowledgement could not be confirmed/)).toBeInTheDocument();
    expect(screen.queryByText("Report for 2026-12-13")).not.toBeInTheDocument();
    expect(screen.queryByText("private mutation result")).not.toBeInTheDocument();
    await advance(60_000);
    expect(calls.markSeen).toHaveBeenCalledTimes(1);
    expect(calls.loadList).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Refresh notifications" })); await flush();
    expect(calls.loadList).toHaveBeenCalledTimes(2);
    expect(calls.markSeen).toHaveBeenCalledTimes(1);
  });

  it("clears all metadata when access is refused after an acknowledged command", async () => {
    const calls = loaders();
    calls.loadList.mockImplementationOnce(async () => listFixture()).mockRejectedValueOnce(Error("access revoked"));
    render(<MorningNotificationsV2 userId={userId} scope={scope} {...calls} />); await flush();
    fireEvent.click(seenButton()); await flush();
    expect(screen.getByText(/Morning notifications are unavailable/)).toBeInTheDocument();
    expect(screen.queryByText("Report for 2026-12-13")).not.toBeInTheDocument();
    expect(screen.queryByText("Seen")).not.toBeInTheDocument();
    await advance(60_000);
    expect(calls.loadList).toHaveBeenCalledTimes(2);
    expect(calls.markSeen).toHaveBeenCalledTimes(1);
  });

  it("renews serially, blocks acknowledgements during renewal, and expires metadata while a renewal hangs", async () => {
    const calls = loaders(), hung = deferred(); let signal: AbortSignal | undefined;
    calls.loadList.mockImplementationOnce(async () => listFixture()).mockImplementationOnce(async () => listFixture()).mockImplementationOnce(value => { signal = value; return hung.promise; });
    render(<MorningNotificationsV2 userId={userId} scope={scope} {...calls} />); await flush();
    await advance(13_000); expect(calls.loadList).toHaveBeenCalledTimes(2);
    await advance(13_000);
    expect(calls.loadList).toHaveBeenCalledTimes(3);
    expect(screen.getByText("Report for 2026-12-13")).toBeInTheDocument();
    expect(seenButton()).toBeDisabled(); fireEvent.click(seenButton());
    expect(calls.markSeen).not.toHaveBeenCalled();
    await advance(2_001);
    expect(screen.queryByText("Report for 2026-12-13")).not.toBeInTheDocument();
    expect(screen.queryByText("1 unseen · 0 seen · 1 due notification")).not.toBeInTheDocument();
    expect(screen.getByText(/Notification access expired/)).toBeInTheDocument();
    await advance(13_000);
    expect(signal?.aborted).toBe(true);
    hung.resolve(listFixture()); await flush();
    expect(screen.queryByText("Report for 2026-12-13")).not.toBeInTheDocument();
    expect(calls.loadList).toHaveBeenCalledTimes(3);
    fireEvent.click(screen.getByRole("button", { name: "Refresh notifications" })); await flush();
    expect(screen.getByText("Report for 2026-12-13")).toBeInTheDocument();
    expect(calls.loadList).toHaveBeenCalledTimes(4);
  });

  it("expires metadata during a hung acknowledgement, aborts at timeout and ignores its late receipt", async () => {
    const calls = loaders(), hung = deferred(); let signal: AbortSignal | undefined;
    calls.markSeen.mockImplementation((_action, value) => { signal = value; return hung.promise; });
    render(<MorningNotificationsV2 userId={userId} scope={scope} {...calls} />); await flush();
    await advance(5_000); fireEvent.click(seenButton()); await flush();
    await advance(10_001);
    expect(screen.queryByText("Report for 2026-12-13")).not.toBeInTheDocument();
    expect(screen.getByText(/Notification access expired/)).toBeInTheDocument();
    expect(calls.loadList).toHaveBeenCalledTimes(1);
    await advance(5_000);
    expect(signal?.aborted).toBe(true);
    expect(screen.getByText(/acknowledgement could not be confirmed/)).toBeInTheDocument();
    hung.resolve(seenFixture()); await flush(); await advance(60_000);
    expect(calls.markSeen).toHaveBeenCalledTimes(1);
    expect(calls.loadList).toHaveBeenCalledTimes(1);
    calls.loadList.mockResolvedValue(listFixture([item({ seenAt })]));
    fireEvent.click(screen.getByRole("button", { name: "Refresh notifications" })); await flush();
    expect(screen.getByText("Seen")).toBeInTheDocument();
    expect(calls.markSeen).toHaveBeenCalledTimes(1);
  });

  it("removes metadata immediately after a refused renewal and stops background reads", async () => {
    const calls = loaders();
    calls.loadList.mockImplementationOnce(async () => listFixture()).mockRejectedValueOnce(Error("revoked"));
    render(<MorningNotificationsV2 userId={userId} scope={scope} {...calls} />); await flush();
    await advance(13_000);
    expect(screen.queryByText("Report for 2026-12-13")).not.toBeInTheDocument();
    expect(screen.getByText(/Morning notifications are unavailable/)).toBeInTheDocument();
    await advance(60_000);
    expect(calls.loadList).toHaveBeenCalledTimes(2);
    expect(calls.markSeen).not.toHaveBeenCalled();
  });

  it("aborts acknowledgements on scope transitions and pending reads on user changes or unmount", async () => {
    const calls = loaders(), oldAck = deferred(), newUserRead = deferred();
    const nextScope = { ...scope, rooftopId: "22222222-2222-4222-8222-222222222223" };
    let oldSignal: AbortSignal | undefined, nextSignal: AbortSignal | undefined;
    calls.markSeen.mockImplementation((_action, signal) => { oldSignal = signal; return oldAck.promise; });
    calls.loadList.mockImplementationOnce(async () => listFixture()).mockImplementationOnce(async () => listFixture([], nextScope)).mockImplementationOnce(signal => { nextSignal = signal; return newUserRead.promise; });
    const view = render(<MorningNotificationsV2 userId={userId} scope={scope} {...calls} />); await flush();
    fireEvent.click(seenButton()); await flush();
    view.rerender(<MorningNotificationsV2 userId={userId} scope={nextScope} {...calls} />); await flush();
    expect(oldSignal?.aborted).toBe(true);
    expect(screen.getByText("No morning notifications are due for this store.")).toBeInTheDocument();
    oldAck.resolve(seenFixture()); await flush();
    expect(calls.loadList).toHaveBeenCalledTimes(2);
    view.rerender(<MorningNotificationsV2 userId="33333333-3333-4333-8333-333333333334" scope={nextScope} {...calls} />); await flush();
    expect(screen.queryByText("No morning notifications are due for this store.")).not.toBeInTheDocument();
    view.unmount(); expect(nextSignal?.aborted).toBe(true);
    newUserRead.resolve(listFixture([], nextScope)); await flush(); await advance(60_000);
    expect(calls.loadList).toHaveBeenCalledTimes(3);
    expect(calls.markSeen).toHaveBeenCalledTimes(1);
  });

  it.each(["hidden", "offline"] as const)("suppresses initial reads and aborts acknowledgements while %s, requiring an explicit refresh", async mode => {
    const visibility = vi.spyOn(document, "visibilityState", "get"), online = vi.spyOn(navigator, "onLine", "get");
    const changeEnvironment = (available: boolean) => {
      if (mode === "hidden") { visibility.mockReturnValue(available ? "visible" : "hidden"); fireEvent(document, new Event("visibilitychange")); }
      else { online.mockReturnValue(available); fireEvent(window, new Event(available ? "online" : "offline")); }
    };
    changeEnvironment(false);
    const calls = loaders(), hung = deferred(); let signal: AbortSignal | undefined;
    calls.markSeen.mockImplementation((_action, value) => { signal = value; return hung.promise; });
    render(<MorningNotificationsV2 userId={userId} scope={scope} {...calls} />); await flush();
    expect(calls.loadList).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Refresh notifications" })).toBeDisabled();
    changeEnvironment(true); await flush();
    expect(calls.loadList).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Refresh notifications" })); await flush();
    fireEvent.click(seenButton()); await flush();
    changeEnvironment(false); await flush();
    expect(signal?.aborted).toBe(true);
    expect(screen.queryByText("Report for 2026-12-13")).not.toBeInTheDocument();
    await advance(60_000); changeEnvironment(true); await flush();
    hung.resolve(seenFixture()); await flush();
    expect(calls.loadList).toHaveBeenCalledTimes(1);
    expect(calls.markSeen).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Report for 2026-12-13")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refresh notifications" })); await flush();
    expect(screen.getByText("Report for 2026-12-13")).toBeInTheDocument();
    expect(calls.loadList).toHaveBeenCalledTimes(2);
    expect(calls.markSeen).toHaveBeenCalledTimes(1);
  });

  it.each(["mark seen", "open report"] as const)("checks the absolute lease again at %s even before an expiry timer can run", async action => {
    const calls = loaders();
    render(<MorningNotificationsV2 userId={userId} scope={scope} {...calls} />); await flush();
    const card = within(screen.getByRole("article", { name: "Notification for 2026-12-13" }));
    vi.setSystemTime(new Date("2026-12-13T11:00:16.000Z"));
    if (action === "mark seen") fireEvent.click(card.getByRole("button"));
    else expect(fireEvent.click(card.getByRole("link"))).toBe(false);
    expect(calls.markSeen).not.toHaveBeenCalled();
    expect(screen.queryByText("Report for 2026-12-13")).not.toBeInTheDocument();
    expect(screen.getByText(/Notification access expired/)).toBeInTheDocument();
  });
});
