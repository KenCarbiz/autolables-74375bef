import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { buildSnapshot } from "@/lib/autospyStudio/snapshot";
import { DEFAULT_COMPETITOR_IDS, DEFAULT_VINS, FIXTURE_COMPETITORS, FIXTURE_DEALERS, FIXTURE_OFFERS, FIXTURE_VEHICLES, SILVERADO_VIN } from "@/lib/autospyStudio/fixture";
import { DealerOverviewHero, ExpiredLink } from "./DealerSite";
import { DealerMasthead } from "./EditorialBrand";
import { ComparisonList } from "../ComparisonList";

const s = buildSnapshot({
  dealer: FIXTURE_DEALERS[0],
  competitors: FIXTURE_COMPETITORS.filter(c => DEFAULT_COMPETITOR_IDS.includes(c.id)),
  vehicles: FIXTURE_VEHICLES.filter(v => DEFAULT_VINS.includes(v.vin)),
  offers: FIXTURE_OFFERS,
  outputs: { png: { executive: true, vin: true, morning: true }, site: true },
  createdAt: "2026-12-11T12:00:00Z", sample: true,
});
const cmp = s.comparisons.find(c => c.vin === SILVERADO_VIN)!;

describe("editorial dealer presentation", () => {
  it("uses the authorized dealer name and clearly labels sample data", () => {
    const { rerender } = render(<DealerMasthead dealer={s.dealer} sample />);
    expect(screen.getByText(s.dealer.name)).toBeTruthy();
    expect(screen.getByText(/Illustrative demo/)).toBeTruthy();
    rerender(<DealerMasthead dealer={{ ...s.dealer, name: "Another authorized dealer" }} sample={false} />);
    expect(screen.queryByText(s.dealer.name)).toBeNull();
    expect(screen.queryByText(/Illustrative demo/)).toBeNull();
  });
  it("does not expose a rooftop or claim an exact refusal reason on the expired screen", () => {
    render(<ExpiredLink />);
    expect(screen.getByRole("heading", { name: /private link is no longer available/i })).toBeTruthy();
    expect(screen.queryByText(s.dealer.name)).toBeNull();
    expect(screen.queryByText(/Illustrative demo/)).toBeNull();
  });
  it("uses actual snapshot prices and current rank rather than inventing historical rank", () => {
    const onlySilverado = { ...s, comparisons: [cmp] };
    render(<MemoryRouter><DealerOverviewHero snapshot={onlySilverado} linkBase="/fixture" /></MemoryRouter>);
    expect(screen.getByRole("heading").textContent).toContain("#3");
    expect(screen.getByRole("heading").textContent).not.toContain("moved");
    expect(screen.getByText("$50,400")).toBeTruthy();
    expect(screen.getByText("$48,900")).toBeTruthy();
    expect(screen.getByText(/Your advertised price:.*49,995.*1,095/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Review Silverado/ }).getAttribute("href")).toBe("/fixture/vin/" + SILVERADO_VIN);
  });
  it("highlights the subject in price order, never ranks Cargill, and opens the real evidence row", () => {
    const open = vi.fn();
    render(<ComparisonList cmp={cmp} onOpen={open} />);
    const rows = within(screen.getByRole("list", { name: /Qualified offers/ })).getAllByRole("listitem");
    expect(rows).toHaveLength(6);
    expect(rows[2].textContent).toContain("Scranton Chevrolet");
    expect(rows[2].querySelector('[aria-current="true"]')).toBeTruthy();
    expect(rows[5].textContent).toContain("Drivetrain differs");
    expect(rows[5].textContent).not.toContain("$47,800");
    fireEvent.click(screen.getByRole("button", { name: /Colonial Chevrolet.*Open evidence/ }));
    expect(open).toHaveBeenCalledWith(cmp.rows[0]);
  });
});
