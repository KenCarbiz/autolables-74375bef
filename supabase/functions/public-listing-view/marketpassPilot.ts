export const MARKETPASS_LAYOUTS = [
  { id: "01-overview", label: "Overview" },
  { id: "02-advisor", label: "Advisor Connect" },
  { id: "03-verified", label: "Verified Report" },
  { id: "04-scenic", label: "Scenic Showcase" },
  { id: "05-intelligence", label: "Intelligence Dashboard" },
] as const;

export type PilotLayout = typeof MARKETPASS_LAYOUTS[number]["id"];
export type PilotTheme = "light" | "dark" | "auto";
export interface MarketPassPilot { vin: string; layout: PilotLayout; theme: PilotTheme }

export function parseMarketPassPilot(value: unknown): MarketPassPilot | null {
  if (!value || typeof value !== "object") return null;
  const { vin, layout, theme } = value as Record<string, unknown>;
  const normalizedVin = typeof vin === "string" ? vin.trim().toUpperCase() : "";
  const knownLayout = MARKETPASS_LAYOUTS.find((entry) => entry.id === layout);
  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(normalizedVin) || !knownLayout) return null;
  return { vin: normalizedVin, layout: knownLayout.id, theme: theme === "dark" || theme === "light" ? theme : "auto" };
}

export function publicMarketPassPilot(settings: unknown, vehicle: { vin?: unknown; status?: unknown; archived_at?: unknown }) {
  const config = settings as { marketpass_public_pilot?: unknown; passport_kill_switch?: unknown } | null;
  if (!config || [true, "true", 1, "1"].includes(config.passport_kill_switch as boolean | string | number) || vehicle.status !== "published" || vehicle.archived_at) return null;
  const pilot = parseMarketPassPilot(config.marketpass_public_pilot);
  return pilot && pilot.vin === vehicle.vin ? { layout: pilot.layout, theme: pilot.theme } : null;
}
