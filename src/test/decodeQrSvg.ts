import jsQR from "jsqr";

// Rasterises qrcode.react's SVG (one rect run per path segment) and decodes it
// the way a phone would, so the test proves the code scans.
export function decodeQrSvg(svg: string, scale = 6): { text: string | null; quietZoneClear: boolean } {
  const n = Number(/viewBox="0 0 (\d+) \1"/.exec(svg)?.[1]);
  const dark = new Uint8Array(n * n);
  const fgPath = [...svg.matchAll(/<path fill="([^"]+)" d="([^"]+)"/g)][1];
  for (const m of fgPath[2].matchAll(/M(\d+)[ ,](\d+)\s*h(\d+)v1H\d+z/g)) {
    const [x, y, w] = [Number(m[1]), Number(m[2]), Number(m[3])];
    for (let i = 0; i < w; i++) dark[y * n + x + i] = 1;
  }
  let quietZoneClear = true;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const inQuiet = x < 4 || y < 4 || x >= n - 4 || y >= n - 4;
    if (inQuiet && dark[y * n + x]) quietZoneClear = false;
  }
  const px = n * scale;
  const rgba = new Uint8ClampedArray(px * px * 4);
  for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) {
    const v = dark[Math.floor(y / scale) * n + Math.floor(x / scale)] ? 0 : 255;
    const o = (y * px + x) * 4;
    rgba[o] = rgba[o + 1] = rgba[o + 2] = v; rgba[o + 3] = 255;
  }
  return { text: jsQR(rgba, px, px)?.data ?? null, quietZoneClear };
}

/** Every QR svg PrintQr rendered into a page of markup. */
export const qrSvgs = (html: string): string[] =>
  [...html.matchAll(/<svg[^>]*data-qr-status="[^"]*"[^>]*>[\s\S]*?<\/svg>/g)].map((m) => m[0]);
