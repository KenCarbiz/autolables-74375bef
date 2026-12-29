import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { dollars, formatMoney } from "@/lib/autospyNational/engine";
import { positionByStock } from "@/lib/autospyNational/fixture";
import { STATE_LABEL, policyCheck, type Actor, type DecisionState } from "@/lib/autospyNational/decisions";
import { DealerShell, PageTitle } from "@/components/autospyNational/Shell";
import { PriceLadder } from "@/components/autospyNational/charts";
import { Btn, Card, CardHeader, Icon, KV, Money, Notice, Segmented, VehicleArt, fmtTime } from "@/components/autospyNational/ui";
import { ACTORS, ERROR_TEXT, actorName, store, useDecisions, type Entry } from "./decisionStore";
import { usePreview } from "./data";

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
  return <span className={`inline-flex whitespace-nowrap rounded-md px-2 py-0.5 text-[13px] font-semibold ${STATE_TONE[s]}`}>{STATE_LABEL[s]}</span>;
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
            <Card key={k} as="div" className="p-3">
              <div className="text-[13px] text-[#5B6676]">{k}</div>
              <div className="text-[28px] font-bold tabular-nums text-[#112535]">{counts(s)}</div>
            </Card>
          ))}
        </div>
        <Card className="p-4">
          <CardHeader title="Recommendations" sub="Lifecycle: recommended, submitted, approved, assigned, completed, independently verified" right={<Segmented label="Filter" value={filter} onChange={setFilter} options={[{ value: "open", label: "Open" }, { value: "all", label: "All" }]} />} />
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-[14px]">
              <thead>
                <tr className="border-b border-[#D0D5DD] text-[13px] text-[#5B6676]">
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
                      <td className="py-2 font-semibold text-[#112535]">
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

function DecisionFrame({ entry, title, children }: { entry: Entry | null; title: string; children: (e: Entry) => React.ReactNode }) {
  const { keep } = usePreview();
  if (!entry)
    return (
      <DealerShell title={title}>
        <PageTitle title="No recommendation" crumbs={[{ to: keep("/decisions"), label: "Decisions" }]} />
        <Notice tone="unavailable">Policy produced no recommendation for this vehicle in this snapshot.</Notice>
      </DealerShell>
    );
  const p = positionByStock(entry.decision.stock);
  return (
    <DealerShell title={`${entry.decision.stock} ${title}`}>
      <PageTitle
        title={`${title} · ${entry.decision.stock}`}
        sub={`${p?.vehicle.modelYear} ${p?.vehicle.model} ${p?.vehicle.trim} · ${entry.decision.vinRef}`}
        crumbs={[{ to: keep("/decisions"), label: "Decisions" }]}
        right={<ViewAsSwitch />}
      />
      {children(entry)}
    </DealerShell>
  );
}

function Ladder({ e, candidate }: { e: Entry; candidate?: number }) {
  const d = e.decision;
  return (
    <PriceLadder
      caption="Price ladder"
      points={[
        { key: "cur", label: "Current advertised (unchanged)", value: d.currentPrice, kind: "own" },
        ...(candidate !== undefined && candidate !== d.currentPrice ? [{ key: "new", label: "Proposal preview", value: candidate, kind: "proposal" as const }] : []),
        { key: "cmp", label: "Lowest qualifying competitor", value: d.competitorPrice, kind: "competitor" },
      ]}
    />
  );
}

export function Recommendation() {
  const { entry } = useEntry();
  const { keep } = usePreview();
  const { actor } = useViewAs();
  return (
    <DecisionFrame entry={entry} title="Pricing recommendation">
      {(e) => {
        const d = e.decision;
        const p = positionByStock(d.stock)!;
        const delta = d.proposedPrice - d.currentPrice;
        return (
          <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
            <Card className="p-4">
              <CardHeader title={KIND_LABEL[e.kind]} sub={e.reason} right={<StateChip s={d.state} />} />
              <div className="mt-3 grid grid-cols-3 gap-2">
                {[
                  ["Current", d.currentPrice, "text-[#112535]"],
                  ["Proposed", d.proposedPrice, "text-[#7A5713]"],
                  ["Lowest competitor", d.competitorPrice, "text-[#344054]"],
                ].map(([k, v, c]) => (
                  <div key={k as string} className="rounded-lg border border-[#D0D5DD] p-3">
                    <div className="text-[13px] text-[#5B6676]">{k}</div>
                    <div className={`text-[24px] font-bold tabular-nums lg:text-[28px] ${c}`}>{formatMoney(v as number)}</div>
                  </div>
                ))}
              </div>
              <div className="mt-4">
                <Ladder e={e} candidate={d.proposedPrice} />
              </div>
              <dl className="mt-3">
                <KV k="Change" v={formatMoney(delta, { signed: true })} />
                {e.kind === "raise" && <KV k="Advantage kept after change" v={formatMoney(d.competitorPrice - d.proposedPrice)} />}
                {e.kind === "raise" && <KV k="Potential incremental gross" v={`${formatMoney(delta)} if sold, costs unchanged`} />}
                <KV k="Policy" v="preview-policy-1 · gross floor, per-vehicle limit, keep $200 advantage" />
                <KV k="Evidence" v={`${p.qualifying.length} exact qualifying offers · snapshot rev ${d.snapshotRevision}`} />
              </dl>
              {e.error && <Notice tone="warn">{ERROR_TEXT[e.error] ?? e.error}</Notice>}
              <div className="mt-3 flex flex-wrap gap-2">
                <Btn to={keep(`/decisions/${d.stock}/simulator`)} variant="primary" icon="coins">
                  Open simulator
                </Btn>
                {d.state === "recommended" && (
                  <Btn onClick={() => store.act(d.stock, actor, { kind: "submit" })} icon="check">
                    Submit for review
                  </Btn>
                )}
                {["submitted", "held"].includes(d.state) && (
                  <Btn to={keep(`/decisions/${d.stock}/review`)} icon="shield">
                    Manager review
                  </Btn>
                )}
                <Btn to={keep(`/inventory/${d.stock}/price`)} icon="document">
                  Evidence
                </Btn>
              </div>
              <p className="mt-3 text-[13px] text-[#5B6676]">The advertised price stays {formatMoney(d.currentPrice)} until an authorized person changes it in the source system. This preview has no price write.</p>
            </Card>
            <Card className="p-4">
              <VehicleArt art={p.vehicle.art} size="tablet" label={`${p.vehicle.model} ${p.vehicle.trim}`} className="rounded-lg bg-[#F4F6F7]" />
              <dl className="mt-2">
                <KV k="Age" v={`${p.vehicle.ageDays} days`} />
                <KV k="Price gap today" v={<Money cents={p.priceGap} signed />} />
                <KV k="Discount gap today" v={<Money cents={p.discountGap} signed />} />
              </dl>
            </Card>
          </div>
        );
      }}
    </DecisionFrame>
  );
}

export function Simulator() {
  const { entry } = useEntry();
  const { keep } = usePreview();
  const [val, setVal] = useState<number | null>(null);
  const [saved, setSaved] = useState(false);
  return (
    <DecisionFrame entry={entry} title="Gross-retention simulator">
      {(e) => {
        const d = e.decision;
        const lo = Math.min(d.currentPrice, d.proposedPrice) - dollars(1500);
        const hi = d.competitorPrice + dollars(500);
        const cand = val ?? d.proposedPrice;
        const breach = policyCheck(d, cand);
        const delta = cand - d.currentPrice;
        return (
          <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
            <Card className="p-4">
              <CardHeader title="Try a price" sub="Preview only. Moving the slider changes nothing until you save a recommendation." />
              <label htmlFor="sim" className="mt-4 block text-[14px] font-semibold text-[#112535]">
                Proposed price <span className="tabular-nums">{formatMoney(cand)}</span>
              </label>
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
                className="mt-2 w-full accent-[#006B60]"
                aria-valuetext={formatMoney(cand)}
              />
              <div className="flex justify-between text-[12px] tabular-nums text-[#5B6676]">
                <span>{formatMoney(lo)}</span>
                <span>{formatMoney(hi)}</span>
              </div>
              <div className="mt-4">
                <Ladder e={e} candidate={cand} />
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-3">
                <div className="rounded-lg border border-[#D0D5DD] p-3">
                  <div className="text-[13px] text-[#5B6676]">Change</div>
                  <div className="text-[22px] font-bold tabular-nums">{formatMoney(delta, { signed: true })}</div>
                </div>
                <div className="rounded-lg border border-[#D0D5DD] p-3">
                  <div className="text-[13px] text-[#5B6676]">Advantage remaining</div>
                  <div className="text-[22px] font-bold tabular-nums">{formatMoney(d.competitorPrice - cand, { signed: true })}</div>
                </div>
                <div className="rounded-lg border border-[#D0D5DD] p-3">
                  <div className="text-[13px] text-[#5B6676]">Potential gross effect</div>
                  <div className="text-[22px] font-bold tabular-nums">{formatMoney(delta, { signed: true })}</div>
                  <div className="text-[12px] text-[#5B6676]">If sold, costs unchanged</div>
                </div>
              </div>
              {breach && <Notice tone="warn">Out of policy: {ERROR_TEXT[breach]}</Notice>}
              {saved && <Notice>Recommendation saved at {formatMoney(cand)}. The advertised price is still {formatMoney(d.currentPrice)}.</Notice>}
              <div className="mt-3 flex flex-wrap gap-2">
                <Btn
                  variant="primary"
                  icon="check"
                  disabled={!!breach || !["recommended", "held"].includes(d.state)}
                  disabledReason={breach ? "Fix the policy issue first" : !["recommended", "held"].includes(d.state) ? `Already ${STATE_LABEL[d.state].toLowerCase()}` : undefined}
                  onClick={() => {
                    store.saveDraft(d.stock, cand);
                    setSaved(true);
                  }}
                >
                  Save recommendation
                </Btn>
                <Btn onClick={() => (setVal(null), setSaved(false))} icon="refresh">
                  Reset
                </Btn>
                <Btn to={keep(`/decisions/${d.stock}`)} icon="left">
                  Back
                </Btn>
              </div>
            </Card>
            <Card className="p-4">
              <CardHeader title="Assumptions" level={3} />
              <ul className="mt-2 grid gap-2 text-[14px] text-[#344054]">
                <li>Gross effect is conditional on the sale and unchanged costs; it is an estimate, never realized gross.</li>
                <li>Gross floor {formatMoney(d.grossFloor)} (synthetic).</li>
                <li>Per-vehicle limit $2,000. Raises must stay below the lowest qualifying competitor.</li>
              </ul>
            </Card>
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
  return (
    <DecisionFrame entry={entry} title="Manager review">
      {(e) => {
        const d = e.decision;
        const stale = d.snapshotRevision !== revision;
        return (
          <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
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
                <Ladder e={e} candidate={d.proposedPrice} />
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
                <Btn variant="primary" icon="check" onClick={() => store.act(d.stock, actor, { kind: "approve", revision })}>
                  Approve {formatMoney(d.proposedPrice)}
                </Btn>
                <Btn icon="edit" onClick={() => store.act(d.stock, actor, { kind: "modify", revision, price: dollars(Number(price || 0)), reason })}>
                  Modify
                </Btn>
                <Btn icon="pause" onClick={() => store.act(d.stock, actor, { kind: "hold", reason })}>
                  Hold
                </Btn>
                <Btn icon="close" onClick={() => store.act(d.stock, actor, { kind: "reject", reason })}>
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
            <Card className="p-4">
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

function Timeline({ e }: { e: Entry }) {
  if (!e.decision.events.length) return <p className="mt-1 text-[14px] text-[#5B6676]">No events yet.</p>;
  return (
    <ol className="mt-2 grid gap-0" aria-label="Decision history">
      {e.decision.events.map((ev) => (
        <li key={ev.seq} className="relative border-l-2 border-[#D0D5DD] pb-3 pl-4 last:pb-0">
          <span aria-hidden="true" className={`absolute -left-[7px] top-1 h-3 w-3 rounded-full ${ev.to === "verified" ? "bg-[#23835B]" : ev.to === "exception" ? "bg-[#B4233C]" : "bg-[#112535]"}`} />
          <div className="text-[14px] font-semibold text-[#112535]">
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
  return (
    <DealerShell title="Assignment queue">
      <PageTitle title="Assignment queue" sub={viewAs === "manager" ? "All assignments in this rooftop" : `Assignments for ${actor.name}`} crumbs={[{ to: keep("/decisions"), label: "Decisions" }]} right={<ViewAsSwitch />} />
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
                <Link to={keep(`/decisions/assignments/${d.stock}`)} className="grid min-h-[44px] grid-cols-[88px_1fr_auto] items-center gap-3 rounded-lg border border-[#D0D5DD] p-2 hover:bg-[#F4F6F7] md:grid-cols-[88px_1fr_160px_150px_auto]">
                  <VehicleArt art={p.vehicle.art} size="thumbnail" label={`${p.vehicle.model} ${p.vehicle.trim}`} className="w-[88px]" />
                  <span>
                    <span className="block text-[15px] font-bold text-[#112535]">
                      {d.stock} · {p.vehicle.model} {p.vehicle.trim}
                    </span>
                    <span className="block text-[13px] text-[#5B6676]">
                      Set advertised price to {formatMoney(d.approvedPrice)} · due {d.dueAt ? fmtTime(d.dueAt) : "n/a"}
                    </span>
                  </span>
                  <span className="hidden text-[13px] md:block">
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
  if (!e)
    return (
      <DealerShell title="Assignment">
        <Notice tone="unavailable">Assignment not found.</Notice>
      </DealerShell>
    );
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
  return (
    <DealerShell title={`Assignment ${d.stock}`}>
      <PageTitle title={`Assignment · ${d.stock}`} sub={`Set advertised price ${formatMoney(d.currentPrice)} to ${formatMoney(d.approvedPrice)} · assigned to ${actorName(d.assigneeId)}`} crumbs={[{ to: keep("/decisions"), label: "Decisions" }, { to: keep("/decisions/assignments"), label: "Assignments" }]} right={<ViewAsSwitch />} />
      <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_400px]">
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
        <Card className="p-4">
          <CardHeader title="Immutable timeline" level={3} />
          <Timeline e={e} />
        </Card>
      </div>
    </DealerShell>
  );
}
