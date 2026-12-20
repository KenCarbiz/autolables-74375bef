import type { StudioSnapshot } from "./types";
import { LINK_TOKEN_PATTERN, linkState, type StudioLink } from "../../../supabase/functions/autospy-studio/policy.ts";

export interface StudioOutreachDraft { subject: string; body: string; expiresAt: string; sample: boolean }

/** A transient copyable draft. This helper never stores a private token or sends a message. */
export function buildStudioOutreachDraft(input: {
  snapshot: StudioSnapshot; link: StudioLink; url: string; siteBase: string; now: number; onboardingAvailable?: boolean;
}): StudioOutreachDraft | null {
  const { snapshot: s, link, now } = input;
  if (!Number.isFinite(now) || link.snapshotId !== s.id || linkState(link, now) !== "active" || !s.outputs.site) return null;
  if (!Number.isFinite(Date.parse(s.createdAt)) || Date.parse(s.createdAt) > now || !Number.isFinite(Date.parse(link.createdAt)) || Date.parse(link.createdAt) > now) return null;
  if (!s.dealer.name.trim() || s.dealer.name.length > 200 || /[\u0000-\u001f\u007f]/.test(s.dealer.name) || typeof s.sample !== "boolean") return null;
  let url: URL;
  try {
    url = new URL(input.url);
    const base = new URL(input.siteBase);
    if (!["https:", "http:"].includes(url.protocol) || url.origin !== base.origin || url.username || url.password || url.search || url.hash || base.search || base.hash) return null;
    const prefix = `${base.pathname.replace(/\/$/, "")}/`;
    if (!url.pathname.startsWith(prefix) || !LINK_TOKEN_PATTERN.test(url.pathname.slice(prefix.length))) return null;
  } catch { return null; }
  const names = s.competitors.map(c => c.name);
  if (names.length > 10 || names.some(n => !n.trim() || n.length > 200 || /[\u0000-\u001f\u007f]/.test(n))) return null;
  const disclosure = s.sample
    ? "This is an illustrative demo using sample vehicles, prices, and competitor observations. It is not a live report of your dealership's market position."
    : `This demo reflects the saved snapshot dated ${new Date(s.createdAt).toISOString()}. Coverage and evidence limitations are shown inside the demo.`;
  const scope = names.length ? `The selected comparison scope in this demo is: ${names.join(", ")}.` : "This demo has no selected competitors; comparisons remain unavailable.";
  return {
    subject: `Your private AutoSpy demo — ${s.dealer.name}`,
    body: [
      `Hello,`,
      `I prepared a private AutoSpy demo for ${s.dealer.name}. It shows the inventory comparison workflow, vehicle detail views, and the morning report experience.`,
      disclosure,
      scope,
      `Open your private demo: ${url.href}`,
      `This link expires ${new Date(link.expiresAt).toISOString()} and may be withdrawn earlier.`,
      input.onboardingAvailable === true
        ? `To begin dealership setup, open the demo and choose “Set up AutoSpy for this dealership.” We will verify your account and dealership, then connect the approved inventory source and competitor selection.`
        : `To begin dealership setup, reply to this email. We will verify your account and dealership, then connect the approved inventory source and competitor selection.`,
      `If your dealership already uses AutoLabels, setup should reuse that existing account and inventory connection.`,
      `Ken`,
    ].join("\n\n"),
    expiresAt: link.expiresAt,
    sample: s.sample,
  };
}
