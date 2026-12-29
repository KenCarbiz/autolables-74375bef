import { useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { dollars, formatMoney, type VehiclePosition } from "@/lib/autospyNational/engine";
import { FEATURES, positionByStock } from "@/lib/autospyNational/fixture";
import { STATE_LABEL, policyCheck, type Action, type Actor, type DecisionState } from "@/lib/autospyNational/decisions";
import { DealerShell, PageTitle } from "@/components/autospyNational/Shell";
import { Btn, Card, CardHeader, Icon, Kpi, KV, Money, Notice, Segmented, VehicleArt, fmtTime } from "@/components/autospyNational/ui";
import { ACTORS, ERROR_TEXT, actorName, store, useDecisions, type Entry } from "./decisionStore";
import { usePreview } from "./data";
import { M_FOCUS, MButton, MCard, MStack, useIsMobile } from "@/components/autospyNational/mobile";
import { MCarCard, MFacts, MInfo, MLinkList, MStats, MTitle, MToggle } from "@/components/autospyNational/mobileDealer";
import { DemoFooter, Tinted, VehicleHero } from "./VinScreens";
import closeIcon from "@/assets/autospyNational/icons/close_navy.svg?url";

const STATE_TONE: Record<DecisionState, string> = {
  recommended: "bg-[#EEF0F3] text-[#344054]",
  submitted: "bg-[#E4EDF7] text-[#2C5A88]",
  approved: "bg-[#E6F4F2] text-[#004D45]",
  assigned: "bg-[#E6F4F2] text-[#004D45]",
  completed: "bg-[#FDF6E7] text-[#5C4210]",
  verified: "bg-[#E3F2EA] text-[#17603F]",
  held: "bg-[#EEF0F3] text-[#344054]",
  rejected: "bg-[#F8E1E6] text-[#8A1A2E]",
  exception: "bg-[#F8E1E6] text-[#8A1A2E]",
};

function StateChip({ s }: { s: DecisionState }) {
  return <span className={`inline-flex whitespace-nowrap rounded-md px-2.5 py-1 text-[14px] font-bold ${STATE_TONE[s]}`}>{STATE_LABEL[s]}</span>;
}

type ViewAs = "manager" | "analyst" | "sales1";
function useViewAs() {
  const { params } = usePreview();
  const v = (params.get("as") as ViewAs) || "manager";
  return { viewAs: v, actor: ACTORS[v] as Actor };
}

function ViewAsSwitch() {
  const { viewAs } = useViewAs();
  const nav = useNavigate();
  const { params } = usePreview();
  return (
    <Segmented
      label="Preview as role"
      value={viewAs}
      onChange={(v) => {
        const n = new URLSearchParams(params);
        if (v === "manager") n.delete("as");
        else n.set("as", v);
        nav({ search: n.toString() }, { replace: true });
      }}
      options={[
        { value: "manager", label: "Manager" },
        { value: "analyst", label: "Analyst" },
        { value: "sales1", label: "Specialist" },
      ]}
    />
  );
}

function useEntry() {
  const { id = "" } = useParams();
  const { entries, revision } = useDecisions();
  return { entry: entries.find((e) => e.decision.stock === id) ?? null, revision };
}

const KIND_LABEL = { raise: "Raise (protect gross)", lower: "Review lower", hold: "Hold" };

export function DecisionsHome() {
  const { entries } = useDecisions();
  const { keep } = usePreview();
  const [filter, setFilter] = useState<"open" | "all">("open");
  const list = entries.filter((e) => filter === "all" || !["verified", "rejected"].includes(e.decision.state));
  const counts = (s: DecisionState[]) => entries.filter((e) => s.includes(e.decision.state)).length;
  return (
    <DealerShell title="Decisions">
      <PageTitle
        title="Decisions"
        sub="Deterministic policy recommendations. Nothing here writes a price."
        right={
          <div className="flex flex-wrap gap-2">
            <Btn to={keep("/decisions/assignments")} icon="clipboard">
              Assignment queue
            </Btn>
            <Btn onClick={() => store.reset()} icon="refresh">
              Reset demo
            </Btn>
          </div>
        }
      />
      <div className="grid gap-3">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          {(
            [
              ["To decide", ["recommended", "submitted", "held"]],
              ["Approved", ["approved"]],
              ["Assigned", ["assigned"]],
              ["Completed (reported)", ["completed"]],
              ["Verified", ["verified"]],
            ] as [string, DecisionState[]][]
          ).map(([k, s]) => (
            <Card key={k} as="div" className="px-4 py-3">
              <div className="text-[15px] font-bold text-[#112535]">{k}</div>
              <div className="text-[40px] font-extrabold leading-[48px] tabular-nums text-[#112535]">{counts(s)}</div>
            </Card>
          ))}
        </div>
        <Card className="p-4">
          <CardHeader title="Recommendations" sub="Lifecycle: recommended, submitted, approved, assigned, completed, independently verified" right={<Segmented label="Filter" value={filter} onChange={setFilter} options={[{ value: "open", label: "Open" }, { value: "all", label: "All" }]} />} />
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-[16px]">
              <thead>
                <tr className="border-b border-[#D0D5DD] bg-[#F0F2F5] text-[15px] text-[#112535]">
                  <th className="py-2 font-semibold">Stock</th>
                  <th className="py-2 font-semibold">Action</th>
                  <th className="py-2 text-right font-semibold">Current</th>
                  <th className="py-2 text-right font-semibold">Proposed</th>
                  <th className="py-2 text-right font-semibold">Lowest competitor</th>
                  <th className="py-2 pl-4 font-semibold">State</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {list.map((e) => {
                  const d = e.decision;
                  const p = positionByStock(d.stock);
                  return (
                    <tr key={d.id} className="border-b border-[#EEF0F3]">
                      <td className="py-2 pl-2 text-[17px] font-bold text-[#112535]">
                        {d.stock}
                        <span className="block text-[12px] font-normal text-[#5B6676]">
                          {p?.vehicle.model} {p?.vehicle.trim}
                        </span>
                      </td>
                      <td className="py-2">{KIND_LABEL[e.kind]}</td>
                      <td className="py-2 text-right tabular-nums">{formatMoney(d.currentPrice)}</td>
                      <td className="py-2 text-right font-semibold tabular-nums">{formatMoney(d.approvedPrice ?? d.proposedPrice)}</td>
                      <td className="py-2 text-right tabular-nums">{formatMoney(d.competitorPrice)}</td>
                      <td className="py-2 pl-4">
                        <StateChip s={d.state} />
                      </td>
                      <td className="py-2 text-right">
                        <Link to={keep(["assigned", "completed", "verified", "exception"].includes(d.state) ? `/decisions/assignments/${d.stock}` : `/decisions/${d.stock}`)} aria-label={`Open ${d.stock}`} className="inline-flex h-11 w-11 items-center justify-center rounded-md hover:bg-[#F4F6F7]">
                          <Icon name="chevron" tone="muted" size={20} />
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </DealerShell>
  );
}

const HEADLINE = { raise: "Protect your gross", lower: "Review a lower price", hold: "Hold the price" };

function DecisionFrame({ entry, title, headline, children }: { entry: Entry | null; title: string; headline?: string; children: (e: Entry) => React.ReactNode }) {
  const { keep } = usePreview();
  if (!entry)
    return (
      <DealerShell title={title}>
        <PageTitle title="No recommendation" crumbs={[{ to: keep("/decisions"), label: "Decisions" }]} />
        <Notice tone="unavailable">Policy produced no recommendation for this vehicle in this snapshot.</Notice>
      </DealerShell>
    );
  return (
    <DealerShell title={`${entry.decision.stock} ${title}`}>
      <PageTitle
        title={headline ?? HEADLINE[entry.kind]}
        sub={`${title} · ${entry.decision.stock} · Synthetic example`}
        crumbs={[{ to: keep("/decisions"), label: "Decisions" }]}
        right={<ViewAsSwitch />}
      />
      {children(entry)}
    </DealerShell>
  );
}

function PriceCard({ label, value, tone = "plain" }: { label: string; value: number; tone?: "plain" | "gold" }) {
  return (
    <div className={`min-w-0 rounded-xl border px-4 py-3 ${tone === "gold" ? "border-[#E8C98F] bg-[#FDF6E7]" : "border-[#D0D5DD] bg-white"}`}>
      <div className="text-[15px] font-bold text-[#112535] lg:text-[17px]">{label}</div>
      <div className={`text-[34px] font-extrabold leading-[42px] tracking-tight tabular-nums lg:text-[44px] lg:leading-[52px] ${tone === "gold" ? "text-[#7A5713]" : "text-[#112535]"}`}>{formatMoney(value)}</div>
    </div>
  );
}

function PriceBars({ e, candidate }: { e: Entry; candidate: number }) {
  const d = e.decision;
  const step = dollars(500);
  const min = Math.floor((Math.min(d.currentPrice, candidate, d.competitorPrice) - dollars(500)) / step) * step;
  const max = Math.ceil((Math.max(d.currentPrice, candidate, d.competitorPrice) + dollars(100)) / step) * step;
  const x = (v: number) => ((v - min) / (max - min)) * 100;
  const rows = [
    { label: "Current price", value: d.currentPrice, color: "#112535" },
    { label: "Proposed price", value: candidate, color: "#8A6418" },
  ];
  return (
    <figure className="rounded-xl border border-[#D0D5DD] p-3">
      <figcaption className="sr-only">
        Price comparison: current {formatMoney(d.currentPrice)}, proposed {formatMoney(candidate)}, lowest qualifying competitor {formatMoney(d.competitorPrice)}
      </figcaption>
      <div className="grid grid-cols-[96px_minmax(0,1fr)] gap-x-3 md:grid-cols-[130px_minmax(0,1fr)]">
        <div className="grid content-start gap-2 pt-7">
          {rows.map((r) => (
            <span key={r.label} className="flex h-9 items-center text-[14px] font-bold text-[#112535] md:text-[16px]">
              {r.label}
            </span>
          ))}
        </div>
        <div aria-hidden="true">
          <div className="relative h-7">
            <span className="absolute -translate-x-full whitespace-nowrap pr-1 text-[14px] font-bold text-[#344054]" style={{ left: `${x(d.competitorPrice)}%` }}>
              Lowest competitor {formatMoney(d.competitorPrice)}
            </span>
          </div>
          <div className="relative grid gap-2">
            {rows.map((r) => (
              <div key={r.label} className="h-9">
                <div className="flex h-full items-center justify-end rounded-md px-2 text-[15px] font-bold tabular-nums text-white md:text-[17px]" style={{ width: `${x(r.value)}%`, background: r.color }}>
                  {formatMoney(r.value)}
                </div>
              </div>
            ))}
            <span className="absolute -top-1 bottom-0 border-l-2 border-dashed border-[#667085]" style={{ left: `${x(d.competitorPrice)}%` }} />
          </div>
          <div className="mt-1 flex justify-between border-t border-[#D0D5DD] pt-1 text-[13px] tabular-nums text-[#5B6676]">
            <span>{formatMoney(min)}</span>
            <span>{formatMoney((min + max) / 2)}</span>
            <span>{formatMoney(max)}</span>
          </div>
        </div>
      </div>
      <p className="mt-1 text-[12px] text-[#5B6676]">Axis starts at {formatMoney(min)}.</p>
    </figure>
  );
}

function Advantage({ e, candidate, children }: { e: Entry; candidate: number; children?: React.ReactNode }) {
  const gap = e.decision.competitorPrice - candidate;
  return (
    <div className={`flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 ${gap > 0 ? "bg-[#E3F2EA] text-[#17603F]" : "bg-[#F8E1E6] text-[#8A1A2E]"}`}>
      <Icon name={gap > 0 ? "check-circle" : "alert"} tone={gap > 0 ? "green" : "red"} size={34} />
      <div className="min-w-0 flex-1 text-[18px] font-extrabold lg:text-[20px]">
        {gap > 0 ? `Still ${formatMoney(gap)} below the lowest comparable competitor.` : gap < 0 ? `${formatMoney(-gap)} above the lowest comparable competitor.` : "Matches the lowest comparable competitor."}
      </div>
      {children}
    </div>
  );
}

function EvidencePanel({ e, p }: { e: Entry; p: VehiclePosition }) {
  const { keep } = usePreview();
  const offers = [...p.qualifying].sort((a, b) => (a.comparable ?? 0) - (b.comparable ?? 0));
  const leader = offers[0] ?? null;
  const mark = (s: string) => (
    <span className="inline-flex flex-col items-center text-[11px] leading-4 text-[#344054]">
      <Icon name={s === "included" ? "check-circle" : s === "absent" ? "minus" : "unknown"} tone={s === "included" ? "green" : s === "absent" ? "muted" : "blue"} size={22} />
      {s === "included" ? "Yes" : s === "absent" ? "No" : "Unknown"}
    </span>
  );
  return (
    <div className="grid content-start gap-3">
      <Card className="p-4">
        <CardHeader title={`Source evidence (${offers.length})`} level={3} />
        <ul className="mt-2 grid gap-2">
          {offers.slice(0, 3).map((o, i) => (
            <li key={o.obs.id}>
              <Link to={keep(`/inventory/${p.vehicle.stock}/evidence/${o.obs.id}`)} className={`flex min-h-[56px] items-center gap-3 rounded-lg border px-3 py-2 ${i === 0 ? "border-[#006B60] bg-[#E6F4F2]" : "border-[#D0D5DD] hover:bg-[#F4F6F7]"}`}>
                <Icon name="document" tone="teal" size={28} />
                <span className="min-w-0 flex-1">
                  {i === 0 && <span className="block text-[12px] font-bold text-[#004D45]">Lowest comparable offer</span>}
                  <span className="block text-[18px] font-bold text-[#112535]">{o.dealer.name}</span>
                  <span className="block text-[18px] font-extrabold tabular-nums text-[#112535]">{formatMoney(o.comparable)}</span>
                </span>
                <Icon name="chevron" tone="muted" size={20} />
              </Link>
            </li>
          ))}
        </ul>
        <Btn variant="ghost" className="mt-2 w-full" to={keep(`/inventory/${p.vehicle.stock}/price`)}>
          View all {offers.length} compared dealers
        </Btn>
      </Card>
      <Card className="p-4">
        <CardHeader title="VIN comparison" sub={leader ? `Against ${leader.dealer.name}` : "No qualifying competitor"} level={3} />
        <table className="mt-2 w-full text-left text-[14px]">
          <thead>
            <tr className="bg-[#F0F2F5] text-[13px] text-[#112535]">
              <th className="py-2 pl-2 font-bold">Equipment</th>
              <th className="py-2 text-center font-bold">Ours</th>
              <th className="py-2 text-center font-bold">Competitor</th>
            </tr>
          </thead>
          <tbody>
            {FEATURES.map((f) => (
              <tr key={f.key} className="border-b border-[#EEF0F3]">
                <td className="py-1.5 pl-2 font-semibold text-[#112535]">{f.label}</td>
                <td className="py-1.5 text-center">{mark(p.vehicle.equipment[f.key] ?? "unknown")}</td>
                <td className="py-1.5 text-center">{mark(leader?.obs.equipment[f.key] ?? "unknown")}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <Btn variant="ghost" className="mt-2 w-full" to={keep(`/inventory/${p.vehicle.stock}/equipment`)}>
          View equipment details
        </Btn>
      </Card>
    </div>
  );
}

const FRAME = "grid gap-3 xl:grid-cols-[minmax(0,1fr)_360px]";

type Ask = "modify" | "hold" | "reject";

const ASK_LABEL: Record<Ask, string> = { modify: "Modify", hold: "Hold", reject: "Reject" };

const PANEL = "min-w-0 rounded-xl border border-[#D0D5DD] bg-white";

type Decision = Entry["decision"];

function runDecision(d: Decision, revision: number, actor: Actor, action: Action) {
  const problem =
    d.snapshotRevision !== revision
      ? "stale_revision"
      : (action.kind === "modify" || action.kind === "hold" || action.kind === "reject") && !action.reason.trim()
        ? "reason_required"
        : action.kind === "approve"
          ? policyCheck(d, d.proposedPrice)
          : action.kind === "modify"
            ? policyCheck(d, action.price)
            : null;
  if (problem) return problem;
  if (d.state === "recommended") store.act(d.stock, actor, { kind: "submit" });
  store.act(d.stock, actor, action);
  return null;
}

const lockedReason = (d: Decision, actor: Actor) =>
  actor.role !== "manager"
    ? `Only a manager can decide. Viewing as ${actor.name}.`
    : !["recommended", "submitted", "held"].includes(d.state)
      ? `Already ${STATE_LABEL[d.state].toLowerCase()}. No further decision here.`
      : null;

function DecisionCar({ d }: { d: Decision }) {
  const v = positionByStock(d.stock)!.vehicle;
  const name = `${v.model} ${v.trim} ${v.drivetrain}`;
  return <MCarCard art={v.art} year={`${v.modelYear} ${v.oem}`} name={name} sub={`Stock ${v.stock}`} label={name} />;
}

function MissingDecision({ title }: { title: string }) {
  const { keep } = usePreview();
  return (
    <DealerShell title={title}>
      <MTitle title="No recommendation" />
      <MStack>
        <MInfo>Policy produced no recommendation for this vehicle in this snapshot.</MInfo>
        <MButton variant="secondary" to={keep("/decisions")}>
          Back to decisions
        </MButton>
      </MStack>
    </DealerShell>
  );
}

function PhoneDecisionForm({ e, kinds, onDone }: { e: Entry; kinds: Ask[]; onDone: () => void }) {
  const { revision } = useEntry();
  const { actor } = useViewAs();
  const d = e.decision;
  const [kind, setKind] = useState<Ask>(kinds[0]);
  const [reason, setReason] = useState("");
  const [price, setPrice] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const confirm = () => {
    const result = runDecision(d, revision, actor, kind === "modify" ? { kind, revision, price: price ? dollars(Number(price)) : d.proposedPrice, reason } : { kind, reason });
    setProblem(result);
    if (!result) onDone();
  };
  return (
    <MCard className="p-3">
      <div role="group" aria-label={`${ASK_LABEL[kind]} recommendation`} className="grid gap-3">
        {kinds.length > 1 && <MToggle label="Decision" value={kind} onChange={setKind} options={kinds.map((k) => ({ value: k, label: ASK_LABEL[k] }))} />}
        <label className="text-[13px] font-semibold text-[#112535]">
          Reason (required)
          <input autoFocus value={reason} onChange={(ev) => setReason(ev.target.value)} className="mt-1 block min-h-[44px] w-full rounded-lg border border-[#D4D9E0] px-3 text-[16px] font-normal" />
        </label>
        {kind === "modify" && (
          <label className="text-[13px] font-semibold text-[#112535]">
            Modified price
            <input inputMode="numeric" value={price} onChange={(ev) => setPrice(ev.target.value.replace(/[^0-9]/g, ""))} placeholder={String(d.proposedPrice / 100)} className="mt-1 block min-h-[44px] w-full rounded-lg border border-[#D4D9E0] px-3 text-[16px] font-normal" />
          </label>
        )}
        {problem && (
          <p role="alert" className="text-[13px] font-semibold text-[#8A1A2E]">
            {ERROR_TEXT[problem] ?? problem}
          </p>
        )}
        <MButton onClick={confirm}>Confirm {ASK_LABEL[kind].toLowerCase()}</MButton>
        <MButton variant="secondary" onClick={onDone}>
          Cancel
        </MButton>
      </div>
    </MCard>
  );
}

function PhoneStatus({ e }: { e: Entry }) {
  const { revision } = useEntry();
  const d = e.decision;
  return (
    <>
      {d.state !== "recommended" && d.state !== "submitted" && (
        <MCard className="flex items-center justify-between px-3 py-2">
          <span role="status" className="text-[13px] text-[#5B6676]">
            Decision status{d.approvedPrice !== null && d.state !== "rejected" ? ` · ${formatMoney(d.approvedPrice)}` : ""}
          </span>
          <StateChip s={d.state} />
        </MCard>
      )}
      {d.snapshotRevision !== revision && (
        <>
          <MInfo tone="warn">{ERROR_TEXT.stale_revision}</MInfo>
          <MButton variant="secondary" onClick={() => store.reloadRevision()}>
            Reload recommendation
          </MButton>
        </>
      )}
      {e.error && <MInfo tone="warn">{ERROR_TEXT[e.error] ?? e.error}</MInfo>}
    </>
  );
}

const PHONE_LINK = `inline-flex min-h-[44px] min-w-[44px] items-center justify-center px-2 text-[13px] font-semibold text-[#006B60] ${M_FOCUS}`;

function LadderChart({ d }: { d: Entry["decision"] }) {
  const items = [
    { label: "Current price", value: d.currentPrice, x: 17.75, w: 176, h: 73, dot: "#5A6B82", box: "border-[#D0D5DD] bg-white", text: "text-[#0E1C2B]" },
    { label: "Proposed price", value: d.proposedPrice, x: 50, w: 189, h: 79, dot: "#9A6A00", box: "border-[#E8C171] bg-[#FDF3DC]", text: "text-[#9A6A00]" },
    { label: "Lowest competitor price", value: d.competitorPrice, x: 82, w: 195, h: 88, dot: "#5A6B82", box: "border-[#D0D5DD] bg-white", text: "text-[#0E1C2B]" },
  ];
  const levels = [...new Set(items.map((i) => i.value))].sort((a, b) => a - b);
  const y = (v: number) => [242, 190.5, 119.5][levels.indexOf(v)];
  const [a, b, c] = items.map((i) => y(i.value));
  return (
    <figure className="mt-3 xl:mt-0">
      <figcaption className="sr-only">
        Price comparison: current {formatMoney(d.currentPrice)}, proposed {formatMoney(d.proposedPrice)}, lowest qualifying competitor {formatMoney(d.competitorPrice)}
      </figcaption>
      <div className="relative hidden h-[262px] md:block" aria-hidden="true">
        <svg viewBox="0 0 600 262" preserveAspectRatio="none" className="absolute inset-0 h-full w-full" fill="none">
          <path d={`M106.5 ${a}H208V${b}H402.5V${c}H491.5`} stroke="#5A6B82" strokeWidth="4.5" vectorEffect="non-scaling-stroke" />
        </svg>
        {items.map((i) => (
          <div key={i.label}>
            <span className="absolute h-[18px] w-[18px] -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ left: `${i.x}%`, top: y(i.value), background: i.dot }} />
            <div className={`absolute -translate-x-1/2 rounded-lg border text-center ${i.box}`} style={{ left: `${i.x}%`, top: y(i.value) - 23 - i.h, width: i.w, height: i.h }}>
              <div className="flex h-full flex-col items-center justify-center px-2">
                <span className="text-[16px] font-bold leading-[19px] tracking-[-0.02em]">{i.label}</span>
                <span className={`mt-1 text-[29px] font-extrabold leading-9 tracking-[-0.02em] tabular-nums ${i.text}`}>{formatMoney(i.value)}</span>
              </div>
            </div>
          </div>
        ))}
      </div>
      <dl className="md:hidden">
        {items.map((i) => (
          <KV key={i.label} k={i.label} v={formatMoney(i.value)} />
        ))}
      </dl>
    </figure>
  );
}

export function Recommendation() {
  const { entry, revision } = useEntry();
  const { keep, snapshot } = usePreview();
  const { actor } = useViewAs();
  const [ask, setAsk] = useState<Ask | null>(null);
  const [reason, setReason] = useState("");
  const [price, setPrice] = useState("");
  const [blocked, setBlocked] = useState<string | null>(null);
  const isMobile = useIsMobile();
  const [deciding, setDeciding] = useState(false);
  if (!entry && isMobile) return <MissingDecision title="Pricing Recommendation" />;
  if (!entry)
    return (
      <DecisionFrame entry={null} title="Pricing Recommendation">
        {() => null}
      </DecisionFrame>
    );
  const e = entry;
  const d = e.decision;
  const p = positionByStock(d.stock)!;
  const v = p.vehicle;
  const delta = d.proposedPrice - d.currentPrice;
  const kept = d.competitorPrice - d.proposedPrice;
  const locked =
    actor.role !== "manager"
      ? `Only a manager can decide. Viewing as ${actor.name}.`
      : !["recommended", "submitted", "held"].includes(d.state)
        ? `Already ${STATE_LABEL[d.state].toLowerCase()}. No further decision here.`
        : null;
  const decide = (action: Action) => {
    const problem =
      d.snapshotRevision !== revision
        ? "stale_revision"
        : (action.kind === "modify" || action.kind === "hold" || action.kind === "reject") && !action.reason.trim()
          ? "reason_required"
          : action.kind === "approve"
            ? policyCheck(d, d.proposedPrice)
            : action.kind === "modify"
              ? policyCheck(d, action.price)
              : null;
    setBlocked(problem);
    if (problem) return;
    if (d.state === "recommended") store.act(d.stock, actor, { kind: "submit" });
    store.act(d.stock, actor, action);
    setAsk(null);
    setReason("");
    setPrice("");
  };
  const open = (next: Ask) => {
    setBlocked(null);
    setAsk(ask === next ? null : next);
  };
  const confirm = () => {
    if (ask === "modify") decide({ kind: "modify", revision, price: price ? dollars(Number(price)) : d.proposedPrice, reason });
    else if (ask) decide({ kind: ask, reason });
  };
  const problem = blocked ?? e.error;
  const chip = e.kind === "raise" ? "Gross-retention review" : KIND_LABEL[e.kind];
  const headline =
    e.kind === "raise"
      ? `Recommendation: raise price by ${formatMoney(delta)} while remaining ${formatMoney(kept)} below the next-lowest qualifying competitor.`
      : e.kind === "lower"
        ? `Recommendation: review a price of ${formatMoney(d.proposedPrice)}. ${e.reason}`
        : e.reason;
  const signedTone = (n: number) => (n > 0 ? "text-[#0B7A45]" : n < 0 ? "text-[#8A1A2E]" : "text-[#0E1C2B]");
  const tiles = [
    { label: "Current price", value: formatMoney(d.currentPrice), tone: "" },
    { label: "Proposed price", value: formatMoney(d.proposedPrice), tone: "text-[#9A6A00]" },
    { label: "Lowest qualifying competitor", value: formatMoney(d.competitorPrice), tone: "" },
    { label: "Potential gross effect", value: formatMoney(delta, { signed: true }), tone: signedTone(delta) },
    { label: "Remaining advantage", value: formatMoney(kept, { signed: true }), tone: signedTone(kept) },
  ];
  const actionBtn = "inline-flex h-[60px] items-center justify-center gap-4 rounded-[10px] border-2 text-[22px] font-extrabold tracking-[-0.01em] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2FB8A6] disabled:cursor-not-allowed disabled:opacity-50";
  const link = "inline-flex min-h-[44px] items-center rounded-md px-2.5 text-[14px] font-semibold text-[#006B60] underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2FB8A6]";
  const why = locked ? "why-locked" : undefined;
  if (isMobile)
    return (
      <DealerShell title="Pricing Recommendation">
        <MTitle title="Pricing recommendation" sub={`Stock ${d.stock} · proposal only`} />
        <MStack>
          <DecisionCar d={d} />
          <MStats
            items={[
              { label: "Current price", value: formatMoney(d.currentPrice), sub: "Advertised" },
              { label: "Proposed price", value: formatMoney(d.proposedPrice), sub: delta > 0 ? `Increase ${formatMoney(delta)}` : delta < 0 ? `Decrease ${formatMoney(-delta)}` : "No change", valueClass: "text-[#006B60]" },
              { label: "Potential gross", value: formatMoney(delta, { signed: true }), sub: "Per sale, estimated", valueClass: "text-[#8A6418]" },
              { label: "Remaining edge", value: formatMoney(kept), sub: kept >= 0 ? "Below competitor" : "Above competitor", valueClass: kept >= 0 ? "text-[#006B60]" : "text-[#B4233C]" },
            ]}
          />
          <MInfo tone="success">Lowest qualifying competitor: {formatMoney(d.competitorPrice)}. Review pricing policy and costs before approval.</MInfo>
          <PhoneStatus e={e} />
          <MButton to={keep(`/decisions/${d.stock}/review`)}>Review recommendation</MButton>
          {deciding && !locked ? (
            <PhoneDecisionForm e={e} kinds={["hold", "reject"]} onDone={() => setDeciding(false)} />
          ) : (
            <MButton variant="secondary" disabled={!!locked} onClick={() => setDeciding(true)}>
              Hold or reject
            </MButton>
          )}
          {locked && <p className="text-center text-[12.5px] text-[#5B6676]">{locked}</p>}
          <nav aria-label="Recommendation views" className="flex justify-center gap-4">
            <Link to={keep(`/decisions/${d.stock}/simulator`)} className={PHONE_LINK}>
              Simulator
            </Link>
            <Link to={keep(`/inventory/${d.stock}/price`)} className={PHONE_LINK}>
              Evidence
            </Link>
          </nav>
        </MStack>
      </DealerShell>
    );
  return (
    <DealerShell title="Pricing Recommendation">
      <PageTitle title="Pricing Recommendation" />
      <div className="text-[#0E1C2B] xl:-ml-1 xl:-mr-2 xl:pt-2">
        <section aria-label="Vehicle and prices" className={`${PANEL} flex flex-col gap-3 py-2 xl:h-[186px] xl:flex-row xl:items-center xl:gap-0 xl:py-0`}>
          <div className="flex items-center xl:w-[38.6%] xl:shrink-0">
            <VehicleArt art={v.art} size="desktop" label={`${v.model} ${v.trim}`} className="ml-5 w-[15.4vw] min-w-[130px] max-w-[222px] shrink [&>img]:scale-[1.75]" />
            <span aria-hidden="true" className="ml-[5px] h-[150px] w-px shrink-0 bg-[#D0D5DD]" />
            <div className="min-w-0 pl-[14px]">
              <div className="text-[27px] font-extrabold leading-8 tracking-[-0.01em]">{v.stock}</div>
              <div className="whitespace-nowrap text-[19px] font-medium leading-[23px] tracking-[-0.02em]">
                {v.modelYear} {v.oem}
                <br />
                {v.model} {v.trim} {v.drivetrain}
              </div>
              <div className="mt-2 text-[19px] font-medium leading-6 tracking-[-0.01em] text-[#2F4A6B]">MSRP {formatMoney(v.msrp)}</div>
              <span className="mt-[9px] inline-flex min-h-[30px] items-center whitespace-nowrap rounded-lg border border-[#EFCB77] bg-[#FBE4A8] px-2.5 text-[15px] font-bold tracking-[-0.02em] text-[#4A3400]">{chip}</span>
            </div>
          </div>
          <dl className="grid min-w-0 flex-1 grid-cols-2 gap-[10px] px-2.5 md:grid-cols-5 xl:h-[147px] xl:pl-0">
            {tiles.map((t) => (
              <div key={t.label} className="flex min-h-[120px] min-w-0 flex-col rounded-lg border border-[#D0D5DD] pb-[10px] pt-[15px]">
                <dt className="pl-[17px] pr-2 text-[16px] font-bold leading-[18px] tracking-[-0.01em]">
                  <span className="block max-w-[92px]">{t.label}</span>
                </dt>
                <dd className={`mt-auto whitespace-nowrap pb-2 text-center text-[clamp(22px,2.1vw,30px)] font-extrabold leading-10 tracking-[-0.025em] tabular-nums ${t.tone}`}>{t.value}</dd>
              </div>
            ))}
          </dl>
        </section>
        <div className="mt-[23px] grid gap-[17px] xl:h-[388px] xl:grid-cols-[600fr_580fr]">
          <section className={`${PANEL} pt-[13px]`}>
            <div className="px-[18px]">
              <h2 className="text-[28px] font-extrabold leading-[38px] tracking-[-0.025em] lg:text-[31px]">Price ladder</h2>
              <p className="text-[17px] leading-6 tracking-[-0.01em] text-[#2F4A6B] lg:text-[18px]">Current, proposed, and lowest competitor price</p>
            </div>
            <div className="max-md:px-4 max-md:pb-3 xl:pt-[24px]">
              <LadderChart d={d} />
            </div>
          </section>
          <section className={`${PANEL} px-4 pt-[13px]`}>
            <div className="flex flex-wrap items-center justify-between gap-2 pl-1.5">
              <h2 className="text-[26px] font-extrabold leading-[38px] tracking-[-0.025em] lg:text-[30px]">Recommendation rationale</h2>
              <StateChip s={d.state} />
            </div>
            <div className="mt-[9px] flex items-center gap-5 rounded-lg border border-[#BFE0CE] bg-[#E3F4EC] py-3 pl-[22px] pr-2 xl:h-[107px]">
              <Icon name="target" tone="teal" size={48} />
              <p className="text-[19px] font-extrabold leading-[27px] tracking-[-0.02em] lg:text-[21px]">{headline}</p>
            </div>
            <h3 className="mt-[14px] pl-2.5 text-[21px] font-extrabold leading-7 lg:text-[22px]">Evidence</h3>
            <ul className="mt-0.5 pb-2">
              {[`${p.qualifying.length} of ${snapshot.sourceCoverage.approved} approved competitors`, "Comparable price mode", "Shared synthetic snapshot", "No production write"].map((text) => (
                <li key={text} className="flex h-[38.5px] items-stretch gap-[18px] pl-[14px]">
                  <span className="my-auto inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded border-2 border-[#0B7A45]">
                    <Icon name="check" tone="teal" size={16} />
                  </span>
                  <span className="flex flex-1 items-center border-b border-[#DDE1E6] text-[18px] tracking-[-0.015em]">{text}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
        <div className="relative mt-[28px]">
          {ask && !locked && (
            <div role="group" aria-label={`${ASK_LABEL[ask]} recommendation`} className="mb-2 flex flex-wrap items-end gap-3 rounded-xl border border-[#D0D5DD] bg-white p-3 shadow-lg xl:absolute xl:bottom-full xl:right-0 xl:w-[760px]">
              <label className="min-w-[220px] flex-1 text-[14px] font-semibold">
                Reason (required)
                <input autoFocus value={reason} onChange={(ev) => setReason(ev.target.value)} className="mt-1 block min-h-[44px] w-full rounded-lg border border-[#D0D5DD] px-3 text-[15px] font-normal" />
              </label>
              {ask === "modify" && (
                <label className="text-[14px] font-semibold">
                  Modified price
                  <input inputMode="numeric" value={price} onChange={(ev) => setPrice(ev.target.value.replace(/[^0-9]/g, ""))} placeholder={String(d.proposedPrice / 100)} className="mt-1 block min-h-[44px] w-36 rounded-lg border border-[#D0D5DD] px-3 text-[15px] font-normal" />
                </label>
              )}
              <Btn variant="primary" icon="check" onClick={confirm}>
                Confirm {ASK_LABEL[ask].toLowerCase()}
              </Btn>
              <Btn onClick={() => setAsk(null)}>Cancel</Btn>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 px-0.5 md:grid-cols-[303fr_284fr_283fr_283fr]">
            <button type="button" disabled={!!locked} aria-describedby={why} onClick={() => (setAsk(null), decide({ kind: "approve", revision }))} className={`${actionBtn} border-[#056246] bg-[#056246] text-white`}>
              <Icon name="check" tone="white" size={34} />
              Approve
            </button>
            <button type="button" disabled={!!locked} aria-describedby={why} aria-expanded={ask === "modify"} onClick={() => open("modify")} className={`${actionBtn} border-[#B6BFCA] bg-white`}>
              <Icon name="edit" tone="navy" size={32} />
              Modify
            </button>
            <button type="button" disabled={!!locked} aria-describedby={why} aria-expanded={ask === "hold"} onClick={() => open("hold")} className={`${actionBtn} border-[#B6BFCA] bg-white`}>
              <Icon name="pause" tone="navy" size={32} />
              Hold
            </button>
            <button type="button" disabled={!!locked} aria-describedby={why} aria-expanded={ask === "reject"} onClick={() => open("reject")} className={`${actionBtn} border-[#D92D3A] bg-[#FDF1F2] text-[#C0101F]`}>
              <Tinted url={closeIcon} color="#C0101F" size={34} />
              Reject
            </button>
          </div>
        </div>
        <div role="note" className="mt-4 flex min-h-[44px] flex-wrap items-center gap-x-3 rounded-lg border border-[#D0D5DD] bg-[#EEF1F5] px-[18px] py-1.5">
          <Icon name="info" tone="navy" size={26} />
          <p className="min-w-0 flex-1 text-[15px] leading-6 tracking-[-0.01em] lg:text-[17px]">
            Proposal only. Current price remains {formatMoney(d.currentPrice)} until separately approved and implemented.
          </p>
          <p role="status" className="text-[13px] font-semibold text-[#344054]">
            {problem ? (
              <span className="text-[#8A1A2E]">{ERROR_TEXT[problem] ?? problem}</span>
            ) : locked ? (
              <span id="why-locked">{locked}</span>
            ) : d.state === "recommended" ? (
              "A decision here also records the submission."
            ) : null}
          </p>
          {d.snapshotRevision !== revision && (
            <Btn variant="ghost" onClick={() => (setBlocked(null), store.reloadRevision())}>
              Reload recommendation
            </Btn>
          )}
        </div>
        <DemoFooter className="mt-[9px] xl:-mb-2 xl:h-11">
          <div className="flex flex-wrap items-center justify-end gap-x-1">
            <Link to={keep(`/decisions/${d.stock}/simulator`)} className={link}>
              Simulator
            </Link>
            <Link to={keep(`/inventory/${d.stock}/price`)} className={link}>
              Evidence
            </Link>
            <Link to={keep(`/decisions/${d.stock}/review`)} className={link}>
              Manager review
            </Link>
            {d.state === "recommended" && actor.role !== "salesperson" && (
              <button type="button" className={link} onClick={() => store.act(d.stock, actor, { kind: "submit" })}>
                Submit for review
              </button>
            )}
            <ViewAsSwitch />
          </div>
        </DemoFooter>
      </div>
    </DealerShell>
  );
}

export function Simulator() {
  const { entry } = useEntry();
  const { keep } = usePreview();
  const [val, setVal] = useState<number | null>(null);
  const [saved, setSaved] = useState(false);
  const isMobile = useIsMobile();
  if (isMobile) {
    if (!entry) return <MissingDecision title="Gross-retention simulator" />;
    const d = entry.decision;
    const step = dollars(50);
    const span = entry.kind === "raise" ? [0, dollars(1000)] : [-dollars(1500), dollars(500)];
    const inc = (val ?? d.proposedPrice) - d.currentPrice;
    const cand = d.currentPrice + inc;
    const at = ((Math.min(Math.max(inc, span[0]), span[1]) - span[0]) / (span[1] - span[0])) * 100;
    const breach = policyCheck(d, cand);
    const open = ["recommended", "held"].includes(d.state);
    const remaining = d.competitorPrice - cand;
    return (
      <DealerShell title="Gross-retention simulator">
        <MTitle title="Gross-retention simulator" sub={`Stock ${d.stock} · no production price change`} />
        <MStack>
          <DecisionCar d={d} />
          <MCard className="h-[188px] px-[13px] pt-3">
            <label htmlFor="sim-m" className="block text-[13.3px] leading-4 text-[#5B6676]">
              Proposed price {inc < 0 ? "decrease" : "increase"}
            </label>
            <p className="mt-2.5 text-[33px] font-bold leading-10 tabular-nums text-[#8A6418]">{formatMoney(inc, { signed: true })}</p>
            <div className="relative mt-1.5 h-11">
              <input
                id="sim-m"
                type="range"
                min={span[0]}
                max={span[1]}
                step={step}
                value={inc}
                onChange={(ev) => {
                  setVal(d.currentPrice + Number(ev.target.value));
                  setSaved(false);
                }}
                aria-valuetext={formatMoney(cand)}
                className="peer absolute inset-0 z-10 h-11 w-full cursor-pointer opacity-0"
              />
              <span aria-hidden="true" className="absolute inset-x-0 top-[18px] h-2 rounded-full bg-[#E4E7EC]">
                <span className="absolute inset-y-0 left-0 rounded-full bg-[#006B60]" style={{ width: `${at}%` }} />
              </span>
              <span aria-hidden="true" className="absolute top-[13px] h-[18px] w-[18px] -translate-x-1/2 rounded-full bg-[#006B60] peer-focus-visible:ring-4 peer-focus-visible:ring-[#2FB8A6]" style={{ left: `${at}%` }} />
            </div>
            <div className="-mt-1 flex justify-between text-[11.5px] leading-4 text-[#5B6676]">
              <span>{formatMoney(span[0], { signed: span[0] !== 0 })}</span>
              <span>{formatMoney(span[1], { signed: true })}</span>
            </div>
            <p className="mt-[17px] text-[11.5px] leading-4 text-[#5B6676]">Illustrative slider range</p>
          </MCard>
          <MFacts
            label="Proposal effect"
            rows={[
              { k: "Proposed price", v: formatMoney(cand) },
              { k: "Potential gross effect", v: formatMoney(inc, { signed: true }), vClass: "text-[#8A6418]" },
              { k: "Remaining advantage", v: formatMoney(remaining), vClass: remaining > 0 ? "text-[#006B60]" : "text-[#B4233C]" },
            ]}
          />
          <MInfo>Assumes unchanged vehicle cost and transaction terms. Policy approval required.</MInfo>
          {breach && <MInfo tone="warn">Out of policy: {ERROR_TEXT[breach]}</MInfo>}
          {saved && <MInfo tone="success">Recommendation saved at {formatMoney(cand)}. The advertised price is still {formatMoney(d.currentPrice)}.</MInfo>}
          <MButton
            disabled={!!breach || !open}
            onClick={() => {
              store.saveDraft(d.stock, cand);
              setSaved(true);
            }}
          >
            Save proposal
          </MButton>
          {!open && <p className="text-center text-[12.5px] text-[#5B6676]">Already {STATE_LABEL[d.state].toLowerCase()}.</p>}
        </MStack>
      </DealerShell>
    );
  }
  return (
    <DecisionFrame entry={entry} title="Gross-retention simulator">
      {(e) => {
        const d = e.decision;
        const p = positionByStock(d.stock)!;
        const lo = Math.min(d.currentPrice, d.proposedPrice) - dollars(1500);
        const hi = d.competitorPrice + dollars(500);
        const cand = val ?? d.proposedPrice;
        const breach = policyCheck(d, cand);
        const delta = cand - d.currentPrice;
        return (
          <div className={FRAME}>
            <div className="grid content-start gap-3">
              <VehicleHero p={p} />
              <div className="grid gap-3 md:grid-cols-2">
                <PriceCard label="Current selling price" value={d.currentPrice} />
                <PriceCard label="Lowest comparable competitor" value={d.competitorPrice} />
              </div>
              <Card className="p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label htmlFor="sim" className="text-[18px] font-bold text-[#112535]">
                    Proposed price <span className="tabular-nums">{formatMoney(cand)}</span>
                  </label>
                  <span className="rounded-lg bg-[#F7EDD8] px-4 py-1 text-[28px] font-extrabold tabular-nums text-[#7A5713]">{formatMoney(delta, { signed: true })}</span>
                </div>
                <input
                  id="sim"
                  type="range"
                  min={lo}
                  max={hi}
                  step={5000}
                  value={cand}
                  onChange={(ev) => {
                    setVal(Number(ev.target.value));
                    setSaved(false);
                  }}
                  className="mt-2 h-11 w-full accent-[#006B60]"
                  aria-valuetext={formatMoney(cand)}
                />
                <div className="flex justify-between text-[14px] font-semibold tabular-nums text-[#344054]">
                  <span>{formatMoney(lo)}</span>
                  <span>{formatMoney(hi)}</span>
                </div>
              </Card>
              <PriceBars e={e} candidate={cand} />
              <div className="grid gap-3 md:grid-cols-2">
                <PriceCard label="Proposed selling price" value={cand} />
                <div className="rounded-xl border border-[#E8C98F] bg-[#FDF6E7] px-4 py-3">
                  <div className="text-[15px] font-bold text-[#112535] lg:text-[17px]">Potential gross effect</div>
                  <div className="text-[34px] font-extrabold leading-[42px] tracking-tight tabular-nums text-[#7A5713] lg:text-[44px] lg:leading-[52px]">{formatMoney(delta, { signed: true })}</div>
                  <div className="text-[13px] text-[#5B6676]">If sold, costs unchanged</div>
                </div>
              </div>
              <Advantage e={e} candidate={cand}>
                <div className="text-[14px] font-semibold">
                  Advantage remaining <span className="text-[20px] font-extrabold tabular-nums">{formatMoney(d.competitorPrice - cand, { signed: true })}</span>
                </div>
              </Advantage>
              {breach && <Notice tone="warn">Out of policy: {ERROR_TEXT[breach]}</Notice>}
              {saved && <Notice>Recommendation saved at {formatMoney(cand)}. The advertised price is still {formatMoney(d.currentPrice)}.</Notice>}
              <div className="flex flex-wrap items-start gap-2">
                <Btn
                  variant="primary"
                  icon="check"
                  className="min-h-[52px] min-w-[260px] text-[17px]"
                  disabled={!!breach || !["recommended", "held"].includes(d.state)}
                  disabledReason={breach ? "Fix the policy issue first" : !["recommended", "held"].includes(d.state) ? `Already ${STATE_LABEL[d.state].toLowerCase()}` : undefined}
                  onClick={() => {
                    store.saveDraft(d.stock, cand);
                    setSaved(true);
                  }}
                >
                  Save recommendation
                </Btn>
                <Btn onClick={() => (setVal(null), setSaved(false))} icon="refresh" className="min-h-[52px]">
                  Reset
                </Btn>
                <Btn to={keep(`/decisions/${d.stock}`)} icon="left" className="min-h-[52px]">
                  Back
                </Btn>
              </div>
              <Card className="p-4">
                <CardHeader title="Assumptions" level={3} />
                <ul className="mt-2 grid gap-1 text-[14px] text-[#344054]">
                  <li>Preview only. Moving the slider changes nothing until you save a recommendation.</li>
                  <li>Gross effect is conditional on the sale and unchanged costs; it is an estimate, never realized gross.</li>
                  <li>Gross floor {formatMoney(d.grossFloor)} (synthetic).</li>
                  <li>Per-vehicle limit $2,000. Raises must stay below the lowest qualifying competitor.</li>
                </ul>
              </Card>
            </div>
            <EvidencePanel e={e} p={p} />
          </div>
        );
      }}
    </DecisionFrame>
  );
}

export function Review() {
  const { entry, revision } = useEntry();
  const { actor } = useViewAs();
  const { keep } = usePreview();
  const [reason, setReason] = useState("");
  const [price, setPrice] = useState("");
  const isMobile = useIsMobile();
  if (isMobile) return entry ? <PhoneReview e={entry} /> : <MissingDecision title="Manager review" />;
  return (
    <DecisionFrame entry={entry} title="Manager review">
      {(e) => {
        const d = e.decision;
        const stale = d.snapshotRevision !== revision;
        const p = positionByStock(d.stock)!;
        return (
          <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
            <div className="grid content-start gap-3">
            <VehicleHero p={p} />
            <div className="grid gap-3 md:grid-cols-3">
              <PriceCard label="Current selling price" value={d.currentPrice} />
              <PriceCard label="Proposed selling price" value={d.proposedPrice} tone="gold" />
              <PriceCard label="Lowest competitor" value={d.competitorPrice} />
            </div>
            <Card className="p-4">
              <CardHeader title="Decide" sub={`Viewing as ${actor.name}. Approval records the decision only; it does not change the advertised price.`} right={<StateChip s={d.state} />} />
              {stale && (
                <Notice tone="warn">
                  A newer snapshot (rev {revision}) exists than this recommendation (rev {d.snapshotRevision}).{" "}
                  <button type="button" className="font-semibold underline" onClick={() => store.reloadRevision()}>
                    Reload recommendation
                  </button>
                </Notice>
              )}
              <div className="mt-3">
                <PriceBars e={e} candidate={d.proposedPrice} />
              </div>
              <label className="mt-3 block text-[14px] font-semibold" htmlFor="rsn">
                Reason (required to modify, hold or reject)
              </label>
              <textarea id="rsn" value={reason} onChange={(ev) => setReason(ev.target.value)} rows={2} className="mt-1 w-full rounded-lg border border-[#D0D5DD] p-2 text-[15px]" />
              <label className="mt-2 block text-[14px] font-semibold" htmlFor="mp">
                Modified price (optional)
              </label>
              <input id="mp" inputMode="numeric" value={price} onChange={(ev) => setPrice(ev.target.value.replace(/[^0-9]/g, ""))} placeholder={String(d.proposedPrice / 100)} className="mt-1 min-h-[44px] w-48 rounded-lg border border-[#D0D5DD] px-3 text-[15px]" />
              {e.error && <Notice tone="warn">{ERROR_TEXT[e.error] ?? e.error}</Notice>}
              <div className="mt-3 flex flex-wrap gap-2">
                <Btn className="min-h-[52px] flex-1 text-[17px]" variant="primary" icon="check" onClick={() => store.act(d.stock, actor, { kind: "approve", revision })}>
                  Approve {formatMoney(d.proposedPrice)}
                </Btn>
                <Btn className="min-h-[52px] flex-1 text-[17px]" icon="edit" onClick={() => store.act(d.stock, actor, { kind: "modify", revision, price: dollars(Number(price || 0)), reason })}>
                  Modify
                </Btn>
                <Btn className="min-h-[52px] flex-1 text-[17px]" icon="pause" onClick={() => store.act(d.stock, actor, { kind: "hold", reason })}>
                  Hold
                </Btn>
                <Btn className="min-h-[52px] flex-1 text-[17px]" icon="close" onClick={() => store.act(d.stock, actor, { kind: "reject", reason })}>
                  Reject
                </Btn>
              </div>
              {d.state === "approved" && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Notice>Approved at {formatMoney(d.approvedPrice)}. Assign it so the change is made in the source system.</Notice>
                  <Btn icon="person" onClick={() => store.act(d.stock, actor, { kind: "assign", assignee: ACTORS.sales1, dueAt: "2027-01-12T17:00:00-05:00" })}>
                    Assign to {ACTORS.sales1.name}
                  </Btn>
                  <Btn to={keep(`/decisions/assignments/${d.stock}`)} icon="clipboard">
                    Open assignment
                  </Btn>
                </div>
              )}
            </Card>
            </div>
            <Card className="self-start p-4">
              <CardHeader title="Revision check" level={3} />
              <p className="mt-2 text-[14px] text-[#344054]">Decisions are pinned to the snapshot revision they were made on. Simulate a newer snapshot to see the conflict handling.</p>
              <Btn className="mt-2" icon="refresh" onClick={() => store.bumpRevision()}>
                Publish newer snapshot (demo)
              </Btn>
              <h3 className="mt-4 text-[15px] font-semibold">History</h3>
              <Timeline e={e} />
            </Card>
          </div>
        );
      }}
    </DecisionFrame>
  );
}

function PhoneReview({ e }: { e: Entry }) {
  const { revision } = useEntry();
  const { actor } = useViewAs();
  const { keep } = usePreview();
  const [form, setForm] = useState<Ask[] | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  const d = e.decision;
  const locked = lockedReason(d, actor);
  const delta = d.proposedPrice - d.currentPrice;
  return (
    <DealerShell title={`${d.stock} Manager review`}>
      <MTitle title="Manager decision" sub={`Recommendation review · ${d.stock}`} />
      <MStack>
        <DecisionCar d={d} />
        <MFacts
          label="Prices"
          rows={[
            { k: "Current price", v: formatMoney(d.currentPrice) },
            { k: "Proposed price", v: formatMoney(d.proposedPrice) },
            { k: "Potential gross effect", v: formatMoney(delta, { signed: true }), vClass: "text-[#8A6418]" },
            { k: "Comparable competitor", v: formatMoney(d.competitorPrice) },
          ]}
        />
        <MInfo>Approval does not change the advertised price. Assignment and subsequent source verification are separate.</MInfo>
        <PhoneStatus e={e} />
        {blocked && <MInfo tone="warn">{ERROR_TEXT[blocked] ?? blocked}</MInfo>}
        {form && !locked ? (
          <PhoneDecisionForm key={form[0]} e={e} kinds={form} onDone={() => setForm(null)} />
        ) : (
          <>
            <MButton disabled={!!locked} onClick={() => setBlocked(runDecision(d, revision, actor, { kind: "approve", revision }))}>
              Approve proposal
            </MButton>
            <MButton variant="secondary" disabled={!!locked} onClick={() => setForm(["modify"])}>
              Modify proposal
            </MButton>
            <MButton variant="secondary" disabled={!!locked} onClick={() => setForm(["hold", "reject"])}>
              Hold / reject
            </MButton>
          </>
        )}
        {locked && <p className="text-center text-[12.5px] text-[#5B6676]">{locked}</p>}
        {d.state === "approved" && actor.role === "manager" && (
          <MButton onClick={() => store.act(d.stock, actor, { kind: "assign", assignee: ACTORS.sales1, dueAt: "2027-01-12T17:00:00-05:00" })}>Assign to {ACTORS.sales1.name}</MButton>
        )}
        {["assigned", "completed", "verified", "exception"].includes(d.state) && (
          <MButton variant="secondary" to={keep(`/decisions/assignments/${d.stock}`)}>
            Open assignment
          </MButton>
        )}
      </MStack>
    </DealerShell>
  );
}

const LIFECYCLE: DecisionState[] = ["recommended", "submitted", "approved", "assigned", "completed", "verified"];

function PhoneAssignment({ e }: { e: Entry }) {
  const { actor } = useViewAs();
  const { keep } = usePreview();
  const [check, setCheck] = useState(false);
  const d = e.decision;
  const obs = (over: Partial<{ capturedAt: string; advertised: number; source: "dealer_feed" | "employee_report" }>) => ({
    id: `OBS-FEED-${d.stock}-DEMO`,
    source: "dealer_feed" as const,
    capturedAt: new Date(Date.parse(d.approvedAt ?? "2027-01-12T08:00:00-05:00") + 3_600_000).toISOString(),
    rooftopId: d.rooftopId,
    stock: d.stock,
    vinRef: d.vinRef,
    advertised: d.approvedPrice ?? d.proposedPrice,
    ...over,
  });
  const verify = (over: Parameters<typeof obs>[0]) => store.act(d.stock, ACTORS.system, { kind: "verify", observation: obs(over) });
  return (
    <DealerShell title={`Assignment ${d.stock}`}>
      <MTitle title="Assignment verification" sub="Lifecycle and evidence" />
      <MStack>
        <MInfo>
          Demo record {d.stock}: {formatMoney(d.currentPrice)} to {formatMoney(d.approvedPrice)}. Synthetic, not a completed transaction.
        </MInfo>
        <MCard label="Lifecycle" className="px-[15px] py-[15px]">
          <ol>
            {LIFECYCLE.map((s, i) => {
              const events = e.decision.events;
              const ev = [...events].reverse().find((x) => x.to === s);
              const failed = s === "verified" && d.state === "exception" ? [...events].reverse().find((x) => x.to === "exception") : undefined;
              const note = failed
                ? `Exception: ${(failed.reason ?? "not verified").replace(/_/g, " ")}`
                : ev
                  ? `${fmtTime(ev.at)} · ${actorName(ev.actorId)}`
                  : s === "recommended"
                    ? "Policy recommendation on this snapshot"
                    : s === "verified"
                      ? "Independent observation required"
                      : "Not recorded in fixture";
              const done = !!ev || s === "recommended";
              return (
                <li key={s} className="relative flex h-[58px] gap-3.5">
                  {i < LIFECYCLE.length - 1 && <span aria-hidden="true" className="absolute bottom-0 left-[11px] top-[22px] w-px bg-[#D4D9E0]" />}
                  <span aria-hidden="true" className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${failed ? "bg-[#F8E1E6] text-[#8A1A2E]" : done ? "bg-[#E5F2EF] text-[#006B60]" : "bg-[#E4E7EC] text-[#5B6676]"}`}>
                    {i + 1}
                  </span>
                  <span className="min-w-0 pt-px">
                    <span className="block text-[15px] font-semibold leading-5 text-[#112535]">{STATE_LABEL[s]}</span>
                    <span className={`block truncate text-[11.5px] leading-4 ${failed ? "text-[#8A1A2E]" : "text-[#5B6676]"}`}>{note}</span>
                  </span>
                </li>
              );
            })}
          </ol>
        </MCard>
        <MInfo>Completion is not verification. The approved VIN, price, rooftop and later observation must match.</MInfo>
        {e.error && <MInfo tone="warn">{ERROR_TEXT[e.error] ?? e.error}</MInfo>}
        {d.state === "assigned" && actor.id === d.assigneeId && <MButton onClick={() => store.act(d.stock, actor, { kind: "complete" })}>Report completed</MButton>}
        {d.state === "exception" && actor.role === "manager" && (
          <MButton onClick={() => store.act(d.stock, actor, { kind: "assign", assignee: ACTORS.sales2, dueAt: "2027-01-12T17:00:00-05:00", reason: "Price still not updated at source" })}>Reassign to {ACTORS.sales2.name}</MButton>
        )}
        <MButton variant="secondary" to={keep("/decisions/assignments")}>
          Back to assignments
        </MButton>
        {(d.state === "assigned" || d.state === "completed") && (
          <>
            <button type="button" aria-expanded={check} className={PHONE_LINK} onClick={() => setCheck(!check)}>
              Verification check (demo)
            </button>
            {check && (
              <div className="grid gap-2">
                <MButton variant="secondary" onClick={() => verify({})}>Later feed at approved price</MButton>
                <MButton variant="secondary" onClick={() => verify({ capturedAt: "2027-01-12T06:00:00-05:00" })}>Observation before approval</MButton>
                <MButton variant="secondary" onClick={() => verify({ advertised: d.currentPrice })}>Feed still at old price</MButton>
                <MButton variant="secondary" onClick={() => verify({ source: "employee_report" })}>Employee-reported value</MButton>
              </div>
            )}
          </>
        )}
        <div className="flex justify-center">
          <ViewAsSwitch />
        </div>
      </MStack>
    </DealerShell>
  );
}

function Timeline({ e }: { e: Entry }) {
  if (!e.decision.events.length) return <p className="mt-1 text-[14px] text-[#5B6676]">No events yet.</p>;
  return (
    <ol className="mt-2 grid gap-0" aria-label="Decision history">
      {e.decision.events.map((ev) => (
        <li key={ev.seq} className="relative border-l-2 border-[#D0D5DD] pb-3 pl-4 last:pb-0">
          <span aria-hidden="true" className={`absolute -left-[7px] top-1 h-3 w-3 rounded-full ${ev.to === "verified" ? "bg-[#23835B]" : ev.to === "exception" ? "bg-[#B4233C]" : "bg-[#112535]"}`} />
          <div className="text-[16px] font-bold text-[#112535]">
            {STATE_LABEL[ev.to]} <span className="font-normal text-[#5B6676]">· {ev.action.replace(/_/g, " ")}</span>
          </div>
          <div className="text-[12px] text-[#5B6676]">
            #{ev.seq} · {fmtTime(ev.at)} · {actorName(ev.actorId)}
            {ev.reason ? ` · ${ev.reason.replace(/_/g, " ")}` : ""}
            {ev.observationId ? ` · ${ev.observationId}` : ""}
          </div>
        </li>
      ))}
    </ol>
  );
}

export function AssignmentQueue() {
  const { entries } = useDecisions();
  const { keep } = usePreview();
  const { actor, viewAs } = useViewAs();
  const [f, setF] = useState<"all" | DecisionState>("all");
  const scoped = entries.filter((e) => ["assigned", "completed", "verified", "exception"].includes(e.decision.state) && (actor.role === "manager" || e.decision.assigneeId === actor.id));
  const list = scoped.filter((e) => f === "all" || e.decision.state === f);
  const isMobile = useIsMobile();
  const [tab, setTab] = useState<"open" | "verification">("open");
  if (isMobile) {
    const shown = scoped.filter((e) => (tab === "open" ? ["assigned", "completed", "exception"] : ["completed", "verified", "exception"]).includes(e.decision.state));
    return (
      <DealerShell title="Assignment queue">
        <MTitle title="Assignment queue" sub="Permanent assignments · authorized staff only" />
        <MStack>
          <MToggle label="Assignment view" value={tab} onChange={setTab} options={[{ value: "open", label: "Open" }, { value: "verification", label: "Verification" }]} />
          <MInfo>Assignments here are seeded synthetic demo records. Recommendations are not assignments.</MInfo>
          <MLinkList
            label="Assignment stages"
            height={58}
            rows={[
              { key: "rec", icon: "clipboard", title: "Recommended", sub: "Review eligible pricing recommendations", to: keep("/decisions") },
              { key: "asg", icon: "person", title: "Assigned", sub: "Await authorized assignment", onClick: () => setTab("open") },
              { key: "ver", icon: "shield", title: "Verified", sub: "Requires independent source evidence", onClick: () => setTab("verification") },
            ]}
          />
          <MButton to={keep("/decisions")}>View recommendations</MButton>
          {shown.length ? (
            <MLinkList
              label={tab === "open" ? "Open assignments" : "Verification assignments"}
              height={58}
              rows={shown.map((e) => ({
                key: e.decision.id,
                icon: "car",
                title: `${e.decision.stock} · ${STATE_LABEL[e.decision.state]}`,
                sub: `${formatMoney(e.decision.approvedPrice)} · ${actorName(e.decision.assigneeId)}`,
                to: keep(`/decisions/assignments/${e.decision.stock}`),
              }))}
            />
          ) : (
            <MInfo>No assignments in this view.</MInfo>
          )}
        </MStack>
      </DealerShell>
    );
  }
  return (
    <DealerShell title="Assignment queue">
      <PageTitle title="Assignment queue" sub={viewAs === "manager" ? "All assignments in this rooftop" : `Assignments for ${actor.name}`} crumbs={[{ to: keep("/decisions"), label: "Decisions" }]} right={<ViewAsSwitch />} />
      <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {(
          [
            ["assigned", "clipboard", "navy"],
            ["completed", "clock", "gold"],
            ["verified", "check-circle", "green"],
            ["exception", "alert", "red"],
          ] as const
        ).map(([s, icon, tone]) => (
          <Kpi key={s} icon={icon} iconTone={tone} label={STATE_LABEL[s]} value={scoped.filter((e) => e.decision.state === s).length} valueClass="text-[#112535]" sub="in your view" />
        ))}
      </div>
      <Card className="p-4">
        <CardHeader
          title={`${list.length} assignments`}
          sub="Completed means the employee reported it. Verified means a later independent inventory observation matched the approved price."
          right={
            <label className="flex items-center gap-2 text-[14px]">
              <Icon name="filter" tone="muted" size={20} />
              <select value={f} onChange={(ev) => setF(ev.target.value as typeof f)} className="min-h-[44px] rounded-md border border-[#D0D5DD] bg-white px-2">
                <option value="all">All states</option>
                {(["assigned", "completed", "verified", "exception"] as DecisionState[]).map((s) => (
                  <option key={s} value={s}>
                    {STATE_LABEL[s]}
                  </option>
                ))}
              </select>
            </label>
          }
        />
        <ul className="mt-3 grid gap-2">
          {list.map((e) => {
            const d = e.decision;
            const p = positionByStock(d.stock)!;
            return (
              <li key={d.id}>
                <Link to={keep(`/decisions/assignments/${d.stock}`)} className="grid min-h-[44px] grid-cols-[88px_minmax(0,1fr)_auto] items-center gap-3 rounded-xl border border-[#D0D5DD] p-2.5 hover:bg-[#F4F6F7] md:grid-cols-[120px_minmax(0,1fr)_170px_200px_auto]">
                  <VehicleArt art={p.vehicle.art} size="thumbnail" label={`${p.vehicle.model} ${p.vehicle.trim}`} className="w-[88px] md:w-[120px]" />
                  <span>
                    <span className="block text-[15px] font-bold text-[#112535]">
                      {d.stock} · {p.vehicle.model} {p.vehicle.trim}
                    </span>
                    <span className="block text-[15px] text-[#4A5565]">
                      Set advertised price to {formatMoney(d.approvedPrice)} · due {d.dueAt ? fmtTime(d.dueAt) : "n/a"}
                    </span>
                  </span>
                  <span className="hidden text-[15px] font-semibold md:block">
                    <Icon name="person" tone="muted" size={18} className="mr-1 inline" />
                    {actorName(d.assigneeId)}
                  </span>
                  <span className="hidden md:block">
                    <StateChip s={d.state} />
                  </span>
                  <Icon name="chevron" tone="muted" size={20} />
                </Link>
              </li>
            );
          })}
          {!list.length && <Notice tone="unavailable">No assignments in this view.</Notice>}
        </ul>
      </Card>
    </DealerShell>
  );
}

export function AssignmentDetail() {
  const { assignmentId = "" } = useParams();
  const { entries } = useDecisions();
  const { actor } = useViewAs();
  const { keep } = usePreview();
  const e = entries.find((x) => x.decision.stock === assignmentId) ?? null;
  const isMobile = useIsMobile();
  if (isMobile && e) return <PhoneAssignment e={e} />;
  if (!e)
    return (
      <DealerShell title="Assignment">
        <Notice tone="unavailable">Assignment not found.</Notice>
      </DealerShell>
    );
  const d = e.decision;
  const p = positionByStock(d.stock);
  const obs = (over: Partial<{ capturedAt: string; advertised: number; source: "dealer_feed" | "employee_report" }>) => ({
    id: `OBS-FEED-${d.stock}-DEMO`,
    source: "dealer_feed" as const,
    capturedAt: new Date(Date.parse(d.approvedAt ?? "2027-01-12T08:00:00-05:00") + 3_600_000).toISOString(),
    rooftopId: d.rooftopId,
    stock: d.stock,
    vinRef: d.vinRef,
    advertised: d.approvedPrice ?? d.proposedPrice,
    ...over,
  });
  return (
    <DealerShell title={`Assignment ${d.stock}`}>
      <PageTitle title={`Assignment · ${d.stock}`} sub={`Set advertised price ${formatMoney(d.currentPrice)} to ${formatMoney(d.approvedPrice)} · assigned to ${actorName(d.assigneeId)}`} crumbs={[{ to: keep("/decisions"), label: "Decisions" }, { to: keep("/decisions/assignments"), label: "Assignments" }]} right={<ViewAsSwitch />} />
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_400px]">
        <div className="grid content-start gap-3">
        {p && <VehicleHero p={p} />}
        <div className="grid gap-3 md:grid-cols-2">
          <PriceCard label="Current selling price" value={d.currentPrice} />
          {d.approvedPrice !== null && d.approvedPrice !== undefined && <PriceCard label="Approved price" value={d.approvedPrice} tone="gold" />}
        </div>
        <Card className="p-4">
          <CardHeader title="Status" right={<StateChip s={d.state} />} />
          {e.error && <Notice tone="warn">{ERROR_TEXT[e.error] ?? e.error}</Notice>}
          <div className="mt-3 flex flex-wrap gap-2">
            <Btn variant="primary" icon="check-circle" disabled={d.state !== "assigned"} disabledReason={d.state !== "assigned" ? "Only an open assignment can be reported complete" : undefined} onClick={() => store.act(d.stock, actor, { kind: "complete" })}>
              Report completed
            </Btn>
            <Btn icon="shield" onClick={() => store.act(d.stock, actor, { kind: "selfVerify" })}>
              Mark verified
            </Btn>
          </div>
          <h3 className="mt-5 text-[16px] font-semibold text-[#112535]">Independent verification check (demo)</h3>
          <p className="mt-1 text-[14px] text-[#5B6676]">Run the verifier against a sample observation. Only a later dealer-feed or market observation at the approved price, same rooftop and stock, verifies.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Btn icon="refresh" onClick={() => store.act(d.stock, ACTORS.system, { kind: "verify", observation: obs({}) })}>
              Later feed at approved price
            </Btn>
            <Btn icon="clock" onClick={() => store.act(d.stock, ACTORS.system, { kind: "verify", observation: obs({ capturedAt: "2027-01-12T06:00:00-05:00" }) })}>
              Observation before approval
            </Btn>
            <Btn icon="tag" onClick={() => store.act(d.stock, ACTORS.system, { kind: "verify", observation: obs({ advertised: d.currentPrice }) })}>
              Feed still at old price
            </Btn>
            <Btn icon="person" onClick={() => store.act(d.stock, ACTORS.system, { kind: "verify", observation: obs({ source: "employee_report" }) })}>
              Employee-reported value
            </Btn>
          </div>
          {d.state === "exception" && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Notice tone="warn">Verification exception. Reassign with a reason, or wait for the next independent observation.</Notice>
              <Btn icon="person" onClick={() => store.act(d.stock, actor, { kind: "assign", assignee: ACTORS.sales2, dueAt: "2027-01-12T17:00:00-05:00", reason: "Price still not updated at source" })}>
                Reassign to {ACTORS.sales2.name}
              </Btn>
            </div>
          )}
        </Card>
        </div>
        <Card className="self-start p-4">
          <CardHeader title="Immutable timeline" level={3} />
          <Timeline e={e} />
        </Card>
      </div>
    </DealerShell>
  );
}
