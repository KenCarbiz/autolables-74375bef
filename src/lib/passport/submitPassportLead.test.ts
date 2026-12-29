import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke } } }));
import { submitPassportLead } from "./submitPassportLead";

const lead = { slug: "s", intent: "contact", name: "Pat", source: "website", sub_source: "contact", vehicle_interest: "Car", notes: "n" };

describe("submitPassportLead", () => {
  beforeEach(() => invoke.mockReset());
  it("asks the server to save the lead", async () => {
    invoke.mockResolvedValue({ data: { ok: true }, error: null });
    await submitPassportLead(lead);
    expect(invoke).toHaveBeenCalledWith("lead-alert", { body: { create_lead: true, ...lead } });
  });
  it.each([[{ data: null, error: new Error("503") }], [{ data: { ok: false }, error: null }], [{ data: null, error: null }]])("throws unless the server says it was saved", async (answer) => {
    invoke.mockResolvedValue(answer);
    await expect(submitPassportLead(lead)).rejects.toThrow();
  });
});

describe("the shopper forms", () => {
  it.each(["components/passport/PassportActionDrawer.tsx", "components/passport/TestDriveExperience.tsx", "components/passport/TodaysPriceExperience.tsx", "pages/PublicListing.tsx"])("%s saves through the server, never by a direct insert", (file) => {
    const src = readFileSync(`src/${file}`, "utf8");
    expect(src).toMatch(/await submitPassportLead\(\{/);
    expect(src).not.toMatch(/from\("leads"\)/);
  });
});
