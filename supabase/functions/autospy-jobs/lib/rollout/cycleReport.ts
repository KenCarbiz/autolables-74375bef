// GENERATED — do not edit.
// Mirror of src/lib/autospy/rollout/cycleReport.ts, copied so the edge runtime can
// bundle the engine (Supabase ships only supabase/functions/). Edit the
// source file and run `bun run sync:edge-sticker`.
import type { Snapshot } from "./orchestrator.ts";
import type { reportReadiness } from "./orchestrator.ts";
export interface CycleReport {
    snapshotId: string;
    businessDate: string;
    subject: string;
    text: string;
    facts: {
        quality: Snapshot["quality"];
        checked: number;
        selected: number;
        notChecked: string[];
        vehicles: number;
        compared: number;
        behind: number;
        opportunities: number;
        opportunityCents: number;
        stale: boolean;
    };
}
const money = (c: number) => `$${Math.round(Math.abs(c) / 100).toLocaleString("en-US")}`;
export function buildCycleReport(s: Snapshot, readiness: ReturnType<typeof reportReadiness>, labelFor: (rooftopId: string) => string, competitorIds: readonly string[], issues: readonly string[] = []): CycleReport {
    const checkedIds = competitorIds.filter((id) => s.coverage[id] === "complete" || s.coverage[id] === "reused");
    const notChecked = competitorIds.filter((id) => !checkedIds.includes(id));
    const compared = s.vins.filter((v) => v.priceAdvantageCents !== null);
    const behind = compared.filter((v) => (v.priceAdvantageCents as number) < 0);
    const opportunities = s.vins.filter((v) => v.proposalCents > 0);
    const opportunityCents = opportunities.reduce((n, v) => n + v.proposalCents, 0);
    const stale = !readiness.fresh || s.quality === "stale";
    const none = checkedIds.length === 0;
    const subject = none
        ? `AutoSpy ${s.businessDate}: competitors not checked`
        : s.quality !== "complete"
            ? `AutoSpy ${s.businessDate}: partial check, ${behind.length} vehicle${behind.length === 1 ? "" : "s"} priced above a competitor`
            : `AutoSpy ${s.businessDate}: ${behind.length} vehicle${behind.length === 1 ? "" : "s"} priced above a competitor`;
    const lines: string[] = [`AutoSpy morning report for ${s.businessDate} (${s.timezone}).`, ""];
    lines.push(none
        ? `No selected competitor was checked today (0 of ${competitorIds.length}). Nothing below is a market comparison for today.`
        : `Checked ${checkedIds.length} of ${competitorIds.length} selected competitors.${s.quality === "complete" ? "" : " Results are incomplete."}`);
    if (notChecked.length)
        lines.push(`Not checked: ${notChecked.map(labelFor).join(", ")}.`);
    if (issues.length)
        lines.push(`Why: ${[...new Set(issues)].map((i) => i.replace(/[:_]/g, " ")).join("; ")}.`);
    if (stale)
        lines.push("Competitor prices are not from today. No position below is labeled current.");
    if (!none) {
        lines.push("", "Market position");
        lines.push(`- ${s.vins.length} of your new vehicles in today's snapshot; ${compared.length} had a comparable competitor offer.`);
        lines.push(`- ${behind.length} priced above the lowest comparable competitor offer.`);
        for (const v of behind.sort((a, b) => (a.priceAdvantageCents as number) - (b.priceAdvantageCents as number)).slice(0, 10)) {
            lines.push(`  ${v.stock ?? v.vin.slice(-8)} ${v.model ?? ""} ${v.trim ?? ""}: ${money(v.priceAdvantageCents as number)} above the lowest comparable offer.`.replace(/\s+:/, ":"));
        }
        if (opportunities.length)
            lines.push(`- ${opportunities.length} vehicle${opportunities.length === 1 ? "" : "s"} where the pricing policy suggests review, about ${money(opportunityCents)} in total. Nothing is repriced automatically.`);
    }
    lines.push("", "Staff only. Prices are what each dealer advertised; comparable prices add known mandatory charges.");
    return {
        snapshotId: s.snapshotId,
        businessDate: s.businessDate,
        subject,
        text: lines.join("\n"),
        facts: { quality: s.quality, checked: checkedIds.length, selected: competitorIds.length, notChecked, vehicles: s.vins.length, compared: compared.length, behind: behind.length, opportunities: opportunities.length, opportunityCents, stale },
    };
}
