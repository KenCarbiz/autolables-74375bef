import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { DealerImageStudioPreview, type StudioProjection } from "./DealerImageStudioPreview";

const preview: StudioProjection = {
  state: "preview", editable: false, saveEnabled: false,
  sections: [{ id: "new", available: true }, { id: "used", available: true }, { id: "cpo", available: false }],
  channels: [
    { channel: "marketpass", conditions: [{ condition: "new", available: true }, { condition: "used", available: false }, { condition: "cpo", available: false }] },
    { channel: "customer-room", conditions: [{ condition: "new", available: false }] },
  ],
  revisions: { platform: "1", rooftop: "2", preferences: "3" },
};

describe("Dealer Image Studio isolated preview", () => {
  it("renders all eight sections and distinguishes permissions from activation", () => {
    render(<DealerImageStudioPreview projection={preview} />);
    expect(screen.getAllByRole("article")).toHaveLength(8);
    expect(screen.getByText("Read-only development preview")).toBeTruthy();
    expect(within(screen.getByRole("article", { name: "New vehicles" })).getByText("Eligible in preview")).toBeTruthy();
    expect(within(screen.getByRole("article", { name: "Certified pre-owned" })).getByText("Not eligible")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
  });
  it("renders all nine channel rows and defaults omitted entries to not eligible", () => {
    render(<DealerImageStudioPreview projection={preview} />);
    const matrix = screen.getByRole("table");
    expect(within(matrix).getAllByRole("row")).toHaveLength(10);
    const marketpass = within(matrix).getByRole("row", { name: /^MarketPASS/ });
    expect(within(marketpass).getAllByText("Eligible in preview")).toHaveLength(1);
    expect(within(marketpass).getAllByText("Not eligible")).toHaveLength(2);
    const feed = within(matrix).getByRole("row", { name: /^Inventory feed/ });
    expect(within(feed).getAllByText("Not eligible")).toHaveLength(3);
  });
  it("does not disclose sections or channel data when entitlement is missing", () => {
    render(<DealerImageStudioPreview projection={{ state: "unavailable", reason: "subscription-required", editable: false, saveEnabled: false, sections: [] }} />);
    expect(screen.getByRole("status").textContent).toContain("A current subscription");
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryAllByRole("article")).toHaveLength(0);
  });
  it("fails closed on missing projection", () => {
    render(<DealerImageStudioPreview projection={null} />);
    expect(screen.getByText("Dealer Image Studio unavailable")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  });
  it("treats ambiguous duplicate section and channel decisions as ineligible", () => {
    render(<DealerImageStudioPreview projection={{ ...preview, sections: [...preview.sections, { id: "new", available: true }], channels: [...preview.channels, preview.channels[0]] }} />);
    expect(within(screen.getByRole("article", { name: "New vehicles" })).getByText("Not eligible")).toBeTruthy();
    const row = screen.getByRole("row", { name: /^MarketPASS/ });
    expect(within(row).getAllByText("Not eligible")).toHaveLength(3);
  });
});
