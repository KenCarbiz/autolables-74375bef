import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import VinEntryForm from "./VinEntryForm";

const VIN = "1HGCM82633A004352";

function Harness({ onStart, isStock = () => false }: { onStart: (raw: string) => void; isStock?: (t: string) => boolean }) {
  const [value, setValue] = useState("");
  return <VinEntryForm value={value} onValueChange={setValue} onStart={onStart} onScan={vi.fn()} running={false} isStock={isStock} />;
}

const field = () => screen.getByLabelText("VIN or stock number");

describe("VinEntryForm (COR-05)", () => {
  it("starts a clean 17-character VIN on its own", () => {
    const onStart = vi.fn();
    render(<Harness onStart={onStart} />);
    fireEvent.change(field(), { target: { value: VIN.toLowerCase() } });
    expect(onStart).toHaveBeenCalledWith(VIN);
  });

  it("proposes 1 and 0 for a typed I, O or Q and sends nothing until the proposal is pressed", () => {
    const onStart = vi.fn();
    render(<Harness onStart={onStart} />);
    fireEvent.change(field(), { target: { value: "IHGCM82633AOO4352" } });
    expect(onStart).not.toHaveBeenCalled();
    expect(screen.getByText("Is this the VIN?")).toBeInTheDocument();
    expect(document.querySelectorAll("[data-vin-proposals] mark")).toHaveLength(3);
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^Use ${VIN}. Verified`) }));
    expect(onStart).toHaveBeenCalledWith(VIN);
    expect(field()).toHaveValue(VIN);
  });

  it("uses the one window whose check digit passes and says what it left out", () => {
    const onStart = vi.fn();
    render(<Harness onStart={onStart} />);
    fireEvent.change(field(), { target: { value: `X${VIN}` } });
    fireEvent.submit(field().closest("form")!);
    expect(onStart).toHaveBeenCalledWith(VIN);
    expect(screen.getByRole("status")).toHaveTextContent(`Looked up ${VIN}`);
    expect(screen.getByRole("status")).toHaveTextContent("Left out X at the start.");
    expect(field()).toHaveValue(VIN);
  });

  it("asks which VIN when more than one fits, and offers a way back to the entry", () => {
    const onStart = vi.fn();
    render(<Harness onStart={onStart} />);
    fireEvent.change(field(), { target: { value: `${VIN}5N1DL1FS7TC000017` } });
    fireEvent.submit(field().closest("form")!);
    expect(onStart).not.toHaveBeenCalled();
    expect(screen.getByText(/More than one VIN fits/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Edit the entry" }));
    expect(screen.queryByText(/More than one VIN fits/)).toBeNull();
  });

  it("holds a complete VIN that cannot be verified until it is pressed, and never starts it on the 17th keystroke", () => {
    const onStart = vi.fn();
    render(<Harness onStart={onStart} />);
    // One stray leading character, typed one key at a time: at 17 characters the field holds X1HGCM82633A00435,
    // which no check digit can verify, so nothing is looked up.
    fireEvent.change(field(), { target: { value: `X${VIN}`.slice(0, 17) } });
    expect(onStart).not.toHaveBeenCalled();
    expect(screen.getByText("This VIN cannot be verified. Is it the one on the vehicle?")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Use X1HGCM82633A00435. Not verified: no check digit/ })).toBeInTheDocument();
    // The 18th keystroke makes the real VIN the one window that passes; Build sticker uses it and says so.
    fireEvent.change(field(), { target: { value: `X${VIN}` } });
    fireEvent.submit(field().closest("form")!);
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onStart).toHaveBeenCalledWith(VIN);
  });

  it("starts an unverifiable VIN only on a deliberate press", () => {
    const onStart = vi.fn();
    render(<Harness onStart={onStart} />);
    fireEvent.change(field(), { target: { value: "JN1BJ1CW0LW000029" } });
    expect(onStart).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /^Use JN1BJ1CW0LW000029/ }));
    expect(onStart).toHaveBeenCalledWith("JN1BJ1CW0LW000029");
    onStart.mockClear();
    fireEvent.submit(field().closest("form")!);
    expect(onStart).toHaveBeenCalledWith("JN1BJ1CW0LW000029");
  });

  it("passes a stock number through unchanged on Enter", () => {
    const onStart = vi.fn();
    render(<Harness onStart={onStart} isStock={(t) => /^[A-Z0-9-]{3,10}$/.test(t)} />);
    fireEvent.change(field(), { target: { value: "n90101" } });
    expect(onStart).not.toHaveBeenCalled();
    fireEvent.submit(field().closest("form")!);
    expect(onStart).toHaveBeenCalledWith("N90101");
  });

  it("takes nothing while it is disabled, and says why", () => {
    const onStart = vi.fn();
    render(<VinEntryForm value="" onValueChange={vi.fn()} onStart={onStart} onScan={vi.fn()} disabled hint="Choose the store above before the first scan." isStock={() => false} />);
    expect(field()).toBeDisabled();
    expect(screen.getByRole("button", { name: /Build sticker/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Scan/ })).toBeDisabled();
    expect(screen.getByText("Choose the store above before the first scan.")).toBeInTheDocument();
    fireEvent.change(field(), { target: { value: VIN } });
    fireEvent.submit(field().closest("form")!);
    expect(onStart).not.toHaveBeenCalled();
  });

  it("keeps its buttons at 44px on touch screens", () => {
    render(<Harness onStart={vi.fn()} />);
    for (const name of [/Build sticker/, /Scan/]) expect(screen.getByRole("button", { name }).className).toContain("[@media(pointer:coarse)]:min-h-[44px]");
  });
});
