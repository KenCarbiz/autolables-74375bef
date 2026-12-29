import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import HandoverDialog from "./HandoverDialog";

describe("HandoverDialog", () => {
  it("needs a receipt before it can be confirmed, and passes it trimmed", () => {
    const onConfirm = vi.fn();
    render(<HandoverDialog vehicle="2025 INFINITI QX80" open pending={false} error={null} onCancel={() => {}} onConfirm={onConfirm} />);
    const submit = screen.getByRole("button", { name: /record handover/i });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/delivery receipt number/i), { target: { value: "  DR-7 " } });
    expect(submit).not.toBeDisabled();
    fireEvent.click(submit);
    expect(onConfirm).toHaveBeenCalledWith("DR-7");
  });

  it("shows the server's reason", () => {
    render(<HandoverDialog vehicle={null} open pending={false} error="The vehicle is not cleared for delivery yet." onCancel={() => {}} onConfirm={() => {}} />);
    expect(screen.getByRole("alert")).toHaveTextContent("not cleared for delivery");
  });
});
