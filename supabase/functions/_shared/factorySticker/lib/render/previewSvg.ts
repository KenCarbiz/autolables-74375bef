// GENERATED — do not edit.
// Mirror of src/lib/factorySticker/render/previewSvg.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import { encodeCode128 } from "./code128.ts";
import { encodeQrMatrix } from "./qrMatrix.ts";
import { OEM_FACE } from "./oemFontAssets.ts";
import type { EmbeddedTypography } from "./toPdf.ts";
import type { LayoutFont, LayoutModel } from "./layout.ts";
const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const num = (n: number): string => String(Math.round(n * 100) / 100);
export function layoutToSvg(model: LayoutModel, type?: EmbeddedTypography): string {
    if (model.pages.length !== 1)
        throw new Error(`one_page_only: layout has ${model.pages.length} pages`);
    const totalH = model.height;
    const family = (font: LayoutFont): string => font === "numeric" ? model.fontFamilies.numeric : font === "body" ? model.fontFamilies.body : model.fontFamilies.heading;
    const weight = (font: LayoutFont): string => (font === "bold" || font === "heading" ? "700" : "400");
    const parts: string[] = [];
    parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${model.width}" height="${num(totalH)}" viewBox="0 0 ${model.width} ${num(totalH)}">`);
    if (type?.used.size) {
        const base64 = (b: Uint8Array) => btoa(Array.from(b, (v) => String.fromCharCode(v)).join(""));
        parts.push("<style>" + type.faces.map((b, i) => `@font-face{font-family:'${OEM_FACE}';src:url(data:font/ttf;base64,${base64(b)}) format('truetype');font-weight:${i ? 700 : 400}}`).join("") + "</style>");
    }
    model.pages.forEach((page, pi) => {
        const oy = 0;
        parts.push(`<g data-page="${pi + 1}">`);
        parts.push(`<rect x="0" y="${num(oy)}" width="${model.width}" height="${model.height}" fill="#ffffff" stroke="#d0d3d8" stroke-width="0.5"/>`);
        for (const prim of page.primitives) {
            if (prim.kind === "text") {
                const anchor = prim.align === "right" ? "end" : prim.align === "center" ? "middle" : "start";
                const spacing = prim.charSpacing ? ` letter-spacing="${num(prim.charSpacing)}"` : "";
                const custom = type?.used.get(prim);
                parts.push(`<text x="${num(prim.x)}" y="${num(oy + prim.y)}" font-size="${num(custom ?? prim.size)}" ` +
                    `font-family="${esc(custom ? OEM_FACE : family(prim.font))}" font-weight="${weight(prim.font)}" ` +
                    `fill="${esc(prim.color)}" text-anchor="${anchor}"${spacing}>${esc(prim.str)}</text>`);
            }
            else if (prim.kind === "rule") {
                parts.push(`<rect x="${num(prim.x)}" y="${num(oy + prim.y)}" width="${num(prim.w)}" height="${num(prim.h)}" fill="${esc(prim.color)}"/>`);
            }
            else if (prim.kind === "rect") {
                const fill = prim.fill !== null ? esc(prim.fill) : "none";
                const stroke = prim.stroke !== undefined
                    ? ` stroke="${esc(prim.stroke)}" stroke-width="${num(prim.strokeWidth ?? 0.75)}"`
                    : "";
                parts.push(`<rect x="${num(prim.x)}" y="${num(oy + prim.y)}" width="${num(prim.w)}" height="${num(prim.h)}" fill="${fill}"${stroke}/>`);
            }
            else if (prim.kind === "path") {
                const fill = prim.fill !== null ? esc(prim.fill) : "none";
                const stroke = prim.stroke !== undefined
                    ? ` stroke="${esc(prim.stroke)}" stroke-width="${num(prim.strokeWidth ?? 0.75)}" stroke-linecap="round" stroke-linejoin="round"`
                    : "";
                parts.push(`<path transform="translate(${num(prim.x)} ${num(oy + prim.y)})" d="${esc(prim.d)}" fill="${fill}"${stroke}/>`);
            }
            else if (prim.kind === "image") {
                parts.push(`<image x="${num(prim.x)}" y="${num(oy + prim.y)}" width="${num(prim.w)}" height="${num(prim.h)}" preserveAspectRatio="none" href="data:image/png;base64,${prim.png}"/>`);
            }
            else if (prim.kind === "barcode") {
                const encoding = encodeCode128(prim.payload);
                const quiet = 10;
                const moduleW = prim.w / (encoding.totalModules + quiet * 2);
                let mx = prim.x + quiet * moduleW;
                const bars: string[] = [];
                encoding.widths.forEach((w, i) => {
                    const width = w * moduleW;
                    if (i % 2 === 0) {
                        bars.push(`<rect x="${num(mx)}" y="${num(oy + prim.y)}" width="${num(width)}" height="${num(prim.h)}" fill="${esc(prim.color)}"/>`);
                    }
                    mx += width;
                });
                parts.push(`<g data-barcode="code128">${bars.join("")}</g>`);
            }
            else {
                const encoding = encodeQrMatrix(prim.payload);
                const cell = prim.size / encoding.size;
                const cells: string[] = [];
                for (let r = 0; r < encoding.size; r++) {
                    for (let c = 0; c < encoding.size; c++) {
                        if (!encoding.matrix[r][c])
                            continue;
                        cells.push(`<rect x="${num(prim.x + c * cell)}" y="${num(oy + prim.y + r * cell)}" width="${num(cell)}" height="${num(cell)}" fill="${esc(prim.color)}"/>`);
                    }
                }
                parts.push(`<g data-qr="1"><rect x="${num(prim.x)}" y="${num(oy + prim.y)}" width="${num(prim.size)}" height="${num(prim.size)}" fill="#ffffff"/>${cells.join("")}</g>`);
            }
        }
        parts.push("</g>");
    });
    parts.push("</svg>");
    return parts.join("");
}
