// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { buildSnapshot } from "@/lib/autospyStudio/snapshot";
import { FIXTURE_DEALERS, FIXTURE_COMPETITORS, FIXTURE_VEHICLES, FIXTURE_OFFERS, DEFAULT_COMPETITOR_IDS, DEFAULT_VINS } from "@/lib/autospyStudio/fixture";
import { DEFAULT_OUTPUTS, StudioStoreProvider, type Demo } from "../studioStore";
import { fixtureSource, StudioSourceProvider } from "../studioSource";
import { ReviewStep } from "./ReviewStep";

vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: vi.fn() } } }));
afterEach(cleanup);

describe("ReviewStep fixture private link lifecycle", () => {
  it("uses the source clock even when the actual date is later, and withdraws a newly issued link", async () => {
    const now = Date.parse("2020-12-11T12:00:00Z");
    const source = fixtureSource({ siteBase: "https://example.test/site", now: () => now });
    const snapshot = buildSnapshot({ dealer: FIXTURE_DEALERS[0],
      competitors: FIXTURE_COMPETITORS.filter(c => DEFAULT_COMPETITOR_IDS.includes(c.id)),
      vehicles: FIXTURE_VEHICLES.filter(v => DEFAULT_VINS.includes(v.vin)),
      offers: FIXTURE_OFFERS, outputs: DEFAULT_OUTPUTS, createdAt: "2026-12-11T11:40:00Z", sample: true });
    const demo: Demo = { id: "fixture-review", dealer: FIXTURE_DEALERS[0], competitorIds: DEFAULT_COMPETITOR_IDS.slice(),
      vins: DEFAULT_VINS.slice(), radiusMiles: 30, outputs: DEFAULT_OUTPUTS, snapshot, generation: { kind: "ready" }, updatedAt: snapshot.createdAt };
    render(<MemoryRouter initialEntries={["/review?view=publish&state=generated"]}>
      <StudioSourceProvider value={source}><StudioStoreProvider base="/autospy-studio-fixture" initial={{ [demo.id]: demo }}>
        <ReviewStep demo={demo} />
      </StudioStoreProvider></StudioSourceProvider>
    </MemoryRouter>);
    const issued = await source.issueLink(snapshot, demo.id, "Test link", 7);
    if (!issued.ok) throw new Error("issue failed");
    fireEvent.click(screen.getByRole("tab", { name: "Published links" }));
    // Refresh is on mount; the fixture source is asynchronous. A new publish
    // through the UI refreshes the list, just as in the browser matrix.
    fireEvent.click(screen.getByRole("tab", { name: "Publish access" }));
    fireEvent.click(screen.getByRole("button", { name: "Create private link" }));
    await screen.findByText("Private link created. It is shown once; copy it now.");
    fireEvent.click(screen.getByRole("tab", { name: "Published links" }));
    const row = (await screen.findByText("Test link")).closest("li")!;
    expect(within(row).getByText("Active")).toBeInTheDocument();
    fireEvent.click(within(row).getByRole("button", { name: "Withdraw" }));
    await within(row).findByText("Withdrawn", { exact: true });
    expect(within(row).queryByRole("button", { name: "Withdraw" })).not.toBeInTheDocument();
    expect(await source.resolveLink(issued.url.split("/").pop()!)).toMatchObject({ ok: false, status: 410 });
  });
});
