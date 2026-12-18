import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { BlockedPreview } from "./DocumentsPrintCenter";
import type { DocRow } from "@/hooks/useCommandCenter";

const doc: DocRow = {
  id: "d1", label: "Connecticut Used Vehicle Buyers Guide Spanish Language Edition", kind: "doc", version: "v3", isCurrent: true,
  internalStatus: { label: "Pending Approval", tone: "amber" },
  passportVisibility: { label: "Internal only", tone: "slate" },
  printStatus: { label: "Blocked", tone: "red" },
  href: "https://example.test/doc.pdf",
};

const mount = (canApprove: boolean, d: DocRow = doc) => render(
  <MemoryRouter><BlockedPreview doc={d} canApprove={canApprove} resolveHref="/get-ready-command/v1" vehicleHref="/vehicle-file/v1" /></MemoryRouter>,
);

describe("BlockedPreview", () => {
  it("shows the full name, version, visibility and approval state without a document frame", () => {
    const { container } = mount(true);
    expect(screen.getByText(doc.label)).toBeTruthy();
    expect(screen.getByText("v3 · Internal only")).toBeTruthy();
    expect(screen.getByText("Not approved")).toBeTruthy();
    expect(container.querySelector("iframe")).toBeNull();
  });
  it("routes an approver to approval and everyone else to the vehicle file", () => {
    mount(true);
    expect(screen.getByRole("link", { name: /Review and approve/ }).getAttribute("href")).toBe("/get-ready-command/v1");
  });
  it("gives readers without approval rights a handoff, not an approve action", () => {
    mount(false);
    expect(screen.queryByRole("link", { name: /approve/i })).toBeNull();
    expect(screen.getByRole("link", { name: /Open the vehicle file/ }).getAttribute("href")).toBe("/vehicle-file/v1");
  });
  it("distinguishes a missing file from an unapproved one", () => {
    mount(true, { ...doc, href: undefined });
    expect(screen.getByText(/No printable file has been generated/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Resolve in Get Ready/ })).toBeTruthy();
  });
});
