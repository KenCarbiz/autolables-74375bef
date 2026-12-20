import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import PassportServiceInspectionVideo from "./PassportServiceInspectionVideo";

const rpc = vi.fn();
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

const VIEW = {
  watchUrl: "https://autofilm.video/w/abc", recordedAt: "2026-12-05T15:00:00Z", showCaptions: false,
  chapters: [
    { id: "c1", title: "Tires measured", startSeconds: 5, kind: "inspection_finding", completedAt: null },
    { id: "c3", title: "Front brake pads replaced", startSeconds: 125, kind: "completed_repair", completedAt: "2026-12-05T18:00:00Z" },
  ],
};

beforeEach(() => rpc.mockReset());

describe("Service inspection video in the Ownership Timeline", () => {
  it("shows the approved chapters with their original timestamps and the AutoFilm watch link", async () => {
    rpc.mockResolvedValue({ data: VIEW, error: null });
    render(<PassportServiceInspectionVideo slug="a-one" dealerName="Harte INFINITI" />);
    expect(await screen.findByText("Service inspection video")).toBeTruthy();
    expect(rpc).toHaveBeenCalledWith("autofilm_mpi_public", { p_slug: "a-one" });
    expect(screen.getByText("0:05")).toBeTruthy();
    expect(screen.getByText("2:05")).toBeTruthy();
    expect(screen.getByText("Completed repair")).toBeTruthy();
    const link = screen.getByRole("link", { name: /Watch the inspection/ });
    expect(link.getAttribute("href")).toBe("https://autofilm.video/w/abc");
    expect(link.textContent).not.toMatch(/captions/);
  });

  it("renders nothing when the server has no public video or the read fails", async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    const { container, rerender } = render(<PassportServiceInspectionVideo slug="a-one" dealerName="Store" />);
    await Promise.resolve();
    expect(container.textContent).toBe("");
    rpc.mockResolvedValue({ data: VIEW, error: { message: "boom" } });
    rerender(<PassportServiceInspectionVideo slug="b-two" dealerName="Store" />);
    await Promise.resolve();
    expect(container.textContent).toBe("");
  });

  it("never renders a non-https link", async () => {
    rpc.mockResolvedValue({ data: { ...VIEW, watchUrl: "javascript:alert(1)" }, error: null });
    const { container } = render(<PassportServiceInspectionVideo slug="a-one" dealerName="Store" />);
    await new Promise((r) => setTimeout(r, 0));
    expect(container.textContent).toBe("");
  });
});
