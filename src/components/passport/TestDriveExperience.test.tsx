import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import TestDriveExperience from "./TestDriveExperience";
import { MOCK_LISTING } from "@/pages/VehiclePassportV3";
import { derivePassport } from "@/lib/passportV2Data";
import type { VehicleListing } from "@/hooks/useVehicleListing";
import { PRICE_UNAVAILABLE } from "@/components/marketpass/priceUnavailable";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: vi.fn(), functions: { invoke: vi.fn() } } }));
vi.mock("@/lib/engagement/customerEngagement", () => ({ trackLeadSubmitted: vi.fn(), trackCustomerEngagement: vi.fn() }));

// MW-09: the public test-drive request on a phone.
const listing = MOCK_LISTING as unknown as VehicleListing;
const setup = (d = derivePassport(listing)) => {
  window.history.replaceState({}, "", "/v/demo/test-drive?preview=1");
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  return render(<TestDriveExperience listing={listing} d={d} navigate={vi.fn()} />);
};

describe("Schedule Test Drive (MW-09)", () => {
  it("labels the date and keeps every native input at 16px on phones, so Safari never zooms the page sideways", () => {
    const { container } = setup();
    const date = screen.getByLabelText("Preferred date");
    expect(date.getAttribute("type")).toBe("date");
    expect(date.className).toMatch(/min-w-0/);
    expect(screen.getByText("Choose a date")).toBeTruthy();
    for (const el of Array.from(container.querySelectorAll("#td-form input:not([type=checkbox]), #td-form textarea"))) {
      expect(el.className, el.outerHTML.slice(0, 80)).toMatch(/(^|\s)text-\[16px\]/);
      expect(el.className).toMatch(/min-w-0/);
    }
  });

  it("lays the channel choice out as a full-width row on phones", () => {
    setup();
    const group = screen.getByRole("group", { name: "Preferred contact method" });
    expect(group.querySelector("div")!.className).toMatch(/grid grid-cols-3 w-full/);
  });

  it("starts text consent unchecked, never infers it from the Text tab, and refuses to send without it", () => {
    setup();
    expect(screen.getByRole("button", { name: /Text/, pressed: true })).toBeTruthy();
    const consent = screen.getByRole("checkbox", { name: "Agree to receive text messages" }) as HTMLInputElement;
    expect(consent.checked).toBe(false);
    fireEvent.change(screen.getByPlaceholderText("Full name *"), { target: { value: "Test Shopper" } });
    fireEvent.change(screen.getByPlaceholderText("Phone number"), { target: { value: "8605550100" } });
    fireEvent.click(screen.getByRole("button", { name: /Request Test Drive/ }));
    expect(screen.queryByText("Pending dealer confirmation")).toBeNull();
    fireEvent.click(consent);
    fireEvent.click(screen.getByRole("button", { name: /Request Test Drive/ }));
    expect(screen.getByText("Pending dealer confirmation")).toBeTruthy();
    expect(screen.getByText(/reply by text to \(860\) 555-0100/)).toBeTruthy();
  });

  it("sends a call request without any text consent and says no texts follow", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: /Call/ }));
    expect(screen.queryByRole("checkbox")).toBeNull();
    fireEvent.change(screen.getByPlaceholderText("Full name *"), { target: { value: "Test Shopper" } });
    fireEvent.change(screen.getByPlaceholderText("Phone number"), { target: { value: "8605550100" } });
    fireEvent.click(screen.getByRole("button", { name: /Request Test Drive/ }));
    expect(screen.getByText("Pending dealer confirmation")).toBeTruthy();
    expect(screen.getByText(/will call \(860\) 555-0100\. No texts are sent/)).toBeTruthy();
  });

  it("says in words that the price is not shown when there is no sourced amount", () => {
    setup({ ...derivePassport(listing), price: null });
    expect(screen.getByText(PRICE_UNAVAILABLE)).toBeTruthy();
  });
});
