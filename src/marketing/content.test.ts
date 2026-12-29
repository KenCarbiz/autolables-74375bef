import { describe, expect, it } from "vitest";
import {
  DEMO_CALENDAR_URL,
  MARKETING_PATHS,
  MODAL_COPY,
  paper,
  qx60Adjusted,
  qx60Demo,
  qx60EquipmentTotal,
  renderMarketingPage,
  type MarketingPage,
} from "./content";

const pages = Object.keys(MARKETING_PATHS) as MarketingPage[];

describe("AutoLabels.io marketing content", () => {
  it("keeps the shared QX60 sample arithmetic", () => {
    expect(qx60Demo.vin).toBe("5N1AL1F86VC331178");
    expect(qx60EquipmentTotal).toBe(2344);
    expect(qx60Adjusted).toBe(64679);
    expect(qx60Demo.optional.price).toBe(494);
  });

  it("maps every page to a unique public path clear of the gated /recon board", () => {
    const paths = Object.values(MARKETING_PATHS);
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths).not.toContain("/recon");
  });

  it("renders every page with only internal routes or approved assets as links", () => {
    for (const page of pages) {
      const html = renderMarketingPage(page, "");
      expect(html).toContain("<h1>");
      const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
      for (const href of hrefs) expect(href.startsWith("/") || href === DEMO_CALENDAR_URL).toBe(true);
      expect(html).not.toMatch(/href="#/);
    }
  });

  it("opens Customer Choices with no optional item selected", () => {
    const html = renderMarketingPage("choices", "");
    expect(html).toContain('<b id="added-total">$0</b>');
    expect(html).not.toContain('aria-pressed="true" data-item');
    expect(html.match(/data-election="(accept|decline)"[^>]*aria-pressed="false"/g)).toHaveLength(2);
  });

  it("carries only known plan and interest intents into the inquiry form", () => {
    expect(renderMarketingPage("access", "?plan=unlimited")).toContain('name="plan" type="hidden" value="unlimited"');
    expect(renderMarketingPage("access", "?interest=recon")).toContain('value="recon" selected');
    const hostile = renderMarketingPage("access", '?plan="><script>x</script>&interest=<img>');
    expect(hostile).toContain('name="plan" type="hidden" value=""');
    expect(hostile).not.toContain("<script>x");
  });

  it("publishes only the owner-approved $899 Compliance Pro price", () => {
    const all = pages.map((p) => renderMarketingPage(p, "")).join("") + Object.values(MODAL_COPY).flat().join("");
    expect(all.match(/\$899\b/g)).toHaveLength(1);
    expect(renderMarketingPage("pricing", "")).toMatch(/Compliance Pro<\/h2>.*?\$899 \/ month/s);
    expect(all).not.toMatch(/\$(999|399|599|299)\b/);
    expect(all).toContain("Confirm current pricing");
    expect(all).not.toMatch(/FTC[- ]approved|guaranteed compliance|CARS Act/i);
  });

  it("labels Acquisition Intelligence as planned and shows no invented values", () => {
    const html = renderMarketingPage("acquisition", "");
    expect(html).toContain("ACQUISITION INTELLIGENCE · PLANNED");
    expect(html).toContain("not yet available to dealers");
    expect(html).not.toMatch(/\$\d/);
    expect(html).toContain('href="/dealer-inquiry?interest=acquisition"');
    expect(renderMarketingPage("access", "?interest=acquisition")).toContain('value="acquisition" selected');
    expect(renderMarketingPage("home", "")).toContain('href="/acquisition-intelligence"');
  });

  it("keeps the official Buyers Guide separate from dealer documents", () => {
    expect(paper("buyers")).toContain("Official FTC form");
    expect(paper("buyers")).not.toContain("wordmark");
    expect(paper("used")).toContain("Not a substitute for the FTC Buyers Guide.");
  });

  it("opens every Request a Demo trigger in place, with the inquiry page as the no-script route", () => {
    for (const page of pages) {
      const html = renderMarketingPage(page, "");
      const triggers = html.match(/<a [^>]*data-demo[^>]*>Request a Demo<\/a>/g) ?? [];
      expect(triggers.length).toBeGreaterThan(0);
      for (const t of triggers) expect(t).toContain('href="/dealer-inquiry"');
      expect(html).not.toContain(">Request a Demo</a>".replace(">", ' href="/dealer-inquiry" data-link>'));
    }
  });

  it("renders one named scheduler dialog on the RooftopOS Cal.com link, with its disclosure and recovery routes", () => {
    expect(DEMO_CALENDAR_URL).toBe("https://cal.com/ken-criscione");
    for (const page of pages.filter((p) => p !== "access")) {
      const html = renderMarketingPage(page, "");
      expect(html.match(/<dialog class="alm-demo"/g)).toHaveLength(1);
      const dialog = html.slice(html.indexOf('<dialog class="alm-demo"'));
      expect(dialog).toContain('data-state="loading"');
      expect(dialog).toContain('aria-labelledby="alm-demo-title"');
      expect(dialog).toContain(">Schedule an auto(LABELS) demo</h2>");
      expect(dialog).toContain('aria-label="Close scheduler"');
      expect(dialog).toContain("data-cal-embed");
      expect(dialog).toContain("Scheduling by Cal.com, which receives your IP address");
      expect(dialog).toContain('href="/privacy#booking-privacy" target="_blank" rel="noopener"');
      expect(dialog).toContain(`href="${DEMO_CALENDAR_URL}" target="_blank" rel="noopener noreferrer"`);
      expect(dialog).toContain('href="/dealer-inquiry" data-link>Send a demo request</a>');
      expect(dialog).not.toContain("data-inquiry");
    }
  });

  it("keeps the inquiry page form and leaves the dialog off that page", () => {
    const html = renderMarketingPage("access", "");
    expect(html).toContain('<form id="inquiry" data-inquiry novalidate>');
    expect(html).not.toContain('class="alm-demo"');
    expect(html.match(/data-inquiry/g)).toHaveLength(1);
  });
});
