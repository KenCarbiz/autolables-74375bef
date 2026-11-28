import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DocumentSelector } from "./DocumentShowcase";
import { PreviewStage } from "./PreviewStage";
import { PhoneArt, ProductViewSelector } from "./ProductViewSelector";
import { SiteV3Header } from "./SiteV3Layout";

const device = (container: HTMLElement) => container.querySelector(".device") as HTMLElement;

describe("PreviewStage theme controls", () => {
  it("sets aria-pressed and the device theme from the explicit buttons", () => {
    const { container } = render(
      <PreviewStage>
        <p>Sample interface</p>
      </PreviewStage>,
    );
    const light = screen.getByRole("button", { name: "Light" });
    const dark = screen.getByRole("button", { name: "Dark" });
    expect(light).toHaveAttribute("aria-pressed", "true");
    expect(dark).toHaveAttribute("aria-pressed", "false");
    expect(device(container)).toHaveAttribute("data-theme", "light");

    fireEvent.click(dark);
    expect(dark).toHaveAttribute("aria-pressed", "true");
    expect(light).toHaveAttribute("aria-pressed", "false");
    expect(device(container)).toHaveAttribute("data-theme", "dark");
  });

  it("previews the opposite appearance on hover/focus and restores on leave/blur", () => {
    const { container } = render(
      <PreviewStage>
        <p>Sample interface</p>
      </PreviewStage>,
    );
    const stage = container.querySelector(".preview-stage") as HTMLElement;
    fireEvent.mouseEnter(stage);
    expect(device(container)).toHaveAttribute("data-theme", "dark");
    fireEvent.mouseLeave(stage);
    expect(device(container)).toHaveAttribute("data-theme", "light");

    fireEvent.click(screen.getByRole("button", { name: "Dark" }));
    fireEvent.focus(stage);
    expect(device(container)).toHaveAttribute("data-theme", "light");
    fireEvent.blur(stage);
    expect(device(container)).toHaveAttribute("data-theme", "dark");
    expect(screen.getByRole("button", { name: "Dark" })).toHaveAttribute("aria-pressed", "true");
  });
});

describe("ProductViewSelector", () => {
  it("switches between the artwork and the native interface tabs", () => {
    render(
      <ProductViewSelector
        artTab="MarketPASS"
        uiTab="Connected record"
        art={<PhoneArt src="/phone.png" alt="Phone artwork" label="MARKETPASS" />}
      >
        <p>Native interface</p>
      </ProductViewSelector>,
    );
    const artTab = screen.getByRole("tab", { name: "MarketPASS" });
    const uiTab = screen.getByRole("tab", { name: "Connected record" });
    expect(artTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getByAltText("Phone artwork")).toBeVisible();

    fireEvent.click(uiTab);
    expect(uiTab).toHaveAttribute("aria-selected", "true");
    expect(artTab).toHaveAttribute("aria-selected", "false");
    expect(screen.getByText("Native interface")).toBeVisible();
    expect(screen.getByAltText("Phone artwork").closest("[role=tabpanel]")).toHaveAttribute("hidden");
  });
});

describe("DocumentSelector", () => {
  it("switches the paper preview and selection state for all four documents", () => {
    const { container } = render(<DocumentSelector />);
    const preview = () => container.querySelector(".paper-stage") as HTMLElement;
    expect(screen.getAllByRole("tab")).toHaveLength(4);
    expect(preview()).toHaveAttribute("data-preview", "used");
    expect(screen.getByText("USED-CAR WINDOW STICKER")).toBeInTheDocument();

    const buyers = screen.getByRole("tab", { name: /FTC Buyers Guide/ });
    fireEvent.click(buyers);
    expect(buyers).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: /Used-car window sticker/ })).toHaveAttribute("aria-selected", "false");
    expect(preview()).toHaveAttribute("data-preview", "buyers");
    expect(screen.getByAltText(/Official FTC English Buyers Guide/)).toBeInTheDocument();
    expect(preview().querySelector(".paper")).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: /New-car dealer addendum/ }));
    expect(screen.getByText("NEW-CAR DEALER ADDENDUM")).toBeInTheDocument();
    expect(screen.getByRole("article", { name: /not a production print master/ })).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole("tab", { name: /New-car dealer addendum/ }), { key: "ArrowDown" });
    expect(preview()).toHaveAttribute("data-preview", "addendum");
    expect(screen.getByRole("tab", { name: /Used-car dealer addendum/ })).toHaveFocus();
  });
});

describe("SiteV3Header mobile menu", () => {
  it("closes on Escape and returns focus to the menu button", () => {
    render(
      <MemoryRouter initialEntries={["/site-v3"]}>
        <SiteV3Header />
      </MemoryRouter>,
    );
    const toggle = screen.getByRole("button", { name: "Menu" });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const nav = screen.getByRole("navigation", { name: "Main navigation" });
    expect(nav).toHaveClass("open");

    const pricing = screen.getByRole("link", { name: "Pricing" });
    pricing.focus();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(nav).not.toHaveClass("open");
    expect(toggle).toHaveFocus();
  });

  it("links the primary action and login to the production routes", () => {
    render(
      <MemoryRouter initialEntries={["/site-v3/documents"]}>
        <SiteV3Header />
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "Request a Demo" })).toHaveAttribute("href", "/site-v3/dealer-inquiry");
    expect(screen.getByRole("link", { name: "Login" })).toHaveAttribute("href", "/login");
    const current = screen.getAllByRole("link", { name: "Documents & Stickers" });
    expect(current.every((link) => link.getAttribute("aria-current") === "page")).toBe(true);
  });
});
