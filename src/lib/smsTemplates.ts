export const SMS_OPT_OUT_LINE = "Reply STOP to opt out.";

const PLACEHOLDER_DEALER_NAMES = new Set(["", "your dealership", "dealership"]);

export const isUsableDealerName = (name: string | null | undefined): name is string =>
  typeof name === "string" && !PLACEHOLDER_DEALER_NAMES.has(name.trim().toLowerCase());

// Every customer-facing text names the sending dealer first and ends with the
// opt-out line, so the recipient can tell who is writing and how to stop it.
export const buildSigningLinkSms = (dealerName: string, vehicleInfo: string, signingUrl: string): string =>
  `${dealerName.trim()}: Review & sign your ${vehicleInfo} addendum: ${signingUrl} ${SMS_OPT_OUT_LINE}`;
