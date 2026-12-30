/**
 * Tells the page that framed this passport that the vehicle is now drawn. The AutoFilm customer
 * room records "opened" only on this message: a frame's load event also fires for an error page.
 * The message names no vehicle, shopper or address, so any framing origin may hear it. Callers must
 * not send it for a preview, a sample, a loading state or a car that was not found.
 */
export const PASSPORT_RENDERED_MESSAGE = "vehicle-page:rendered";

export function announcePassportRendered(version: "passport_v3" | "marketpass"): void {
  if (typeof window === "undefined" || window.parent === window) return;
  try { window.parent.postMessage({ type: PASSPORT_RENDERED_MESSAGE, version }, "*"); } catch { /* never into the page */ }
}
