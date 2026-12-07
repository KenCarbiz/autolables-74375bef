// GENERATED — do not edit.
// Mirror of src/lib/factorySticker/render/variants/mercedesBenzLetter.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import type { FactoryStickerData } from "../../types.ts";
import { PAGE_HEIGHT, PAGE_WIDTH, Painter, fitOk, fuelCategoryLabel, formatMoney, measureText, validateModel, wrapText, starPath, type LayoutFont, type LayoutModel, } from "../layout.ts";
import { PASSPORT_QR_CAPTION, REPRODUCTION_BANNER, reproductionDisclosureLines, QR_PANEL_HEADING } from "../../reproduction.ts";
import { VARIANT_LOGOS } from "./logoArtwork.ts";
import { INK, PAPER, roundedRectPath, type VariantLayoutBuilder, type VariantRenderInput } from "./shared.ts";
import { PASSPORT_QR_PT, scaleState } from "./hyundaiTucsonGas.ts";
import { paintFuelPump, isNhtsaRated, money } from "./catalogBlocks.ts";
import { colorText, dealerLines, priceRowsWithoutColors, totalMsrp, warrantySection } from "./tabloidCommon.ts";
export const MERCEDES_BENZ_GAS_ID = "mercedes_benz_2019_gla_250";
export const MERCEDES_BENZ_EV_ID = "mercedes_benz_2022_eqs";
const SX = PAGE_WIDTH / 1920;
const SY = PAGE_HEIGHT / 1471;
const X = (px: number): number => px * SX;
const Y = (py: number): number => py * SY;
const FRAME = "#c5e6fe";
const BLUE = "#5f8bcc";
const RULE = "#698bba";
const BOX_RULE = "#81a1ce";
const SCALE_DARK = [97, 140, 207];
const SCALE_LIGHT = [189, 220, 249];
const MIN = 5.5;
interface TextOpts {
    align?: "left" | "right" | "center";
    color?: string;
}
function T(p: Painter, s: string, xPx: number, capTop: number, size: number, font: LayoutFont = "body", o: TextOpts = {}): void {
    const sz = Math.max(MIN, size);
    p.text(s, X(xPx), Y(capTop) + sz * 0.72, sz, font, o.color ?? INK, o.align ? { align: o.align } : {});
}
function Tp(p: Painter, s: string, x: number, top: number, size: number, font: LayoutFont = "body", o: TextOpts = {}): void {
    const sz = Math.max(MIN, size);
    p.text(s, x, top + sz * 0.72, sz, font, o.color ?? INK, o.align ? { align: o.align } : {});
}
function R(p: Painter, x0: number, y0: number, x1: number, y1: number, fill: string | null, stroke?: {
    color: string;
    w: number;
}): void {
    if (stroke)
        p.rect(X(x0) + stroke.w / 2, Y(y0) + stroke.w / 2, X(x1) - X(x0) - stroke.w, Y(y1) - Y(y0) - stroke.w, fill, stroke.color, stroke.w);
    else
        p.rect(X(x0), Y(y0), X(x1) - X(x0), Y(y1) - Y(y0), fill);
}
function RR(p: Painter, x0: number, y0: number, x1: number, y1: number, r: number, fill: string): void {
    const w = X(x1) - X(x0);
    const h = Y(y1) - Y(y0);
    p.path(roundedRectPath(w, h, X(r)), X(x0), Y(y0), w, h, fill);
}
const wrapPt = (s: string, font: LayoutFont, size: number, widthPx: number): string[] => wrapText(s, font, Math.max(MIN, size), X(widthPx));
const hex = (c: number[]): string => `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
function vinCode(vin: string): [
    string,
    string
] | null {
    const v = vin.trim().toUpperCase();
    return /^[A-HJ-NPR-Z0-9]{17}$/.test(v) ? [v.slice(9, 11), v.slice(11)] : null;
}
function paintHeader(p: Painter, d: FactoryStickerData, displayMake: string): void {
    R(p, 135, 37, 1043, 181, FRAME);
    const logo = VARIANT_LOGOS.mercedes;
    p.image(logo.png, logo.assetId, X(152), Y(64), X(151), Y(88), "Mercedes-Benz");
    const v = d.vehicle;
    T(p, "VEHICLE DESCRIPTION", 330, 59, 8, "bold");
    T(p, displayMake.toUpperCase(), 330, 87, 16, "bold");
    const trim = v.trim?.trim() ?? "";
    const model = trim.toUpperCase().startsWith(v.model.toUpperCase()) ? "" : v.model;
    const title = [v.year > 0 ? String(v.year) : "", displayMake, model, trim].filter(Boolean).join(" ").toUpperCase();
    T(p, title, 330, 128, 7, "bold");
    T(p, v.vin, 330, 147, 7, "bold");
    const code = vinCode(v.vin);
    const colors: Array<[
        string,
        string
    ]> = [];
    const ext = colorText(v.exteriorColor, v.exteriorColorCode);
    const int = colorText(v.interiorColor, v.interiorColorCode);
    if (ext)
        colors.push(["EXTERIOR", ext]);
    if (int)
        colors.push(["INTERIOR", int]);
    if (code) {
        const top = colors.length ? 50 : 96;
        T(p, code[0], 770, top + 6, 9.5, "bold");
        T(p, code[1], 812, top, 15, "bold");
    }
    let y = 92;
    for (const [label, value] of colors) {
        T(p, label, 812, y, 5.5, "bold");
        y += 14;
        for (const l of wrapPt(`-${value}`, "body", 5.5, 220)) {
            T(p, l, 812, y, 5.5, "body");
            y += 14;
        }
    }
}
type SectionId = "exterior" | "interior" | "mechanical" | "safety" | "warranty";
const HEADINGS: Record<SectionId, string> = {
    exterior: "EXTERIOR",
    interior: "INTERIOR",
    mechanical: "MECHANICAL FEATURE",
    safety: "SAFETY/SECURITY/OPTIONS",
    warranty: "WARRANTY",
};
function sectionFor(hint: string): SectionId {
    const h = hint.toLowerCase();
    if (/exterior|wheel|tire|body|light|glass|mirror|roof/.test(h))
        return "exterior";
    if (/safety|security|airbag|assist|adas|driver/.test(h))
        return "safety";
    if (/mechanical|powertrain|engine|drivetrain|chassis|suspension|functional|performance|capacit|towing|fuel|battery|charging/.test(h))
        return "mechanical";
    return "interior";
}
interface Line {
    text: string;
    font: LayoutFont;
    heading: boolean;
    item?: string;
    gap: number;
}
interface Style {
    size: number;
    pitch: number;
}
const STYLES: Style[] = [
    { size: 5.8, pitch: 14 },
    { size: 5.6, pitch: 13.6 },
    { size: 5.5, pitch: 13.4 },
];
const COL_TOP = 233;
const COL_BOTTOM = 1176;
const COLS = [{ x: 148, w: 300 }, { x: 457, w: 303 }];
function sectionLines(id: SectionId, items: string[], style: Style, width: number): Line[] {
    const lines: Line[] = [{ text: HEADINGS[id], font: "bold", heading: true, gap: 22 }];
    for (const item of items) {
        wrapPt(`-${item}`, "body", style.size, width).forEach((text, i) => lines.push({ text, font: "body", heading: false, gap: 0, ...(i === 0 ? { item } : {}) }));
    }
    return lines;
}
interface Placed extends Line {
    x: number;
    top: number;
}
function placeEquipment(input: VariantRenderInput, d: FactoryStickerData, style: Style): {
    placed: Placed[];
    rest: number;
    printed: string[];
} {
    const by = new Map<SectionId, string[]>();
    for (const g of input.equipmentGroups) {
        const id = sectionFor(g.hint);
        const items = g.items.map((i) => i.trim()).filter(Boolean);
        if (items.length)
            by.set(id, [...(by.get(id) ?? []), ...items]);
    }
    const warranty = warrantySection(d, "Warranty")?.items ?? ["Not available for this vehicle."];
    const left: SectionId[] = (["exterior", "interior"] as SectionId[]).filter((s) => (by.get(s) ?? []).length);
    const right: SectionId[] = (["mechanical", "safety"] as SectionId[]).filter((s) => (by.get(s) ?? []).length);
    const leftLines = left.flatMap((s) => sectionLines(s, by.get(s)!, style, COLS[0].w));
    if (!left.length && !right.length)
        leftLines.push({ text: "Standard equipment not available for this vehicle.", font: "body", heading: false, gap: 0 });
    const rightLines = [
        ...right.flatMap((s) => sectionLines(s, by.get(s)!, style, COLS[1].w)),
        ...sectionLines("warranty", warranty, style, COLS[1].w).map((l) => ({ ...l, item: undefined })),
    ];
    if (input.equipmentNote) {
        wrapPt(input.equipmentNote, "body", style.size, COLS[1].w).forEach((text, i) => rightLines.push({ text, font: "body", heading: false, gap: i === 0 ? 10 : 0 }));
    }
    const placed: Placed[] = [];
    let col = 0;
    let y = COL_TOP;
    let fresh = true;
    const queue: Array<Line | "break"> = [...leftLines, "break", ...rightLines];
    let i = 0;
    for (; i < queue.length; i++) {
        const line = queue[i];
        if (line === "break") {
            if (col === 0) {
                col = 1;
                y = COL_TOP;
                fresh = true;
            }
            continue;
        }
        const gap = fresh ? 0 : line.gap;
        const h = line.heading ? 18 : style.pitch;
        const need = gap + h + (line.heading ? 16 + style.pitch : 0);
        if (y + need > COL_BOTTOM) {
            if (col === 0) {
                col = 1;
                y = COL_TOP;
                fresh = true;
                i--;
                continue;
            }
            break;
        }
        y += gap;
        placed.push({ ...line, x: COLS[col].x, top: y });
        y += line.heading ? 30 : style.pitch;
        fresh = false;
    }
    const rest = queue.slice(i).filter((l) => l !== "break").length;
    const printed = placed.filter((l) => l.item).map((l) => l.item!);
    return { placed, rest, printed };
}
function paintEquipment(p: Painter, placed: Placed[], style: Style): void {
    T(p, "STANDARD EQUIPMENT INCLUDED AT NO EXTRA CHARGE", 150, 208, 7.4, "bold");
    for (const l of placed) {
        if (l.heading)
            T(p, l.text, l.x, l.top, 7.2, "bold");
        else
            T(p, l.text, l.x, l.top, style.size, "body");
    }
}
const PRICE_L = 774;
const PRICE_R = 1027;
const PRICE_BOTTOM = 1172;
const amountText = (s: string | null): string | null => s === "INCLUDED" ? "Included" : s === "NO CHARGE" ? "No Charge" : s;
function paintPriceColumn(p: Painter | null, d: FactoryStickerData): number | null {
    if (p) {
        R(p, 766, 228, 770, 1186, RULE);
        T(p, "Manufacturer's", 777, 238, 7, "bold");
        T(p, "Suggested", 777, 257, 7, "bold");
        T(p, "Retail Price", 777, 276, 7, "bold");
        const msrp = money(d.pricing.baseMsrp);
        const room = X(PRICE_R - 4 - 874);
        const size = Math.max(MIN, Math.min(11, (11 * room) / measureText(msrp, "bold", 11)));
        T(p, msrp, PRICE_R - 4, 262, size, "bold", { align: "right" });
    }
    const rows = priceRowsWithoutColors(d);
    const colorRows: Array<[
        string,
        string
    ]> = [];
    const ext = colorText(d.vehicle.exteriorColor, d.vehicle.exteriorColorCode);
    const int = colorText(d.vehicle.interiorColor, d.vehicle.interiorColorCode);
    if (ext)
        colorRows.push(["Exterior Color", ext]);
    if (int)
        colorRows.push(["Interior Color", int]);
    for (const size of [5.6, 5.5]) {
        let y = 336;
        const draw = (live: boolean): boolean => {
            y = 336;
            if (live && p)
                T(p, "Package & Options", 773, 320, 6, "bold");
            const row = (label: string, amount: string | null, features: string[]): boolean => {
                const labelLines = wrapPt(label, "bold", size, 190);
                const featureLines = features.flatMap((f) => wrapPt(f, "body", size, 180));
                const h = (labelLines.length + featureLines.length) * 14 + 5;
                if (y + h > PRICE_BOTTOM)
                    return false;
                if (live && p) {
                    labelLines.forEach((l, i) => T(p, l, PRICE_L, y + i * 14, size, "bold"));
                    if (amount)
                        T(p, amount, PRICE_R, y, size, "bold", { align: "right" });
                    featureLines.forEach((l, i) => T(p, l, PRICE_L + 8, y + (labelLines.length + i) * 14, size, "body"));
                }
                y += h;
                return true;
            };
            for (const [label, value] of colorRows)
                if (!row(`${label} ${value}`, "Included", []))
                    return false;
            for (const r of rows)
                if (!row(r.label, amountText(r.amount), r.features))
                    return false;
            if (!rows.length && !colorRows.length) {
                if (live && p)
                    T(p, "No factory options listed.", PRICE_L, y, size, "body");
                y += 14;
            }
            return true;
        };
        if (draw(false)) {
            if (p)
                draw(true);
            return y;
        }
    }
    return null;
}
function paintTotals(p: Painter, d: FactoryStickerData): void {
    R(p, 752, 1185, 1031, 1188, BOX_RULE);
    R(p, 752, 1382, 1031, 1386, BOX_RULE);
    const shipping = money(d.pricing.destinationCharge);
    T(p, shipping, PRICE_R, 1197, 5.5, "bold", { align: "right" });
    T(p, "Original Shipping Charge", PRICE_R - measureText(shipping, "bold", 5.5) / SX - 12, 1197, 5.5, "bold", { align: "right" });
    T(p, "TOTAL VEHICLE PRICE", PRICE_R - 2, 1216, 7, "bold", { align: "right" });
    T(p, "(Includes Pre-Delivery Service)", PRICE_R, 1238, 5.5, "bold", { align: "right" });
    R(p, 755, 1250, 1029, 1316, BLUE);
    const total = totalMsrp(d);
    T(p, money(total), 1012, 1271, total !== undefined ? 13.5 : 9, "bold", { align: "right" });
    const foot = "License and title fees, state and local taxes and dealer option and accessories are not included in the manufacturer's suggested retail price.";
    wrapPt(foot, "bold", 5.5, 272).forEach((l, i) => T(p, l, 756, 1330 + i * 14, 5.5, "bold"));
}
const DISCLOSURE_BOX = { x0: 146, y0: 1185, x1: 749, y1: 1386 };
function disclosureFits(lines: string[], size: number): boolean {
    const n = lines.reduce((a, s) => a + wrapPt(s, "body", size, DISCLOSURE_BOX.x1 - DISCLOSURE_BOX.x0 - 30).length, 0);
    return 1206 + n * size * 1.18 / SY <= DISCLOSURE_BOX.y1 - 10;
}
function paintDisclosure(p: Painter, lines: string[], size: number): void {
    const b = DISCLOSURE_BOX;
    R(p, b.x0, b.y0, b.x1, b.y1, null, { color: BOX_RULE, w: X(4) });
    let y = 1204;
    for (const para of lines) {
        for (const l of wrapPt(para, "body", size, b.x1 - b.x0 - 30)) {
            T(p, l, b.x0 + 14, y, size, "body");
            y += (size * 1.18) / SY;
        }
    }
}
function paintBanner(p: Painter): void {
    R(p, 135, 1400, 1786, 1434, PAPER, { color: INK, w: 1.2 });
    T(p, REPRODUCTION_BANNER, 146, 1410, 7.2, "bold");
    T(p, "PAGE 1 OF 1", 1774, 1410, 7.2, "bold", { align: "right" });
}
function paintScale(p: Painter, x0: number, x1: number, top: number, score: number | undefined): void {
    const state = scaleState(score);
    if (state.kind === "unavailable") {
        T(p, "Not Available", x0, top + 2, 6.5, "bold");
        return;
    }
    const h = 16;
    const end = 19;
    const inner = x1 - x0 - end * 2;
    const steps = 24;
    for (let i = 0; i < steps; i++) {
        const t = i / (steps - 1);
        const c = SCALE_DARK.map((v, k) => v + (SCALE_LIGHT[k] - v) * t);
        R(p, x0 + end + (inner / steps) * i, top, x0 + end + (inner / steps) * (i + 1) + 0.6, top + h, hex(c));
    }
    R(p, x0, top, x0 + end, top + h, INK);
    R(p, x1 - end, top, x1, top + h, INK);
    T(p, "1", x0 + end / 2, top + 3.5, 5.5, "bold", { align: "center", color: PAPER });
    T(p, "10", x1 - end / 2, top + 3.5, 5.5, "bold", { align: "center", color: PAPER });
    const cx = x0 + end + inner * state.position;
    const bw = state.score >= 10 ? 21 : 17;
    R(p, cx - bw / 2, top - 24, cx + bw / 2, top - 4, INK);
    T(p, String(state.score), cx, top - 19.5, 5.5, "bold", { align: "center", color: PAPER });
    p.path(`M0 0 L${X(8)} 0 L${X(4)} ${Y(5)} Z`, X(cx - 4), Y(top - 4), X(8), Y(5), INK);
}
const CAR = "M18.15 6.81L13.21 1.86C12.02 0.75 9.7 0 7.02 0C3.14 0 0 1.58 0 3.54V7.96C0 8.94 0.79 9.73 1.77 9.73C1.77 8.26 2.96 7.08 4.43 7.08C5.89 7.08 7.08 8.26 7.08 9.73H11.51C11.51 8.21 12.69 7.02 14.16 7.02C15.62 7.02 16.81 8.21 16.81 9.73C17.79 9.73 18.58 8.94 18.58 7.96C18.58 7.52 18.41 7.12 18.15 6.81ZM2.66 9.73C2.66 10.71 3.45 11.5 4.43 11.5C5.4 11.5 6.19 10.71 6.19 9.73C6.19 8.75 5.4 7.96 4.43 7.96C3.45 7.96 2.66 8.75 2.66 9.73ZM12.39 9.67C12.39 10.65 13.18 11.44 14.16 11.44C15.13 11.44 15.93 10.65 15.93 9.67C15.93 8.7 15.13 7.9 14.16 7.9C13.18 7.9 12.39 8.7 12.39 9.67Z";
const PLUG = "M0 4H4V2H9C11 2 12 3 12 5H15V3H17V5H19V7H17V9H15V7H12C12 9 11 10 9 10H4V8H0Z";
const scalePath = (d: string, s: number): string => d.replace(/-?\d*\.?\d+/g, (n) => String(Math.round(Number(n) * s * 1000) / 1000));
function isElectric(d: FactoryStickerData): boolean {
    return /electric|\bev\b/i.test(d.vehicle.fuelType ?? "") && !/hybrid/i.test(d.vehicle.fuelType ?? "");
}
const EPA_UNAVAILABLE = "Fuel economy and environment information is not available from verified EPA records for this exact configuration.";
function paintEpa(p: Painter, d: FactoryStickerData): void {
    const r = d.regulatory;
    const ev = isElectric(d);
    const verified = r.epaStatus === "VERIFIED";
    const mpgOk = verified && r.combinedMpg !== undefined;
    T(p, "EPA", 1069, 66, 6.4, "bold", { color: PAPER });
    R(p, 1069, 80, 1107, 81.5, PAPER);
    T(p, "DOT", 1069, 84, 6.4, "bold", { color: PAPER });
    T(p, "Fuel Economy and Environment", 1133, 74, 8.6, "bold", { color: PAPER });
    if (d.vehicle.fuelType) {
        RR(p, 1497, 63, 1758, 99, 8, BLUE);
        const label = fuelCategoryLabel(d.vehicle.fuelType);
        T(p, label, 1650, 75, 7.4, "bold", { align: "center" });
        const labelLeft = 1650 - measureText(label, "bold", 7.4) / SX / 2;
        if (ev)
            p.path(scalePath(PLUG, 0.9), X(labelLeft - 50), Y(72), X(40), Y(20), INK);
        else
            paintFuelPump(p, X(labelLeft - 34), Y(68), Y(26));
    }
    RR(p, 1069, 112, 1760, 395, 10, PAPER);
    T(p, "Fuel Economy", 1079, 126, 7, "bold");
    if (!mpgOk) {
        wrapPt(EPA_UNAVAILABLE, "bold", 8, 470).forEach((l, i) => T(p, l, 1083, 170 + i * 24, 8, "bold"));
    }
    else {
        if (!ev)
            paintFuelPump(p, X(1083), Y(186), Y(36));
        const big = String(Math.round(r.combinedMpg!));
        T(p, big, ev ? 1080 : 1130, 165, 37, "bold");
        const unitX = Math.max(1217, (ev ? 1080 : 1130) + measureText(big, "bold", 37) / SX + 10);
        const dx = unitX - 1217;
        T(p, ev ? "MPGe" : "MPG", unitX, 174, 11, "bold");
        if (r.cityMpg !== undefined) {
            T(p, String(Math.round(r.cityMpg)), 1227 + dx, 213, 7.8, "bold");
            T(p, "city", 1227 + dx, 238, 7, "bold");
        }
        if (r.highwayMpg !== undefined) {
            T(p, String(Math.round(r.highwayMpg)), 1285 + dx, 213, 7.8, "bold");
            T(p, "highway", 1285 + dx, 238, 7, "bold");
        }
        if (ev) {
            if (r.kwhPer100Miles !== undefined) {
                T(p, String(Math.round(r.kwhPer100Miles)), 1378 + dx, 213, 7.8, "bold");
                T(p, "kW-hrs per", 1378 + dx, 238, 7, "bold");
                T(p, "100 miles", 1378 + dx, 258, 7, "bold");
            }
        }
        else {
            const gal = r.gallonsPer100Miles ?? (r.combinedMpg! > 0 ? 100 / r.combinedMpg! : undefined);
            if (gal !== undefined) {
                T(p, gal.toFixed(1), 1378 + dx, 213, 7.8, "bold");
                T(p, "gallons per", 1378 + dx, 238, 7, "bold");
                T(p, "100 miles", 1378 + dx, 258, 7, "bold");
            }
        }
        T(p, "combined", 1083, 259, 7, "bold");
        T(p, "city/hwy", 1083, 279, 7, "bold");
    }
    ["Your actual mileage will", "vary depending on how", "you drive and maintain", "your vehicle."]
        .forEach((l, i) => T(p, l, 1681, 317 + i * 14, 5.5, "bold", { align: "center" }));
    if (ev) {
        T(p, "Driving Range", 1083, 309, 7.2, "bold");
        const miles = verified ? r.evRangeMiles : undefined;
        if (miles === undefined || miles <= 0) {
            R(p, 1080, 327, 1560, 341, PAPER, { color: INK, w: 0.8 });
            T(p, "Driving Range: Not Available", 1086, 330, 5.5, "bold");
        }
        else {
            const maxMiles = Math.max(350, miles);
            const px = (m: number): number => 1083 + (517 * m) / maxMiles;
            const barEnd = Math.min(1560, px(miles) - 50);
            R(p, 1080, 327, barEnd, 341, INK);
            T(p, "When fully charged, vehicle can travel about", 1086, 330, 5.5, "bold", { color: PAPER });
            p.path(scalePath(CAR, X(62) / 18.58), X(barEnd - 12), Y(320), X(62), Y(25), INK);
            for (let m = 0; m <= miles - 40; m += 50)
                T(p, String(m), px(m), 346, 5.5, "body", { align: m === 0 ? "left" : "center" });
            T(p, String(Math.round(miles)), 1540, 361, 8.5, "bold");
            T(p, "miles", 1540 + measureText(String(Math.round(miles)), "bold", 8.5) / SX + 6, 367, 5.5, "bold");
        }
        if (verified && r.chargeTimeHours !== undefined)
            T(p, `Charge Time: ${r.chargeTimeHours} hours (240V)`, 1079, 360, 5.5, "bold");
    }
    else if (mpgOk && r.epaClassNote) {
        wrapPt(r.epaClassNote, "body", 5.5, 500).slice(0, 3).forEach((l, i) => T(p, l, 1083, 315 + i * 15, 5.5, "body"));
    }
    const delta = verified ? r.fiveYearCostDifference : undefined;
    if (delta !== undefined && delta !== 0) {
        T(p, delta > 0 ? "You save" : "You spend", 1616, 166, 7.4, "bold");
        T(p, formatMoney(Math.abs(delta)).replace(/\.00$/, ""), 1616, 194, 17, "bold");
        T(p, delta > 0 ? "in fuel costs over" : "more in fuel costs", 1616, 242, 7, "bold");
        T(p, delta > 0 ? "5 years" : "over 5 years", 1616, 262, 7, "bold");
        wrapPt("compared to the average new vehicle.", "body", 5.5, 136).slice(0, 2).forEach((l, i) => T(p, l, 1616, 282 + i * 14, 5.5, "body"));
    }
    else {
        T(p, "5-year fuel cost comparison", 1750, 170, 5.5, "bold", { align: "right" });
        T(p, "Not Available", 1750, 192, 7.5, "bold", { align: "right" });
    }
    RR(p, 1069, 403, 1273, 523, 10, PAPER);
    T(p, "Annual fuel", 1079, 430, 7, "bold");
    T(p, "cost", 1195, 420, 11, "bold");
    if (verified && r.annualFuelCost !== undefined) {
        const cost = formatMoney(r.annualFuelCost).replace(/\.00$/, "");
        const size = Math.min(28, (28 * X(183)) / measureText(cost, "bold", 28));
        T(p, cost, 1080, 463 + (28 - size) * 0.5 / SY, size, "bold");
    }
    else
        T(p, "Not Available", 1080, 470, 8, "bold");
    RR(p, 1277, 403, 1758, 521, 10, PAPER);
    T(p, "Fuel Economy & Greenhouse Gas Rating", 1288, 417, 5.5, "bold");
    T(p, "Smog Rating", 1589, 417, 5.5, "bold");
    paintScale(p, 1287, 1575, 456, verified ? r.greenhouseGasRating : undefined);
    paintScale(p, 1589, 1748, 456, verified ? r.smogRating : undefined);
    if (verified && r.co2TailpipeGpm !== undefined) {
        const line = `This vehicle emits ${Math.round(r.co2TailpipeGpm)} grams CO2 per mile. The best emits 0 grams per mile (tailpipe only).`
            + (ev ? " Does not include emissions from generating electricity." : "");
        wrapPt(line, "body", 5.5, 462).slice(0, 2).forEach((l, i) => T(p, l, 1288, 480 + i * 14, 5.5, "body"));
    }
    const note = "Actual results will vary for many reasons, including driving conditions and how you drive and maintain your vehicle. Cost estimates are current EPA estimates and may differ from those printed on the original label."
        + (ev ? " MPGe is miles per gasoline gallon equivalent." : "");
    wrapPt(note, "bold", 5.5, 426).forEach((l, i) => T(p, l, 1069, 619 + i * 14, 5.5, "bold", { color: PAPER }));
    T(p, "fueleconomy.gov", 1073, 701, 8.7, "bold", { color: PAPER });
}
function paintPassport(p: Painter, url: string): void {
    if (!url)
        return;
    RR(p, 1505, 537, 1758, 795, 10, PAPER);
    const cx = (X(1505) + X(1758)) / 2;
    Tp(p, QR_PANEL_HEADING, cx, Y(537) + 6, 6.5, "bold", { align: "center" });
    const qy = Y(537) + 15;
    p.qr(cx - PASSPORT_QR_PT / 2, qy, PASSPORT_QR_PT, url, INK);
    Tp(p, PASSPORT_QR_CAPTION, cx, qy + PASSPORT_QR_PT + 4, 5.5, "body", { align: "center" });
}
function paintSafety(p: Painter, d: FactoryStickerData): void {
    const r = d.regulatory;
    R(p, 1068, 805, 1760, 1158, INK);
    R(p, 1068, 805, 1760, 1158, null, { color: PAPER, w: 1 });
    T(p, "GOVERNMENT 5-STAR SAFETY RATINGS", 1414, 816, 7.4, "bold", { align: "center", color: PAPER });
    R(p, 1071, 838, 1757, 1106, PAPER);
    T(p, "Star Rating range from 1 to 5 stars with 5 being the highest.", 1414, 1121, 5.5, "bold", { align: "center", color: PAPER });
    T(p, "Source: National Highway Traffic Safety Administration (NHTSA) www.nhtsa.gov/ratings", 1414, 1136, 5.5, "bold", { align: "center", color: PAPER });
    const notRated = r.nhtsaStatus !== "UNAVAILABLE" && !isNhtsaRated(d);
    if (!isNhtsaRated(d) && !notRated) {
        const message = r.nhtsaStatus === "UNAVAILABLE"
            ? "Government 5-star safety ratings are not available from a verified NHTSA record for this vehicle."
            : "This vehicle has not been rated by the government for overall vehicle score, frontal crash, side crash, or rollover risk.";
        wrapPt(message, "bold", 7, 650).forEach((l, i) => T(p, l, 1080, 900 + i * 22, 7, "bold"));
        return;
    }
    const value = (n: number | undefined): number | string => {
        if (notRated)
            return "Not Rated";
        if (n === undefined && r.nhtsaDecodeOnly)
            return "Not Available";
        if (n === undefined || n <= 0)
            return "Not Rated";
        return Math.min(5, Math.round(n));
    };
    const cell = (v: number | string, capTop: number): void => {
        if (typeof v === "string") {
            T(p, v, 1536, capTop, 7, "bold");
            return;
        }
        const s = X(16);
        for (let i = 0; i < 5; i++)
            p.path(starPath(s), X(1536) + i * (s + 1.4), Y(capTop - 1), s, s, i < v ? INK : null, INK, Math.max(0.4, s / 22));
    };
    const note = (s: string, capTop: number): void => wrapPt(s, "bold", 5.5, 676).slice(0, 2).forEach((l, i) => T(p, l, 1074, capTop + i * 14, 5.5, "bold"));
    const combinedFrontal = r.frontalRating !== undefined && r.frontalDriverRating === undefined && r.frontalPassengerRating === undefined;
    const combinedSide = r.sideRating !== undefined && r.sideFrontRating === undefined && r.sideRearRating === undefined;
    T(p, "Overall Vehicle Score", 1074, 845, 7, "bold");
    cell(value(r.overallRating), 845);
    note(notRated
        ? "This vehicle has not been rated by the government for overall vehicle score, frontal crash, side crash, or rollover risk."
        : "Based on the combined ratings of frontal, side and rollover. Should ONLY be compared to other vehicles of similar size and weight.", 870);
    T(p, combinedFrontal ? "Overall Frontal" : "Frontal", 1074, 902, 7, "bold");
    T(p, "Crash", 1074, 922, 7, "bold");
    if (combinedFrontal)
        cell(value(r.frontalRating), 912);
    else {
        T(p, "Driver", 1262, 902, 7, "bold");
        T(p, "Passenger", 1262, 922, 7, "bold");
        cell(value(r.frontalDriverRating), 902);
        cell(value(r.frontalPassengerRating), 922);
    }
    note("Based on the risk of injury in a frontal impact. Should ONLY be compared to other vehicles of similar size and weight.", 947);
    T(p, combinedSide ? "Overall Side" : "Side", 1074, 979, 7, "bold");
    T(p, "Crash", 1074, 998, 7, "bold");
    if (combinedSide)
        cell(value(r.sideRating), 988);
    else {
        T(p, "Front seat", 1262, 979, 7, "bold");
        T(p, "Rear seat", 1262, 998, 7, "bold");
        cell(value(r.sideFrontRating), 979);
        cell(value(r.sideRearRating), 998);
    }
    note("Based on the risk of injury in a side impact.", 1023);
    T(p, "Rollover", 1074, 1056, 7, "bold");
    cell(value(r.rolloverRating), 1056);
    note("Based on the risk of rollover in a single-vehicle crash.", 1080);
}
function paintIdentity(p: Painter, d: FactoryStickerData, barcode: string): void {
    R(p, 1068, 1160, 1760, 1280, PAPER);
    if (barcode)
        p.barcode(X(1084), Y(1176), X(330), Y(64), barcode, INK);
    T(p, `VIN ${d.vehicle.vin}`, 1084, 1250, 6, "bold");
    dealerLines(d).slice(0, 4).forEach((l, i) => T(p, l, 1744, 1180 + i * 20, 6, i === 0 ? "bold" : "body", { align: "right" }));
}
function paintFrame(p: Painter): void {
    R(p, 123, 25, 1798, 1446, FRAME);
    R(p, 135, 37, 1043, 1400, PAPER);
    R(p, 1043, 37, 1786, 1400, INK);
}
export const buildMercedesBenzLetterLayout: VariantLayoutBuilder = (input): LayoutModel | null => {
    const d = input.layout.data;
    if (paintPriceColumn(null, d) === null)
        return null;
    const disclosure = [...reproductionDisclosureLines(input.layout.factoryBuild), ...input.layout.disclaimers];
    const disclosureSize = [6, 5.75, 5.5].find((s) => disclosureFits(disclosure, s));
    if (disclosureSize === undefined)
        return null;
    for (const style of STYLES) {
        const { placed, rest, printed } = placeEquipment(input, d, style);
        if (rest)
            continue;
        const drawn: string[] = [];
        const p = new Painter(drawn);
        paintFrame(p);
        paintHeader(p, d, input.displayMake);
        paintEquipment(p, placed, style);
        paintPriceColumn(p, d);
        paintTotals(p, d);
        paintDisclosure(p, disclosure, disclosureSize);
        paintEpa(p, d);
        paintPassport(p, d.document.passportUrl.trim());
        paintSafety(p, d);
        paintIdentity(p, d, input.layout.barcodePayload);
        paintBanner(p);
        const model: LayoutModel = {
            width: PAGE_WIDTH,
            height: PAGE_HEIGHT,
            mode: style === STYLES[0] ? "STANDARD" : "DENSE",
            pages: [{ primitives: p.primitives }],
            drawnStrings: drawn,
            printedEquipment: printed,
            fontFamilies: { heading: "Helvetica-Bold", body: "Helvetica", numeric: "Courier" },
            fit: fitOk(2, style.size),
        };
        validateModel(model);
        return model;
    }
    return null;
};
