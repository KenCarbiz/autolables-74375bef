import { describe, expect, it } from "vitest";
import { CAL_EMBED_SRC, createCalNamespace, parseCalUrl } from "./calEmbed";

describe("Cal.com inline embed loader", () => {
  it("splits a booking URL into origin, calLink and carried query", () => {
    expect(parseCalUrl("https://cal.com/ken-criscione/20min?utm_source=autolabels")).toEqual({
      origin: "https://cal.com",
      calLink: "ken-criscione/20min",
      params: { utm_source: "autolabels" },
    });
    expect(parseCalUrl("https://cal.com/ken-criscione").calLink).toBe("ken-criscione");
  });

  it("loads the provider script once and gives every opening its own namespace", () => {
    const a = createCalNamespace("https://cal.com");
    const b = createCalNamespace("https://cal.com");
    expect(a.name).not.toBe(b.name);
    expect(document.querySelectorAll(`script[src="${CAL_EMBED_SRC}"]`)).toHaveLength(1);
    a.api("inline", { calLink: "ken-criscione" });
    expect(a.api.q.at(-1)).toEqual(["inline", { calLink: "ken-criscione" }]);
    expect(a.api.q[0]).toEqual(["init", a.name, { origin: "https://cal.com" }]);
  });

  it("starts the loader over on the next opening after the script failed", async () => {
    const { whenCalScript } = await import("./calEmbed");
    createCalNamespace("https://cal.com");
    const first = document.querySelector<HTMLScriptElement>(`script[src="${CAL_EMBED_SRC}"]`)!;
    first.dispatchEvent(new Event("error"));
    expect(await whenCalScript()).toBe(false);
    createCalNamespace("https://cal.com");
    const scripts = document.querySelectorAll(`script[src="${CAL_EMBED_SRC}"]`);
    expect(scripts).toHaveLength(1);
    expect(scripts[0]).not.toBe(first);
  });
});
