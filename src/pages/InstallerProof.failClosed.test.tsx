import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const TOKEN = "11111111-2222-4333-8444-555555555555";
const PRODUCT = { id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee", name: "Paint Protection Film" };

let catalogResult: { data: unknown; error: { message: string } | null };
let recordResult: { data: unknown; error: { message: string } | null };
let uploadResult: { error: { message: string } | null };
let recordCalls: Array<Record<string, unknown>>;

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (fn: string, args: Record<string, unknown> = {}) => {
      if (fn === "install_token_catalog") return Promise.resolve(catalogResult);
      if (fn === "record_install_proof") { recordCalls.push(args); return Promise.resolve(recordResult); }
      return Promise.resolve({ data: null, error: null });
    },
    storage: { from: () => ({ upload: () => Promise.resolve(uploadResult) }) },
  },
}));
vi.mock("@/lib/esign", () => ({ fetchClientIp: () => Promise.resolve("203.0.113.7") }));
vi.mock("@/components/addendum/SignaturePad", () => ({
  default: ({ onChange }: { onChange: (d: string, t: "draw" | "type") => void }) => (
    <button type="button" onClick={() => onChange("Jane Installer", "type")}>sign-stub</button>
  ),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import InstallerProof from "./InstallerProof";

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={[`/install/${TOKEN}`]}>
      <Routes><Route path="/install/:token" element={<InstallerProof />} /></Routes>
    </MemoryRouter>,
  );

const fillAndSubmit = async () => {
  await screen.findByLabelText("Product installed");
  fireEvent.change(screen.getByPlaceholderText("Full name"), { target: { value: "Jane Installer" } });
  fireEvent.change(screen.getByLabelText("Product installed"), { target: { value: PRODUCT.id } });
  const file = new File(["x"], "ppf.jpg", { type: "image/jpeg" });
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [file] } });
  fireEvent.click(screen.getByText("sign-stub"));
  fireEvent.click(screen.getByText("Record installation"));
};

describe("InstallerProof fails closed", () => {
  beforeEach(() => {
    catalogResult = { data: [PRODUCT], error: null };
    recordResult = { data: "proof-1", error: null };
    uploadResult = { error: null };
    recordCalls = [];
    globalThis.URL.createObjectURL = vi.fn(() => "blob:preview");
  });

  it("sends the catalog product id, signature and token-scoped photo path in one call", async () => {
    renderPage();
    await fillAndSubmit();
    await screen.findByText("Installation recorded");
    expect(recordCalls).toHaveLength(1);
    const args = recordCalls[0];
    expect(args._product_id).toBe(PRODUCT.id);
    expect(args._product_name).toBe(PRODUCT.name);
    expect(args._installer_signature_data).toBe("Jane Installer");
    expect(String(args._photo_path).startsWith(`${TOKEN}/`)).toBe(true);
  });

  it("never retries a legacy overload when the RPC reports a missing function", async () => {
    recordResult = { data: null, error: { message: "function public.record_install_proof(...) does not exist" } };
    renderPage();
    await fillAndSubmit();
    await waitFor(() => expect(recordCalls).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(recordCalls).toHaveLength(1);
    expect(screen.queryByText("Installation recorded")).toBeNull();
  });

  it("records nothing when the photo upload fails", async () => {
    uploadResult = { error: { message: "denied" } };
    renderPage();
    await fillAndSubmit();
    await new Promise((r) => setTimeout(r, 20));
    expect(recordCalls).toHaveLength(0);
    expect(screen.queryByText("Installation recorded")).toBeNull();
  });

  it("shows no form when the catalog cannot be loaded", async () => {
    catalogResult = { data: null, error: { message: "invalid install token" } };
    renderPage();
    await screen.findByText("This install link can't be used");
    expect(screen.queryByText("Record installation")).toBeNull();
  });

  it("migration revokes the 8-arg overload and requires catalog, photo object and signature", () => {
    const sql = readFileSync(
      resolve(__dirname, "../../supabase/migrations/20261206200000_install_proof_fail_closed.sql"),
      "utf8",
    );
    expect(sql).toMatch(/REVOKE EXECUTE ON FUNCTION public\.record_install_proof\(\s*uuid, uuid, text, text, text, timestamptz, text, text\s*\) FROM PUBLIC, anon, authenticated/);
    expect(sql).toMatch(/catalog product required/);
    expect(sql).toMatch(/FROM storage\.objects/);
    expect(sql).toMatch(/installer signature required/);
    expect(sql).toMatch(/not in the future/);
  });
});
