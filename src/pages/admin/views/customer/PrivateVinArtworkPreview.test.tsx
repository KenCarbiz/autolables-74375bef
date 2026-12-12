import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { PrivateVinArtworkPreview, readPrivatePreview, type PrivatePreviewTransport } from "./PrivateVinArtworkPreview";

const VERSION = "40000000-0000-4000-8000-000000000001";
const OTHER = "40000000-0000-4000-8000-000000000002";
const PNG = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
const ok = (over: Partial<{ type: string; length: string; cache: string; body: Uint8Array | null; status: number }> = {}) =>
  new Response(over.body === null ? null : Uint8Array.from(over.body ?? PNG).buffer, { status: over.status ?? 200, headers: {
    "content-type": over.type ?? "image/png", "content-length": over.length ?? String((over.body ?? PNG).length), "cache-control": over.cache ?? "private, no-store" } });

let created: string[] = [], revoked: string[] = [];
beforeEach(() => {
  created = []; revoked = [];
  let n = 0;
  vi.stubGlobal("URL", Object.assign(URL, {
    createObjectURL: vi.fn(() => { const u = `blob:test/${++n}`; created.push(u); return u; }),
    revokeObjectURL: vi.fn((u: string) => { revoked.push(u); }),
  }));
});
afterEach(() => { vi.unstubAllGlobals(); });

const sizedLoad = (img: HTMLElement, w: number, h: number) => {
  Object.defineProperty(img, "naturalWidth", { configurable: true, value: w });
  Object.defineProperty(img, "naturalHeight", { configurable: true, value: h });
  fireEvent.load(img);
};

describe("readPrivatePreview integrity", () => {
  const read = (r: Response) => readPrivatePreview(async () => r, VERSION, new AbortController().signal);
  it("returns exactly the bytes for a valid no-store image", async () => {
    const blob = await read(ok());
    expect(blob.size).toBe(PNG.length);
    const got = await new Promise<Uint8Array>((res) => { const fr = new FileReader(); fr.onload = () => res(new Uint8Array(fr.result as ArrayBuffer)); fr.readAsArrayBuffer(blob); });
    expect(Array.from(got)).toEqual(Array.from(PNG));
    expect(blob.type).toBe("image/png");
  });
  it.each([
    ["wrong content type", ok({ type: "text/html" })],
    ["svg is not allowed", ok({ type: "image/svg+xml" })],
    ["missing no-store", ok({ cache: "public, max-age=60" })],
    ["declared length longer than body", ok({ length: String(PNG.length + 5) })],
    ["declared length shorter than body", ok({ length: String(PNG.length - 2) })],
    ["zero length", ok({ length: "0", body: new Uint8Array() })],
    ["over the size ceiling", ok({ length: String(16 * 1024 * 1024 + 1) })],
    ["404 denial", ok({ status: 404 })],
  ])("rejects %s", async (_n, r) => { await expect(read(r)).rejects.toThrow("preview unavailable"); });
  it("rejects a malformed version id without calling the transport", async () => {
    const t = vi.fn();
    await expect(readPrivatePreview(t as unknown as PrivatePreviewTransport, "../../etc", new AbortController().signal)).rejects.toThrow();
    expect(t).not.toHaveBeenCalled();
  });
  it("asks for the exact version path with same-origin, no-store and no redirects", async () => {
    const t = vi.fn(async () => ok());
    await readPrivatePreview(t, VERSION, new AbortController().signal);
    const [path, init] = t.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe(`/api/marketpass/admin/artwork-preview/${VERSION}`);
    expect(init).toMatchObject({ method: "GET", credentials: "same-origin", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer" });
  });
  it("stops reading when the request is aborted mid-stream", async () => {
    const c = new AbortController();
    let pull = 0;
    const body = new ReadableStream<Uint8Array>({ pull(ctrl) { pull++; if (pull === 1) { ctrl.enqueue(PNG.slice(0, 4)); c.abort(); } else ctrl.enqueue(PNG.slice(4)); } });
    const r = new Response(body, { headers: { "content-type": "image/png", "content-length": String(PNG.length), "cache-control": "no-store" } });
    await expect(readPrivatePreview(async () => r, VERSION, c.signal)).rejects.toThrow("preview unavailable");
  });
});

describe("PrivateVinArtworkPreview", () => {
  it("loads on request, shows the image uncropped, and revokes the object URL on hide", async () => {
    render(<PrivateVinArtworkPreview versionId={VERSION} profile="landscape-3x2" transport={async () => ok()} binding="b1" />);
    expect(screen.queryByRole("img")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Load private preview" }));
    const img = await screen.findByRole("img");
    expect(img.className).toContain("object-contain");
    expect(img.className).not.toMatch(/object-cover/);
    sizedLoad(img, 1500, 1000);
    expect(screen.getByRole("img")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Hide preview" }));
    expect(screen.queryByRole("img")).toBeNull();
    expect(created).toHaveLength(1);
    expect(revoked).toEqual(created);
  });
  it.each([["16:9 bytes on a 4:3 profile", "compact-4x3", 1600, 900], ["square bytes on a 3:2 profile", "landscape-3x2", 900, 900], ["4:3 bytes on ultrawide", "ultrawide-3440x1440", 1600, 1200]])(
    "rejects %s and revokes the URL", async (_n, profile, w, h) => {
      render(<PrivateVinArtworkPreview versionId={VERSION} profile={profile} transport={async () => ok()} binding="b" />);
      fireEvent.click(screen.getByRole("button", { name: "Load private preview" }));
      sizedLoad(await screen.findByRole("img"), w, h);
      expect(screen.queryByRole("img")).toBeNull();
      expect(screen.getByText("Private image preview unavailable.")).toBeTruthy();
      expect(revoked).toEqual(created);
    });
  it("accepts native ultrawide 3440x1440", async () => {
    render(<PrivateVinArtworkPreview versionId={VERSION} profile="ultrawide-3440x1440" transport={async () => ok()} binding="b" />);
    fireEvent.click(screen.getByRole("button", { name: "Load private preview" }));
    sizedLoad(await screen.findByRole("img"), 3440, 1440);
    expect(screen.getByRole("img")).toBeTruthy();
  });
  it("treats a decode error as unavailable", async () => {
    render(<PrivateVinArtworkPreview versionId={VERSION} profile="wide-16x9" transport={async () => ok()} binding="b" />);
    fireEvent.click(screen.getByRole("button", { name: "Load private preview" }));
    fireEvent.error(await screen.findByRole("img"));
    expect(screen.getByText("Private image preview unavailable.")).toBeTruthy();
    expect(revoked).toEqual(created);
  });
  it("aborts an in-flight request on unmount and never creates an object URL", async () => {
    let seen: AbortSignal | undefined; let release!: (r: Response) => void;
    const transport: PrivatePreviewTransport = (_p, init) => { seen = init.signal ?? undefined; return new Promise((r) => { release = r; }); };
    const { unmount } = render(<PrivateVinArtworkPreview versionId={VERSION} profile="wide-16x9" transport={transport} binding="b" />);
    fireEvent.click(screen.getByRole("button", { name: "Load private preview" }));
    expect(screen.getByText("Checking current artwork…")).toBeTruthy();
    unmount();
    expect(seen?.aborted).toBe(true);
    await act(async () => { release(ok()); await Promise.resolve(); });
    expect(created).toHaveLength(0);
  });
  it("hiding during load aborts it and a late answer is discarded", async () => {
    let seen: AbortSignal | undefined; let release!: (r: Response) => void;
    const transport: PrivatePreviewTransport = (_p, init) => { seen = init.signal ?? undefined; return new Promise((r) => { release = r; }); };
    render(<PrivateVinArtworkPreview versionId={VERSION} profile="wide-16x9" transport={transport} binding="b" />);
    fireEvent.click(screen.getByRole("button", { name: "Load private preview" }));
    fireEvent.click(screen.getByRole("button", { name: "Hide preview" }));
    expect(seen?.aborted).toBe(true);
    await act(async () => { release(ok()); await Promise.resolve(); });
    expect(screen.queryByRole("img")).toBeNull();
    expect(created).toHaveLength(0);
  });
  it("a new version or binding (stale revision) drops the old image and revokes its URL", async () => {
    const { rerender } = render(<PrivateVinArtworkPreview versionId={VERSION} profile="wide-16x9" transport={async () => ok()} binding="rev-1" />);
    fireEvent.click(screen.getByRole("button", { name: "Load private preview" }));
    sizedLoad(await screen.findByRole("img"), 1600, 900);
    rerender(<PrivateVinArtworkPreview versionId={VERSION} profile="wide-16x9" transport={async () => ok()} binding="rev-2" />);
    expect(screen.queryByRole("img")).toBeNull();
    expect(revoked).toEqual(created);
    rerender(<PrivateVinArtworkPreview versionId={OTHER} profile="wide-16x9" transport={async () => ok()} binding="rev-2" />);
    expect(screen.getByRole("button", { name: "Load private preview" })).toBeTruthy();
  });
  it("a denied (revoked) read shows unavailable without an image", async () => {
    render(<PrivateVinArtworkPreview versionId={VERSION} profile="wide-16x9" transport={async () => ok({ status: 404 })} binding="b" />);
    fireEvent.click(screen.getByRole("button", { name: "Load private preview" }));
    await waitFor(() => expect(screen.getByText("Private image preview unavailable.")).toBeTruthy());
    expect(screen.queryByRole("img")).toBeNull();
    expect(created).toHaveLength(0);
  });
  it("refuses an unknown profile or empty binding before any request", () => {
    const t = vi.fn();
    render(<PrivateVinArtworkPreview versionId={VERSION} profile="stretched-21x9" transport={t} binding="b" />);
    expect(screen.getByText("Private image preview unavailable.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(t).not.toHaveBeenCalled();
  });
});
