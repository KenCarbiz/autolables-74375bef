// Preview-only (?preview=1) fixture scenarios. Carried on every link a preview
// follows so each Passport page in a demo shows the same synthetic vehicle.
export const PREVIEW_SCENARIOS = ["review", "new2026", "sparse", "newmsrp", "usedfee"] as const;
export type PreviewScenario = (typeof PREVIEW_SCENARIOS)[number];

export const asPreviewScenario = (raw: string | null | undefined): PreviewScenario | null =>
  raw && (PREVIEW_SCENARIOS as readonly string[]).includes(raw) ? (raw as PreviewScenario) : null;

export const previewScenarioFrom = (search: string | null | undefined): PreviewScenario | null =>
  asPreviewScenario(new URLSearchParams(search || "").get("scenario"));

// "" outside preview; otherwise "preview=1" plus the current scenario, if any.
export const previewParams = (search: string | null | undefined): string => {
  if (!new URLSearchParams(search || "").has("preview")) return "";
  const scenario = previewScenarioFrom(search);
  return scenario ? `preview=1&scenario=${scenario}` : "preview=1";
};

export const previewQuery = (search: string | null | undefined, lead: "?" | "&"): string => {
  const params = previewParams(search);
  return params ? `${lead}${params}` : "";
};
