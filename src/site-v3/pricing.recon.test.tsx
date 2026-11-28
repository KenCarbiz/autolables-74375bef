import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter } from "react-router-dom";
import PricingV3 from "./pages/PricingV3";
import ReconV3 from "./pages/ReconV3";

const wrap = (node: JSX.Element) =>
  render(
    <HelmetProvider>
      <MemoryRouter>{node}</MemoryRouter>
    </HelmetProvider>,
  );

describe("Pricing page", () => {
  it("shows the three plans with pending pricing and tier-preselecting inquiry links", () => {
    wrap(<PricingV3 />);
    const plans = screen.getAllByRole("article");
    expect(plans).toHaveLength(3);
    expect(screen.getAllByText("Confirm current pricing")).toHaveLength(3);
    for (const plan of plans) expect(plan.textContent).not.toMatch(/\$\d/);
    for (const [name, key] of [
      ["Essential", "essential"],
      ["Unlimited", "unlimited"],
      ["Compliance Pro", "pro"],
    ]) {
      expect(screen.getByRole("link", { name: `Discuss ${name}` })).toHaveAttribute(
        "href",
        `/site-v3/dealer-inquiry?plan=${key}`,
      );
    }
    expect(within(plans[1]).getByRole("link")).toHaveClass("button");
    expect(within(plans[0]).getByRole("link")).toHaveClass("button", "secondary");
  });

  it("opens the pricing preview dialog", () => {
    wrap(<PricingV3 />);
    fireEvent.click(screen.getByRole("button", { name: "About this pricing preview" }));
    expect(screen.getByRole("heading", { name: "Commercial scope needs confirmation.", hidden: true })).toBeInTheDocument();
  });
});

describe("Reconditioning page", () => {
  it("labels the module rolling out and routes interest to the inquiry with recon preselected", () => {
    wrap(<ReconV3 />);
    expect(screen.getAllByText(/rolling out/i).length).toBeGreaterThanOrEqual(3);
    expect(screen.getByRole("link", { name: "Register rollout interest" })).toHaveAttribute(
      "href",
      "/site-v3/dealer-inquiry?interest=recon",
    );
    expect(screen.getByText(/Internal preparation costs are not customer charges/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/launch(es|ing)? (on|in) /i);
  });

  it("shows the workflow states and toggles the preview theme", () => {
    const { container } = wrap(<ReconV3 />);
    const steps = within(screen.getByRole("list", { name: "Preparation steps" })).getAllByRole("listitem");
    expect(steps.map((step) => step.textContent)).toEqual(["Intake", "Estimate", "Approval", "Work", "Ready review"]);
    expect(steps[3]).toHaveAttribute("aria-current", "step");
    expect(screen.getByText("Deferred")).toBeInTheDocument();
    expect(screen.getByText("Awaiting final review")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Dark" }));
    expect(container.querySelector(".device")).toHaveAttribute("data-theme", "dark");
  });
});
