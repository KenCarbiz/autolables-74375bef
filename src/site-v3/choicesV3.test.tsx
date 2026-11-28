import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter } from "react-router-dom";
import ChoicesV3 from "./pages/ChoicesV3";

const renderPage = ({ openChoices = true } = {}) => {
  const result = render(
    <HelmetProvider>
      <MemoryRouter initialEntries={["/site-v3/choices"]}>
        <ChoicesV3 />
      </MemoryRouter>
    </HelmetProvider>,
  );
  if (openChoices) fireEvent.click(screen.getByRole("tab", { name: "Interactive choices" }));
  return result;
};

const decision = (product: string) => within(screen.getByRole("group", { name: `${product} decision` }));
const subtotal = (container: HTMLElement) => container.querySelector(".selection-total b") as HTMLElement;

describe("ChoicesV3 interactive choices", () => {
  it("keeps the artwork tab first and switches to the native choices", () => {
    renderPage({ openChoices: false });
    const art = screen.getByRole("tab", { name: "Customer copy" });
    const ui = screen.getByRole("tab", { name: "Interactive choices" });
    expect(art).toHaveAttribute("aria-selected", "true");
    fireEvent.click(ui);
    expect(ui).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Clear price. Individual decisions.")).toBeVisible();
  });

  it("starts every optional addition unselected with a $0 subtotal", () => {
    const { container } = renderPage();
    for (const product of ["Interior protection", "Vehicle service contract"]) {
      expect(decision(product).getByRole("button", { name: "Accept" })).toHaveAttribute("aria-pressed", "false");
      expect(decision(product).getByRole("button", { name: "Decline" })).toHaveAttribute("aria-pressed", "false");
    }
    expect(subtotal(container)).toHaveTextContent("$0");
    expect(screen.getByText("No optional items selected. Review each before signing.")).toBeInTheDocument();
  });

  it("shows included equipment as already in the advertised price", () => {
    renderPage();
    expect(screen.getByText("Already included. Not charged again.")).toBeInTheDocument();
    expect(screen.getByText("Includes installed equipment and $895 dealer doc fee.")).toBeInTheDocument();
    expect(screen.getAllByText("$45,239")).toHaveLength(1);
  });

  it("updates aria-pressed and the optional subtotal for accept and decline", () => {
    const { container } = renderPage();
    const interiorAccept = decision("Interior protection").getByRole("button", { name: "Accept" });
    const interiorDecline = decision("Interior protection").getByRole("button", { name: "Decline" });

    fireEvent.click(interiorAccept);
    expect(interiorAccept).toHaveAttribute("aria-pressed", "true");
    expect(interiorDecline).toHaveAttribute("aria-pressed", "false");
    expect(subtotal(container)).toHaveTextContent("$495");
    expect(screen.getByText("Sample selections only. Not signed or saved.")).toBeInTheDocument();

    const serviceDecline = decision("Vehicle service contract").getByRole("button", { name: "Decline" });
    fireEvent.click(serviceDecline);
    expect(serviceDecline).toHaveAttribute("aria-pressed", "true");
    expect(subtotal(container)).toHaveTextContent("$495");

    fireEvent.click(decision("Vehicle service contract").getByRole("button", { name: "Accept" }));
    expect(serviceDecline).toHaveAttribute("aria-pressed", "false");
    expect(subtotal(container)).toHaveTextContent("$2,490");

    fireEvent.click(interiorDecline);
    expect(interiorDecline).toHaveAttribute("aria-pressed", "true");
    expect(interiorAccept).toHaveAttribute("aria-pressed", "false");
    expect(subtotal(container)).toHaveTextContent("$1,995");
  });

  it("states that the selections are illustrative and not saved", () => {
    renderPage();
    expect(screen.getByText(/selections are not saved/)).toBeInTheDocument();
  });
});
