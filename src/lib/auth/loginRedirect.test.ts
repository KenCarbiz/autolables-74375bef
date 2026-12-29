import { describe, expect, it } from "vitest";
import { loginPathFor, safeNext } from "./loginRedirect";

describe("safeNext", () => {
  it("keeps same-origin paths with their query", () => {
    expect(safeNext("/get-ready-command/abc?tab=notes")).toBe("/get-ready-command/abc?tab=notes");
  });

  it("falls back for missing, foreign and protocol-relative targets", () => {
    for (const raw of [null, "", "https://evil.example", "//evil.example", "/\\evil.example", "deals/1"]) {
      expect(safeNext(raw)).toBe("/dashboard");
    }
  });

  it("uses the caller's fallback", () => {
    expect(safeNext(null, "/admin")).toBe("/admin");
  });
});

describe("loginPathFor", () => {
  it("sends every gated deep link back to where it started", () => {
    const path = loginPathFor("/deals/42", "?step=sign", false);
    const params = new URLSearchParams(path.split("?")[1]);
    expect(path.startsWith("/login?")).toBe(true);
    expect(params.get("next")).toBe("/deals/42?step=sign");
    expect(params.has("expired")).toBe(false);
  });

  it("keeps the session-expired flag alongside next", () => {
    const params = new URLSearchParams(loginPathFor("/check-in", "", true).split("?")[1]);
    expect(params.get("expired")).toBe("1");
    expect(params.get("next")).toBe("/check-in");
  });

  it("leaves the bare dashboard to the role-based default", () => {
    expect(loginPathFor("/dashboard", "", false)).toBe("/login");
    expect(loginPathFor("/dashboard", "", true)).toBe("/login?expired=1");
    expect(new URLSearchParams(loginPathFor("/dashboard", "?tab=print", false).split("?")[1]).get("next"))
      .toBe("/dashboard?tab=print");
  });

  it("round-trips through safeNext unchanged", () => {
    const params = new URLSearchParams(loginPathFor("/vehicle-file/7", "?a=1&b=2", false).split("?")[1]);
    expect(safeNext(params.get("next"))).toBe("/vehicle-file/7?a=1&b=2");
  });
});
