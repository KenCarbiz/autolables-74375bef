// GENERATED — do not edit.
// Mirror of src/lib/factorySticker/render/marketpassBranding/types.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
export type MarketpassBrandingShape = "vertical" | "square" | "wide";
export interface MarketpassBrandingVariant {
    id: string;
    shape: MarketpassBrandingShape;
    style: string;
    title: string;
    description: string;
    benefits: string[];
    preview: string;
    previewSha256: string;
    previewAspect: number;
}
export interface ArtRun {
    s: string;
    size: number;
    b: boolean;
    f: string;
}
export type ArtOp = {
    k: "r";
    x: number;
    y: number;
    w: number;
    h: number;
    rx: number;
    f: string | null;
    s?: string;
    sw?: number;
} | {
    k: "p";
    tx: number;
    ty: number;
    sc: number;
    d: string;
    f: string | null;
    s?: string;
    sw?: number;
} | {
    k: "t";
    x: number;
    y: number;
    a: "l" | "c" | "r";
    runs: ArtRun[];
    it?: true;
    slot?: string;
};
export interface MarketpassBrandingArt {
    w: number;
    h: number;
    qr: {
        x: number;
        y: number;
        size: number;
    };
    slots: string[];
    ops: ArtOp[];
}
