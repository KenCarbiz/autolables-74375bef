import { describe, expect, it } from "vitest";
import {
  REDACTED,
  redactPrivatePathsInText,
  redactPrivateUrl,
  redactReferrer,
} from "../../../supabase/functions/record-engagement/privateUrlRedaction";

const UUID = "3f2b8c1e-5d4a-4e6f-9a1b-7c8d9e0f1a2b";

describe("redactPrivateUrl", () => {
  it.each(["sign", "review", "deal", "install", "inspect", "title", "ready", "approve", "q"])(
    "replaces the token after /%s/",
    (route) => {
      const out = redactPrivateUrl(`https://www.autolabels.io/${route}/${UUID}`);
      expect(out).toBe(`https://www.autolabels.io/${route}/${REDACTED}`);
      expect(out).not.toContain(UUID);
    },
  );

  it("drops path segments after the token and any hash", () => {
    expect(redactPrivateUrl(`https://www.autolabels.io/sign/${UUID}/extra#frag`)).toBe(
      `https://www.autolabels.io/sign/${REDACTED}`,
    );
  });

  it("keeps the public passport slug and allow-listed campaign parameters only", () => {
    expect(
      redactPrivateUrl("https://www.autolabels.io/v/abc-123?utm_source=qr&preview=1&token=abcdefghijklmnopqrstuv&src=qr"),
    ).toBe("https://www.autolabels.io/v/abc-123?utm_source=qr&src=qr");
  });

  it("drops an allow-listed parameter whose value looks like a token", () => {
    expect(redactPrivateUrl(`https://x.autolabels.io/v/a?src=${UUID}`)).toBe("https://x.autolabels.io/v/a");
  });

  it("drops credentials, non-http schemes and unparseable input", () => {
    expect(redactPrivateUrl("https://user:pw@www.autolabels.io/v/a")).toBe("https://www.autolabels.io/v/a");
    expect(redactPrivateUrl("javascript:alert(1)")).toBeNull();
    expect(redactPrivateUrl("")).toBeNull();
    expect(redactPrivateUrl(null)).toBeNull();
    expect(redactPrivateUrl(undefined)).toBeNull();
  });

  it("handles a relative path", () => {
    expect(redactPrivateUrl(`/deal/${UUID}?x=1`)).toBe(`/deal/${REDACTED}`);
  });

  it("does not treat a similarly named non-token segment as private", () => {
    expect(redactPrivateUrl("https://www.autolabels.io/v/sign")).toBe("https://www.autolabels.io/v/sign");
  });
});

describe("redactReferrer", () => {
  it("redacts same-site referrers that carry a token", () => {
    expect(redactReferrer(`https://www.autolabels.io/q/abcdef0123456789`)).toBe(
      `https://www.autolabels.io/q/${REDACTED}`,
    );
  });

  it("reduces other sites to their origin so search terms are not kept", () => {
    expect(redactReferrer("https://www.google.com/search?q=private+thing")).toBe("https://www.google.com");
  });

  it("treats a supplied host as the site's own", () => {
    expect(redactReferrer(`https://dealer.example.com/sign/${UUID}`, "dealer.example.com")).toBe(
      `https://dealer.example.com/sign/${REDACTED}`,
    );
  });

  it("returns null for empty or invalid referrers", () => {
    expect(redactReferrer("")).toBeNull();
    expect(redactReferrer("not a url")).toBeNull();
  });
});

describe("redactPrivatePathsInText", () => {
  it("redacts tokens embedded in free text", () => {
    const out = redactPrivatePathsInText(`opened https://a.autolabels.io/review/${UUID} then /ready/${UUID}?dept=x`);
    expect(out).not.toContain(UUID);
    expect(out).toContain(`/review/${REDACTED}`);
    expect(out).toContain(`/ready/${REDACTED}`);
  });

  it("returns null for non-strings", () => {
    expect(redactPrivatePathsInText(undefined)).toBeNull();
  });
});
