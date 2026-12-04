export interface LegalLink {
  label: string;
  path: string;
}

export const LEGAL_LINKS: readonly LegalLink[] = [
  { label: "Terms of Service", path: "/terms" },
  { label: "Privacy Policy", path: "/privacy" },
  { label: "SMS Terms", path: "/sms-terms" },
  { label: "Cookie Notice", path: "/cookies" },
  { label: "Your Privacy Choices", path: "/privacy-choices" },
];

export const LEGAL_ALIASES: readonly { from: string; to: string }[] = [
  { from: "/terms-of-service", to: "/terms" },
  { from: "/tos", to: "/terms" },
  { from: "/legal/terms", to: "/terms" },
  { from: "/privacy-policy", to: "/privacy" },
  { from: "/legal/privacy", to: "/privacy" },
  { from: "/sms", to: "/sms-terms" },
  { from: "/sms-consent", to: "/sms-terms" },
  { from: "/messaging-terms", to: "/sms-terms" },
  { from: "/legal/sms", to: "/sms-terms" },
  { from: "/cookie-policy", to: "/cookies" },
  { from: "/cookie-notice", to: "/cookies" },
  { from: "/tracking", to: "/cookies" },
  { from: "/legal/cookies", to: "/cookies" },
  { from: "/your-privacy-choices", to: "/privacy-choices" },
  { from: "/do-not-sell", to: "/privacy-choices" },
  { from: "/do-not-sell-or-share", to: "/privacy-choices" },
  { from: "/legal/privacy-choices", to: "/privacy-choices" },
];

export const LEGAL_CONTACTS = {
  privacy: "privacy@autocurb.io",
  support: "support@autocurb.io",
  legal: "legal@autocurb.io",
  billing: "billing@autocurb.io",
  sales: "sales@autocurb.io",
} as const;
