import { MARKETPASS_LAYOUTS, type PilotLayout } from "../../../../supabase/functions/public-listing-view/marketpassPilot";

export type MarketPassLayoutId = PilotLayout;
export type MarketPassTheme = "light" | "dark";

export const MP_LAYOUT: MarketPassLayoutId | null = null;
export const MP_THEME: MarketPassTheme = "light";
export const MP_LAYOUT_MIN_WIDTH = 768;
export const MP_LAYOUTS = MARKETPASS_LAYOUTS;
export const MP_LAYOUT_IDS: readonly string[] = MP_LAYOUTS.map((layout) => layout.id);

/* The rooftop's setting (from the room payload) picks the layout and theme;
 * null or an id this build does not know is the existing (Classic) page. A
 * preview from the address (?preview=1&mpLayout=01-overview&mpTheme=dark, or
 * mpLayout=classic) overrides it for the dealer's preview-before-saving and for
 * the screenshot rig, and only with preview=1. It only re-draws the same public
 * page contract; it grants nothing. */
export function mpLayoutChoice(setting?: { layout: string | null; theme: string } | null): { layout: MarketPassLayoutId | null; theme: MarketPassTheme } {
  const known = (l: string | null | undefined): MarketPassLayoutId | null => (l && MP_LAYOUT_IDS.includes(l) ? l as MarketPassLayoutId : null)
  const system = (): MarketPassTheme => {
    try { return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light' } catch { return MP_THEME }
  }
  const pick = (t: string | null | undefined): MarketPassTheme | null => (t === 'light' || t === 'dark' ? t : t === 'auto' ? system() : null)
  let layout: MarketPassLayoutId | null = known(setting?.layout) ?? MP_LAYOUT
  let theme: MarketPassTheme = pick(setting?.theme) ?? MP_THEME
  try {
    const q = new URLSearchParams(window.location.search)
    if (q.get('preview') !== '1') return { layout, theme }
    const l = q.get('mpLayout')
    if (l === 'classic') layout = null
    else if (known(l)) layout = known(l)
    theme = pick(q.get('mpTheme')) ?? theme
  } catch { /* no window: the setting stands */ }
  return { layout, theme }
}
