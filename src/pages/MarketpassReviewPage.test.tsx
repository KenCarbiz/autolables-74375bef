import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QUEUE, U1, fake, sha } from "./platformConsole/views/marketpass/admin/testSupport";

const auth = vi.hoisted(() => ({ user: { id: "reviewer" } as { id: string } | null, loading: false }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => auth }));
import MarketpassReviewPage from "./MarketpassReviewPage";

vi.setConfig({ testTimeout: 15000 });
const mount = (data: unknown = QUEUE) => {
  const f = fake({ "review/queue": data });
  const view = render(<MemoryRouter><MarketpassReviewPage transport={f.t} /></MemoryRouter>);
  return { f, view };
};
const confirm = async (label: RegExp) => fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: label }));

describe("independent review page", () => {
  it("says not connected without the route", () => {
    render(<MemoryRouter><MarketpassReviewPage /></MemoryRouter>);
    expect(screen.getByText(/The review routes are not enabled/)).toBeTruthy();
  });
  it("tells an account that is not a reviewer why it is refused", async () => {
    const f = fake({});
    f.readFail = 403;
    render(<MemoryRouter><MarketpassReviewPage transport={f.t} /></MemoryRouter>);
    expect(await screen.findByText(/Only a provisioned independent reviewer/)).toBeTruthy();
  });
  it("says nothing is waiting when the queue is empty", async () => {
    mount({ digests: [], photographs: [] });
    expect(await screen.findAllByText("Nothing is waiting.")).toHaveLength(2);
  });
  it("sends what the reviewer saw after confirmation and reports a disagreement as a block", async () => {
    const { f } = mount();
    f.result = "disagrees";
    const card = within(await screen.findByRole("article", { name: /Digest 999999999999/ }));
    const send = card.getByRole("button", { name: "Record verification" });
    expect(send).toBeDisabled();
    fireEvent.click(card.getByRole("radio", { name: "No" }));
    fireEvent.change(card.getByLabelText("Evidence reference"), { target: { value: "seen" } });
    fireEvent.change(card.getByLabelText("Width you see"), { target: { value: "1920" } });
    expect(send).toBeDisabled();
    fireEvent.change(card.getByLabelText("Height you see"), { target: { value: "1080" } });
    fireEvent.click(send);
    expect(f.posts).toEqual([]);
    await confirm(/Record verification/);
    expect((await screen.findByRole("alert")).textContent).toContain("this digest is now blocked");
    expect(f.posts[0]).toEqual({ path: "review/digest-verification", body: { sha256: sha("9"), calibration: false, width: 1920, height: 1080, evidenceRef: "seen" } });
  });
  it("approves a photograph only with a whole VIN, and rejects without one", async () => {
    const { f } = mount();
    f.result = true;
    const card = within(await screen.findByRole("article", { name: /Photograph eeeeeeeeeeee/ }));
    fireEvent.change(card.getByLabelText("Evidence reference"), { target: { value: "seen" } });
    expect(card.getByRole("button", { name: "Approve photograph" })).toBeDisabled();
    fireEvent.click(card.getByRole("button", { name: "Reject photograph" }));
    await confirm(/Reject photograph/);
    await waitFor(() => expect(f.posts[0]).toEqual({ path: "review/photograph-decision", body: { photographId: U1, decision: "rejected", vinSeen: null, evidenceRef: "seen" } }));
  });
  it("names the refusal when the reviewer recorded the thing being verified", async () => {
    const { f } = mount();
    f.fail = { status: 403, error: "forbidden", message: "the person who recorded this cannot verify it" };
    const card = within(await screen.findByRole("article", { name: /Digest 999999999999/ }));
    fireEvent.click(card.getByRole("radio", { name: "No" }));
    fireEvent.change(card.getByLabelText("Evidence reference"), { target: { value: "seen" } });
    fireEvent.click(card.getByRole("button", { name: "Record verification" }));
    await confirm(/Record verification/);
    expect((await screen.findByRole("alert")).textContent).toContain("the person who recorded this cannot verify it");
  });
});
