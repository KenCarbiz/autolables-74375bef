import { useEffect, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { Link, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import { dollars, formatMoney, positionVehicle, type Cents, type EquipmentState, type VehiclePosition } from "@/lib/autospyNational/engine";
import { AS_OF, DEALERS, FEATURES, OBSERVATIONS, POSITIONS, RAW, SNAPSHOT, positionByStock } from "@/lib/autospyNational/fixture";
import { buildCustomerProjection, compareOffer, type CustomerOffer, type CustomerProjection } from "@/lib/autospyNational/projection";
import { Btn, Card, CardHeader, DemoBadge, Icon, KV, Money, Notice, VehicleArt, fmtDate, fmtTime, stateUrl } from "@/components/autospyNational/ui";
import { PriceLadder } from "@/components/autospyNational/charts";
import { DealerShell, PageTitle } from "@/components/autospyNational/Shell";
import { usePreview } from "@/pages/autospyNational/data";

const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#006B60]";
const TEXT_LINK = `inline-flex min-h-[44px] items-center gap-1.5 text-[15px] font-semibold text-[#006B60] underline underline-offset-2 ${FOCUS}`;

const tokenFor = (stock: string) => `demo-${stock.toLowerCase()}`;
const titleCase = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();
const modelLine = (v: CustomerProjection["vehicle"]) => `${v.model} ${titleCase(v.trim)} ${v.drivetrain}`;
const stamp = (iso: string) => `${fmtDate(iso)}, ${fmtTime(iso)}`;
const difference = (c: Cents) => (c === 0 ? "Same price as ours" : c > 0 ? `${formatMoney(c)} more than ours` : `${formatMoney(-c)} less than ours`);

const STAFF_SCREENS: { id: string; label: string; path: string; extra?: Record<string, string> }[] = [
  { id: "C01", label: "Selected vehicle presentation", path: "" },
  { id: "C02", label: "Market price comparison", path: "/compare" },
  { id: "C03", label: "Comparable vehicle cards", path: "/vehicles" },
  { id: "C04", label: "Factory equipment comparison", path: "/equipment" },
  { id: "C05", label: "Source and methodology", path: "/source" },
  { id: "C06", label: "Compare an offer", path: "/offer/new" },
  { id: "C07", label: "Extraction review", path: "/offer/review" },
  { id: "C08", label: "Competing offer result", path: "/offer/result" },
  { id: "C09", label: "Personalized offer", path: "/offer" },
  { id: "C10", label: "Customer Room handoff", path: "/room" },
  { id: "C11", label: "Mobile shareable view", path: "/mobile" },
  { id: "C12", label: "Printable report", path: "/print" },
  { id: "C13", label: "Stale evidence", path: "/status" },
  { id: "C14", label: "Competitor is cheaper", path: "/compare", extra: { case: "unfavorable" } },
];

export function MarketProofStaffHome() {
  const { keep } = usePreview();
  const [query, setQuery] = useState("");
  const eligible = POSITIONS.filter((p) => p.qualifying.some((q) => q.comparable !== null));
  const q = query.trim().toLowerCase();
  const shown = eligible.filter((p) => !q || `${p.vehicle.stock} ${p.vehicle.model} ${p.vehicle.trim}`.toLowerCase().includes(q));
  return (
    <DealerShell title="MarketProof">
      <PageTitle title="MarketProof" sub="Open the customer presentation for an eligible vehicle." />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Card className="p-4" label="Eligible vehicles">
          <CardHeader title="Eligible vehicles" sub={`${shown.length} of ${eligible.length} with a qualifying comparison`} />
          <label className="mt-3 block text-[14px] font-semibold text-[#112535]">
            Search by stock, model or trim
            <input value={query} onChange={(e) => setQuery(e.target.value)} className={`mt-1 block min-h-[44px] w-full rounded-lg border border-[#D0D5DD] px-3 text-[16px] font-normal ${FOCUS}`} />
          </label>
          <ul className="mt-3 divide-y divide-[#EEF0F3]">
            {shown.map((p) => (
              <li key={p.vehicle.id}>
                <Link to={keep(`/marketproof/${tokenFor(p.vehicle.stock)}`)} className={`flex min-h-[56px] items-center justify-between gap-3 py-2 hover:bg-[#F4F6F7] ${FOCUS}`}>
                  <span className="min-w-0">
                    <span className="block text-[15px] font-semibold text-[#112535]">
                      {p.vehicle.model} {p.vehicle.trim} {p.vehicle.drivetrain}
                    </span>
                    <span className="block text-[13px] text-[#5B6676]">
                      Stock {p.vehicle.stock} · {p.qualifying.length} qualifying offers
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <Money cents={p.vehicle.advertised} className="text-[15px] font-semibold text-[#112535]" />
                    <Icon name="chevron" tone="muted" size={20} />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {!shown.length && <p className="py-4 text-[15px] text-[#5B6676]">No eligible vehicle matches that search.</p>}
        </Card>
        <div className="grid content-start gap-4">
          <Card className="p-4">
            <CardHeader title="With the customer" />
            <ol className="mt-2 list-decimal space-y-2 pl-5 text-[15px] leading-6">
              <li>Select the vehicle the customer is considering.</li>
              <li>Connect each feature to the benefit it gives this customer.</li>
              <li>Close by agreeing the next step, using only what the screen supports.</li>
            </ol>
            <p className="mt-2 text-[13px] text-[#5B6676]">Staff guidance only. The customer never sees it.</p>
          </Card>
          <Card className="p-4">
            <CardHeader title="Customer screens" sub="Stock N8142" />
            <ul className="mt-2">
              {STAFF_SCREENS.map((s) => (
                <li key={s.id}>
                  <Link to={keep(`/marketproof/${tokenFor("N8142")}${s.path}`, s.extra)} className={TEXT_LINK}>
                    <span className="tabular-nums">{s.id}</span> {s.label}
                  </Link>
                </li>
              ))}
              <li>
                <Link to={keep("/marketproof/expired")} className={TEXT_LINK}>
                  Expired link
                </Link>
              </li>
            </ul>
          </Card>
        </div>
      </div>
    </DealerShell>
  );
}

interface Proof {
  position: VehiclePosition;
  proj: CustomerProjection;
  stale: boolean;
  unfavorable: boolean;
  link: (path: string, extra?: Record<string, string>) => string;
}

function unfavorablePosition(base: VehiclePosition): VehiclePosition {
  const leaderId = base.priceLeaderId;
  const observations = OBSERVATIONS.map((o) =>
    o.id === leaderId ? { ...o, advertised: dollars(RAW.unfavorable_case.other_comparable), mandatoryFeesNotIncluded: 0, includedIneligibleRebate: 0 } : o,
  );
  return positionVehicle(base.vehicle, observations, DEALERS, AS_OF);
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-[#F4F6F7] text-[15px] leading-6 text-[#263746] print:bg-white" style={{ fontFamily: "Inter, -apple-system, system-ui, sans-serif" }}>
      <header className="bg-[#112535] text-white print:hidden">
        <div className="mx-auto flex min-h-[64px] max-w-6xl items-center gap-3 px-4 py-2">
          <img src={stateUrl("dealer_logo_placeholder")} alt="Dealer logo placeholder" className="h-9 w-9 shrink-0 rounded-md bg-white object-contain" />
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold leading-5">{SNAPSHOT.rooftopName}</span>
            <span className="block text-[13px] leading-4 text-[#2FB8A6]">MarketProof</span>
          </span>
          <DemoBadge dark />
        </div>
      </header>
      {children}
    </div>
  );
}

export function MarketProofRoutes() {
  const { token = "" } = useParams();
  const { positions, snapshot, params, keep } = usePreview();
  const { pathname } = useLocation();
  const known = positionByStock(token.replace(/^demo-/, "").toUpperCase());
  const valid = known !== null && token === tokenFor(known.vehicle.stock);
  const base = valid ? (positions.find((p) => p.vehicle.id === known.vehicle.id) ?? null) : null;

  useEffect(() => {
    document.title = `MarketProof | ${SNAPSHOT.rooftopName}`;
  }, []);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  if (!base) {
    return (
      <Frame>
        <main className="mx-auto max-w-lg px-4 py-10">
          <Card className="p-6 text-center">
            <Icon name="lock" tone="muted" size={32} className="mx-auto" />
            <h1 className="mt-3 text-[24px] font-bold leading-8 text-[#112535]">This link is no longer available</h1>
            <p className="mt-2">Please contact the dealership for current vehicle information.</p>
          </Card>
        </main>
      </Frame>
    );
  }

  const unfavorable = params.get("case") === "unfavorable";
  const position = unfavorable ? unfavorablePosition(base) : base;
  const meta = {
    revision: snapshot.revision,
    capturedAt: snapshot.asOf,
    checked: snapshot.sourceCoverage.checked,
    approved: snapshot.sourceCoverage.approved,
    quality: snapshot.qualityState,
  };
  const link: Proof["link"] = (path, extra = {}) => keep(`/marketproof/${token}${path}`, unfavorable ? { case: "unfavorable", ...extra } : extra);
  const proof: Proof = { position, proj: buildCustomerProjection(position, meta), stale: snapshot.qualityState === "stale", unfavorable, link };
  const staleProj = buildCustomerProjection(position, { ...meta, quality: "stale" });
  const comparison = (view: ReactNode) => (proof.stale || !proof.proj.offers.length ? <StatusView {...proof} /> : view);

  return (
    <Frame>
      <SubNav link={link} />
      <main className="mx-auto w-full max-w-6xl px-4 py-5 print:max-w-none print:p-0">
        <Routes>
          <Route index element={comparison(<Overview {...proof} />)} />
          <Route path="compare" element={comparison(<Compare {...proof} />)} />
          <Route path="vehicles" element={comparison(<Vehicles {...proof} />)} />
          <Route path="equipment" element={<Equipment {...proof} />} />
          <Route path="source" element={<Source {...proof} />} />
          <Route path="offer" element={<PersonalOffer {...proof} />} />
          <Route path="offer/new" element={<OfferIntake {...proof} />} />
          <Route path="offer/review" element={<OfferReview {...proof} />} />
          <Route path="offer/result" element={<OfferResult {...proof} />} />
          <Route path="room" element={<Room {...proof} />} />
          <Route path="mobile" element={comparison(<MobileView {...proof} />)} />
          <Route path="print" element={comparison(<PrintView {...proof} />)} />
          <Route path="status" element={<StatusView {...proof} proj={staleProj} />} />
          <Route path="*" element={comparison(<Overview {...proof} />)} />
        </Routes>
      </main>
    </Frame>
  );
}

function SubNav({ link }: { link: Proof["link"] }) {
  const { pathname } = useLocation();
  const items = [
    ["", "Overview"],
    ["/compare", "Compare"],
    ["/vehicles", "Vehicles"],
    ["/equipment", "Equipment"],
    ["/source", "How we compare"],
    ["/offer", "Your offer"],
  ];
  return (
    <nav aria-label="Vehicle comparison" className="border-b border-[#D0D5DD] bg-white print:hidden">
      <ul className="mx-auto grid max-w-6xl grid-cols-3 px-2 sm:flex">
        {items.map(([path, label]) => {
          const to = link(path);
          const target = to.split("?")[0];
          const active = path === "/offer" ? pathname === target || pathname.startsWith(`${target}/`) : pathname.replace(/\/$/, "") === target;
          return (
            <li key={label}>
              <Link
                to={to}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-[48px] items-center justify-center border-b-[3px] px-1 text-center sm:px-3 text-[15px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#006B60] ${active ? "border-[#006B60] text-[#006B60]" : "border-transparent text-[#263746]"}`}
              >
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function Title({ children, sub, icon = "layers", center = false }: { children: ReactNode; sub?: ReactNode; icon?: string; center?: boolean }) {
  return (
    <div className={`mb-4 flex flex-col gap-2 md:flex-row md:items-center md:gap-4 ${center ? "items-center text-center md:flex-col md:gap-1" : ""}`}>
      <h1 className="flex items-center gap-3 text-[28px] font-extrabold leading-9 tracking-tight text-[#112535] md:text-[34px] md:leading-10">
        {!center && <Icon name={icon} tone="teal" size={36} />}
        <span>{children}</span>
      </h1>
      {sub && <p className={`text-[15px] text-[#5B6676] ${center ? "" : "md:max-w-md md:border-l md:border-[#D0D5DD] md:pl-4"}`}>{sub}</p>}
    </div>
  );
}

function scopeLine(proj: CustomerProjection) {
  return `${proj.observedDealers} of ${proj.approvedDealers} approved dealers checked · captured ${stamp(proj.capturedAt)}`;
}

function ClaimBox({ proj, scope = true }: { proj: CustomerProjection; scope?: boolean }) {
  const good = proj.claim.kind === "lowest" || proj.claim.kind === "tied";
  return (
    <div className={`rounded-xl border p-4 ${good ? "border-[#2FB8A6] bg-[#E6F4F2]" : "border-[#D0D5DD] bg-[#F8F9FA]"}`}>
      <p className="flex items-center gap-3 text-[17px] font-bold leading-6 text-[#112535] md:text-[20px] md:leading-7">
        <Icon name={good ? "shield" : "info"} tone={good ? "teal" : "navy"} size={36} />
        <span>{proj.claim.text}</span>
      </p>
      {scope && <p className="mt-2 text-[14px] leading-5 text-[#263746]">{scopeLine(proj)}</p>}
    </div>
  );
}

function Savings({ proj }: { proj: CustomerProjection }) {
  const { kind, amount } = proj.claim;
  if ((kind !== "lowest" && kind !== "tied") || amount === null) return null;
  return (
    <div className="flex items-center gap-3 rounded-xl bg-[#E6F4F2] p-4">
      <Icon name={kind === "lowest" ? "down" : "check-circle"} tone="teal" size={36} />
      <p className="text-[#112535]">
        <span className="block text-[34px] font-extrabold leading-10 tabular-nums text-[#006B60]">{kind === "lowest" ? formatMoney(amount) : "Tied"}</span>
        <span className="block text-[14px] leading-5">{kind === "lowest" ? "below the next-lowest qualifying offer" : "with the lowest qualifying offer"}</span>
      </p>
    </div>
  );
}

function Facts({ proj }: { proj: CustomerProjection }) {
  const facts = [
    { icon: "car", text: `${proj.observedDealers} of ${proj.approvedDealers} approved dealers checked` },
    { icon: "calendar", text: `Captured ${stamp(proj.capturedAt)}` },
    { icon: "shield", text: `${proj.offers.length} offers with matching factory equipment` },
  ];
  return (
    <ul className="grid gap-2 md:grid-cols-3 md:gap-0 md:divide-x md:divide-[#D0D5DD]">
      {facts.map((f) => (
        <li key={f.icon} className="flex items-center gap-3 text-[14px] font-semibold leading-5 text-[#112535] md:justify-center md:px-3">
          <Icon name={f.icon} tone="navy" size={28} />
          {f.text}
        </li>
      ))}
    </ul>
  );
}

function MatchChip({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2 rounded-full bg-[#E6F4F2] px-3 py-1 text-[14px] font-semibold text-[#112535]">
      <Icon name="check-circle" tone="teal" size={20} />
      {children}
    </span>
  );
}

function ReviewOptions({ link }: { link: Proof["link"] }) {
  return (
    <div className="mt-3 print:hidden">
      <Btn to={link("/offer")} variant="primary" icon="tag">
        Ask us to review options
      </Btn>
    </div>
  );
}

function VehicleName({ proj, level = 1 }: { proj: CustomerProjection; level?: 1 | 2 }) {
  const H = level === 1 ? "h1" : "h2";
  return (
    <div>
      <p className="text-[20px] font-bold leading-6 text-[#112535]">
        {proj.vehicle.year} {proj.vehicle.oem}
      </p>
      <H className="text-[32px] font-extrabold leading-10 tracking-tight text-[#112535] lg:text-[38px] lg:leading-[44px]">
        {proj.vehicle.model} {proj.vehicle.trim} {proj.vehicle.drivetrain}
      </H>
      <p className="text-[15px] text-[#5B6676]">Stock {proj.vehicle.stock}</p>
    </div>
  );
}

function PriceBlock({ proj }: { proj: CustomerProjection }) {
  return (
    <div>
      <p className="text-[13px] font-semibold uppercase tracking-[0.06em] text-[#5B6676]">Our advertised price</p>
      <p className="text-[48px] font-extrabold leading-[56px] tabular-nums text-[#112535]">{formatMoney(proj.ourPrice)}</p>
      <p className="text-[13px] leading-5 text-[#5B6676]">Tax, title and registration are not included.</p>
    </div>
  );
}

const ART_CLEAN = "[&_img]:scale-[1.35] [&_img]:brightness-[1.04]";

function VehiclePicture({ proj }: { proj: CustomerProjection }) {
  const label = `${proj.vehicle.year} ${proj.vehicle.oem} ${modelLine(proj.vehicle)}`;
  return (
    <figure className="min-w-0 overflow-hidden rounded-xl border border-[#D0D5DD] bg-white">
      <div className="hidden md:block">
        <VehicleArt art={proj.vehicle.art} size="desktop" label={label} className={ART_CLEAN} />
      </div>
      <div className="md:hidden">
        <VehicleArt art={proj.vehicle.art} size="mobile" label={label} className={ART_CLEAN} />
      </div>
      <figcaption className="px-3 pb-2 text-[12px] text-[#5B6676]">Illustrative demo artwork, not a photo of this vehicle.</figcaption>
    </figure>
  );
}

function OfferTile({ offer }: { offer: CustomerOffer }) {
  return (
    <li className="flex items-center gap-3 rounded-xl border border-[#D0D5DD] bg-white p-3">
      <VehicleArt art={null} size="thumbnail" label={`${offer.dealerName} vehicle`} className="w-20 shrink-0 md:w-16 lg:w-24" />
      <div className="min-w-0 flex-1">
        <p className="text-[16px] font-bold leading-5 text-[#112535]">{offer.dealerName}</p>
        <p className="text-[12px] leading-4 text-[#5B6676]">{offer.matchSummary}</p>
        <p className="mt-1 flex flex-wrap items-center justify-between gap-x-2">
          <span className="text-[24px] font-extrabold tabular-nums text-[#112535]">{formatMoney(offer.comparablePrice)}</span>
          <span className={`rounded-md px-2 py-0.5 text-[13px] font-semibold tabular-nums ${offer.differenceFromOurs < 0 ? "bg-[#F8E1E6] text-[#8A1A2E]" : "bg-[#EEF0F3] text-[#344054]"}`}>
            {offer.differenceFromOurs === 0 ? "Same price" : offer.differenceFromOurs > 0 ? `${formatMoney(offer.differenceFromOurs)} more` : `${formatMoney(-offer.differenceFromOurs)} less`}
          </span>
        </p>
      </div>
    </li>
  );
}

function Overview({ proj, link }: Proof) {
  return (
    <div className="grid gap-4">
      <div className="flex flex-col gap-1 md:flex-row md:items-center md:gap-4">
        <p className="flex items-center gap-3 text-[32px] font-extrabold leading-10 tracking-tight text-[#112535]">
          <Icon name="layers" tone="teal" size={40} />
          MarketProof
        </p>
        <p className="text-[15px] text-[#5B6676] md:border-l md:border-[#D0D5DD] md:pl-4">Observed offers compared on the same factory equipment.</p>
      </div>
      <Card className="grid gap-4 p-3 md:p-4" as="div">
        <div className="grid gap-4 md:grid-cols-2">
          <VehiclePicture proj={proj} />
          <div className="grid min-w-0 content-center gap-3">
            <VehicleName proj={proj} />
            {proj.offers.length > 0 && (
              <p>
                <MatchChip>Matching trim and equipment</MatchChip>
              </p>
            )}
            <div className="grid items-center gap-3 lg:grid-cols-2">
              <PriceBlock proj={proj} />
              <Savings proj={proj} />
            </div>
            <Btn to={link("/compare")} variant="primary" icon="car">
              Compare vehicles
            </Btn>
          </div>
        </div>
        <ClaimBox proj={proj} scope={false} />
        <Facts proj={proj} />
      </Card>
      {proj.claim.kind === "higher" && <ReviewOptions link={link} />}
      {proj.offers.length > 0 && (
        <ul className="grid gap-3 md:grid-cols-3" aria-label="Lowest qualifying offers">
          {proj.offers.slice(0, 3).map((o) => (
            <OfferTile key={o.dealerName} offer={o} />
          ))}
        </ul>
      )}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Btn to={link("/equipment")} icon="document">
          Window sticker
        </Btn>
        <Btn to={link("/offer")} icon="calculator">
          Payments
        </Btn>
        <Btn to={link("/offer/new")} icon="scale">
          Compare an offer
        </Btn>
        <Btn to={link("/room")} icon="layers">
          Customer Room
        </Btn>
      </div>
      <p className="text-center text-[13px] text-[#5B6676]">
        Comparison covers qualifying observed offers only, not every vehicle for sale.{" "}
        <Link to={link("/source")} className={TEXT_LINK}>
          How we compare
        </Link>
      </p>
    </div>
  );
}

function SourceLink({ offer }: { offer: CustomerOffer }) {
  return offer.sourceLink ? (
    <a href={offer.sourceLink} target="_blank" rel="noreferrer" className={TEXT_LINK}>
      <Icon name="external" tone="teal" size={20} />
      Original listing
    </a>
  ) : (
    <span className="text-[13px] text-[#5B6676]">No public listing link (demo data)</span>
  );
}

type PriceRow = { own: true; price: Cents } | { own: false; price: Cents; offer: CustomerOffer };

function priceRows(proj: CustomerProjection): PriceRow[] {
  const rows: PriceRow[] = [{ own: true, price: proj.ourPrice }, ...proj.offers.map((offer) => ({ own: false as const, price: offer.comparablePrice, offer }))];
  return rows.sort((a, b) => a.price - b.price || Number(b.own) - Number(a.own));
}

function PriceList({ proj, sources = true, detail = true }: { proj: CustomerProjection; sources?: boolean; detail?: boolean }) {
  return (
    <ol className="overflow-hidden rounded-xl border border-[#D0D5DD] bg-white">
      {priceRows(proj).map((r, i) => (
        <li
          key={r.own ? "own" : r.offer.dealerName}
          className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-3 py-2 ${detail ? "md:grid-cols-[minmax(0,1fr)_160px_220px] md:px-4" : ""} ${r.own ? "bg-[#006B60] text-white" : i % 2 ? "bg-[#F4F6F7] text-[#112535]" : "text-[#112535]"}`}
        >
          <div className="min-w-0">
            <p className={`font-bold ${r.own && detail ? "text-[18px]" : "text-[15px]"}`}>{r.own ? `${SNAPSHOT.rooftopName} (this vehicle)` : r.offer.dealerName}</p>
            {detail && (
              <p className={`text-[12px] leading-4 ${r.own ? "text-white" : "text-[#5B6676]"}`}>
                {r.own ? `Stock ${proj.vehicle.stock}` : `${r.offer.distanceMiles} miles · ${r.offer.matchSummary} · captured ${stamp(r.offer.capturedAt)}`}
              </p>
            )}
            {!r.own && sources && <SourceLink offer={r.offer} />}
          </div>
          <div className={`text-right ${detail ? "md:contents" : ""}`}>
            <p className={`font-extrabold tabular-nums ${detail ? "text-[22px] md:text-right" : "text-[18px]"}`}>{formatMoney(r.price)}</p>
            <p className={`text-[13px] font-semibold tabular-nums ${detail ? "md:text-right md:text-[15px]" : ""}`}>
              {r.own ? <span className="inline-block rounded-full bg-white px-3 py-0.5 text-[#006B60]">Our price</span> : difference(r.offer.differenceFromOurs)}
            </p>
          </div>
        </li>
      ))}
    </ol>
  );
}

const METHOD =
  "Each price is the advertised price plus mandatory dealer charges not already included, with rebates that not every buyer qualifies for removed. Tax, title and registration are excluded. Only new vehicles with the same model year, model, trim, drivetrain and factory equipment qualify.";

function Compare({ proj, link }: Proof) {
  return (
    <div className="grid gap-4">
      <div className="grid items-center gap-4 md:grid-cols-2">
        <VehiclePicture proj={proj} />
        <div className="grid min-w-0 gap-3">
          <h1 className="text-[24px] font-extrabold leading-8 tracking-tight text-[#112535] lg:text-[30px] lg:leading-9">Price comparison: {modelLine(proj.vehicle)}</h1>
          <p className="text-[14px] text-[#5B6676]">{scopeLine(proj)}</p>
          <PriceBlock proj={proj} />
          <ClaimBox proj={proj} scope={false} />
          {proj.claim.kind === "higher" && <ReviewOptions link={link} />}
        </div>
      </div>
      <PriceList proj={proj} />
      <Card className="p-4">
        <CardHeader title="Prices at a glance" />
        <div className="mt-3">
          <PriceLadder
            caption="Comparable prices for this vehicle and each qualifying offer"
            points={[
              { key: "own", label: "This vehicle", value: proj.ourPrice, kind: "own" },
              ...proj.offers.map((o) => ({ key: o.dealerName, label: o.dealerName, value: o.comparablePrice, kind: "competitor" as const })),
            ]}
          />
        </div>
      </Card>
      <Notice>
        {METHOD} Offers can change or sell at any time; confirm availability before travelling.{" "}
        <Link to={link("/source")} className={TEXT_LINK}>
          Full methodology
        </Link>
      </Notice>
    </div>
  );
}

function Vehicles({ proj }: Proof) {
  return (
    <div>
      <Title icon="car" sub={`${proj.offers.length} qualifying offers, including any priced below ours. ${scopeLine(proj)}`}>Comparable vehicles</Title>
      <ul tabIndex={0} aria-label="Comparable vehicles" className={`flex snap-x snap-mandatory gap-3 overflow-x-auto pb-2 md:grid md:grid-cols-3 md:overflow-visible ${FOCUS}`}>
        {proj.offers.map((o) => (
          <li key={o.dealerName} className="flex w-[82%] shrink-0 snap-start flex-col overflow-hidden rounded-xl border border-[#D0D5DD] bg-white md:w-auto">
            <div className="bg-[#F4F6F7]">
              <VehicleArt art={null} size="thumbnail" label={`${o.dealerName} vehicle`} />
            </div>
            <div className="p-4">
              <h2 className="text-[18px] font-bold text-[#112535]">{o.dealerName}</h2>
              <p className="text-[13px] leading-5 text-[#5B6676]">
                {proj.vehicle.year} {proj.vehicle.model} {o.matchSummary}
              </p>
              <p className="mt-2 text-[32px] font-extrabold leading-10 tabular-nums text-[#112535]">{formatMoney(o.comparablePrice)}</p>
              <p className={`inline-block rounded-md px-2 py-0.5 text-[14px] font-semibold tabular-nums ${o.differenceFromOurs < 0 ? "bg-[#F8E1E6] text-[#8A1A2E]" : "bg-[#EEF0F3] text-[#344054]"}`}>{difference(o.differenceFromOurs)}</p>
              <p className="mt-2 text-[13px] leading-5 text-[#5B6676]">
                {o.distanceMiles} miles · captured {stamp(o.capturedAt)}
                <br />
                Availability as observed at capture; not confirmed now.
              </p>
              <SourceLink offer={o} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

const EQUIPMENT_TEXT: Record<EquipmentState, { text: string; icon: string; tone: "green" | "muted" | "blue" }> = {
  included: { text: "Included", icon: "check-circle", tone: "green" },
  absent: { text: "Confirmed absent", icon: "minus", tone: "muted" },
  unknown: { text: "Unknown", icon: "unknown", tone: "blue" },
};

function EquipmentCell({ state }: { state: EquipmentState }) {
  const s = EQUIPMENT_TEXT[state];
  return (
    <span className="inline-flex flex-col items-start gap-1 sm:flex-row sm:items-center sm:gap-2">
      <Icon name={s.icon} tone={s.tone} size={22} />
      <span className="text-[14px] leading-5">{s.text}</span>
    </span>
  );
}

const leaderOf = (position: VehiclePosition) => position.qualifying.find((q) => q.obs.id === position.priceLeaderId) ?? null;

function EquipmentTable({ position }: { position: VehiclePosition }) {
  const leader = leaderOf(position);
  return (
    <Card className="overflow-hidden" as="div">
      <table className="w-full table-fixed text-left">
        <caption className="sr-only">Factory equipment for this vehicle and the price leader</caption>
        <thead className="bg-[#EEF0F3] text-[14px] text-[#112535]">
          <tr>
            <th scope="col" className="w-[40%] p-2 md:px-4">
              Equipment
            </th>
            <th scope="col" className="bg-[#006B60] p-2 text-white">
              This vehicle
            </th>
            <th scope="col" className="p-2">
              {leader?.dealer.name ?? "Other offer"}
            </th>
          </tr>
        </thead>
        <tbody>
          {FEATURES.map((f) => (
            <tr key={f.key} className="border-t border-[#D0D5DD]">
              <th scope="row" className="p-2 text-[14px] font-bold leading-5 text-[#112535] md:px-4">
                <span className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
                  <Icon name={f.icon} tone="navy" size={22} />
                  {f.label}
                </span>
              </th>
              <td className="bg-[#E6F4F2] p-2">
                <EquipmentCell state={position.vehicle.equipment[f.key] ?? "unknown"} />
              </td>
              <td className="p-2">
                <EquipmentCell state={leader?.obs.equipment[f.key] ?? "unknown"} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function EquipmentVehicle({ art, label, tag, name, price, note, own = false }: { art: string | null; label: string; tag: string; name: string; price: string; note: string; own?: boolean }) {
  return (
    <div className={`grid min-w-0 content-start gap-2 rounded-xl border p-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:items-center ${own ? "border-2 border-[#006B60] bg-[#F3FAF9]" : "border-[#D0D5DD] bg-white"}`}>
      <VehicleArt art={art} size="thumbnail" label={label} className={own ? `mix-blend-multiply ${ART_CLEAN}` : ""} />
      <div className="min-w-0">
        <p className={`inline-block rounded-full px-3 py-0.5 text-[12px] font-bold uppercase ${own ? "bg-[#006B60] text-white" : "bg-[#EEF0F3] text-[#344054]"}`}>{tag}</p>
        <p className="mt-1 text-[15px] font-bold leading-5 text-[#112535]">{name}</p>
        <p className={`text-[24px] font-extrabold leading-8 tabular-nums md:text-[32px] md:leading-10 ${own ? "text-[#006B60]" : "text-[#112535]"}`}>{price}</p>
        <p className="text-[12px] text-[#5B6676]">{note}</p>
      </div>
    </div>
  );
}

function Equipment({ position, proj }: Proof) {
  const leader = leaderOf(position);
  return (
    <div className="grid gap-4">
      <Title center sub={leader ? `This vehicle and the lowest-priced qualifying offer, ${leader.dealer.name}.` : "No qualifying offer is available to compare against."}>Factory equipment</Title>
      <div className="grid grid-cols-2 gap-3">
        <EquipmentVehicle own art={proj.vehicle.art} label={modelLine(proj.vehicle)} tag="Our vehicle" name={`${proj.vehicle.year} ${modelLine(proj.vehicle)}`} price={formatMoney(proj.ourPrice)} note="Illustrative artwork" />
        <EquipmentVehicle art={null} label="Other dealer vehicle" tag="Other dealer" name={leader?.dealer.name ?? "No offer"} price={leader?.comparable != null ? formatMoney(leader.comparable) : "Unknown"} note="No photo available" />
      </div>
      <EquipmentTable position={position} />
      <div className="flex items-center gap-3 rounded-xl bg-[#E6F4F2] p-4 text-[#112535]">
        <Icon name="info" tone="teal" size={28} />
        <p className="text-[15px] font-semibold leading-6">
          Price alone does not establish that two vehicles are of equal value. No dollar value is assigned to any equipment. "Unknown" means it could not be verified, not that it is missing. Equipment shown is demo data; the OEM window sticker image is
          not provided in this preview.
        </p>
      </div>
    </div>
  );
}

function Source({ proj, link }: Proof) {
  return (
    <div className="grid gap-4">
      <Title icon="info">How we compare</Title>
      <div className="grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] md:items-start">
      <Card className="p-4">
        <dl>
          <KV k="Vehicle compared" v={`${proj.vehicle.year} ${proj.vehicle.oem} ${modelLine(proj.vehicle)}`} />
          <KV k="Dealers checked" v={`${proj.observedDealers} of ${proj.approvedDealers} approved dealers`} />
          <KV k="Qualifying offers" v={proj.offers.length} />
          <KV k="Captured" v={stamp(proj.capturedAt)} />
          <KV k="Comparison version" v={proj.revision} />
        </dl>
      </Card>
      <Card className="grid gap-4 p-4">
        <div>
          <CardHeader title="What is compared" />
          <p>New vehicles with the same model year, model, trim, drivetrain and factory equipment. Used, demonstrator, unavailable, duplicate and out-of-date listings are left out.</p>
        </div>
        <div>
          <CardHeader title="Fees and conditions" />
          <p>Mandatory dealer charges not already in the advertised price are added. Rebates that not every buyer qualifies for are removed. An offer with an unknown mandatory charge or condition is not compared. Tax, title and registration are excluded.</p>
        </div>
        <div>
          <CardHeader title="Scope" />
          <p>Statements apply only among qualifying observed offers from the approved dealers at the capture time. They do not cover the whole market, and prices and availability can change.</p>
        </div>
        <div>
          <CardHeader title="Sources" />
          <p>Demo data: these dealers and offers are synthetic, so no public listing links exist.</p>
        </div>
      </Card>
      </div>
      <Btn to={link("/compare")} variant="primary" icon="car">
        Compare vehicles
      </Btn>
    </div>
  );
}

type Method = "url" | "vin" | "file";
const METHODS: { value: Method; label: string; icon: string }[] = [
  { value: "url", label: "URL", icon: "link" },
  { value: "vin", label: "VIN", icon: "scan" },
  { value: "file", label: "File upload", icon: "upload" },
];
const MAX_BYTES = 10 * 1024 * 1024;

function urlError(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return "Enter a full web address beginning with https://";
  }
  if (url.protocol !== "https:") return "The address must begin with https://";
  if (url.username || url.password) return "Remove the user name or password from the address.";
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  const privateHost =
    !host.includes(".") || host.startsWith("[") || /(^|\.)(localhost|local|internal)$/.test(host) || /^(0|10|127)\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\./.test(host);
  return privateHost ? "Private or local addresses are not accepted." : null;
}

function fileError(file: File | null): string | null {
  if (!file) return "Choose a PDF, JPG or PNG file.";
  if (!["application/pdf", "image/jpeg", "image/png"].includes(file.type) || !/\.(pdf|jpe?g|png)$/i.test(file.name)) return "Only PDF, JPG and PNG files are accepted.";
  if (file.size === 0) return "That file is empty.";
  return file.size > MAX_BYTES ? "The file is larger than 10 MB." : null;
}

const vinError = (vin: string) => (/^[A-HJ-NPR-Z0-9]{17}$/i.test(vin.trim()) ? null : "A VIN has 17 letters and numbers and never uses I, O or Q.");

function OfferIntake({ link }: Proof) {
  const navigate = useNavigate();
  const [method, setMethod] = useState<Method>("url");
  const [url, setUrl] = useState("");
  const [vin, setVin] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [consent, setConsent] = useState(false);
  const [tried, setTried] = useState(false);
  const inputError = method === "url" ? urlError(url) : method === "vin" ? vinError(vin) : fileError(file);
  const showError = inputError !== null && (tried || (method === "file" && file !== null));
  const input = `mt-1 block min-h-[44px] w-full min-w-0 rounded-lg border border-[#98A2B3] bg-white px-3 py-2 text-[16px] font-normal ${FOCUS}`;
  const field = { "aria-invalid": showError, "aria-describedby": showError ? "offer-input-error" : undefined };

  const onTabKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = METHODS[(METHODS.findIndex((m) => m.value === method) + step + METHODS.length) % METHODS.length].value;
    setMethod(next);
    setTried(false);
    document.getElementById(`offer-tab-${next}`)?.focus();
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!inputError && consent) navigate(link("/offer/review"), { state: { method } });
  };

  return (
    <div className="mx-auto max-w-2xl">
      <Title sub="See how another advertised offer compares with this vehicle.">Compare an offer</Title>
      <Card className="p-4">
        <form noValidate onSubmit={submit} className="grid gap-4">
          <div role="tablist" aria-label="How to share the offer" onKeyDown={onTabKey} className="grid grid-cols-3 gap-1 rounded-lg border border-[#D0D5DD] bg-[#F4F6F7] p-1">
            {METHODS.map((m) => {
              const on = m.value === method;
              return (
                <button
                  key={m.value}
                  id={`offer-tab-${m.value}`}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  aria-controls="offer-panel"
                  tabIndex={on ? 0 : -1}
                  onClick={() => {
                    setMethod(m.value);
                    setTried(false);
                  }}
                  className={`flex min-h-[44px] items-center justify-center gap-2 rounded-md px-2 text-[14px] font-semibold ${FOCUS} ${on ? "bg-[#006B60] text-white" : "text-[#263746]"}`}
                >
                  <Icon name={m.icon} tone={on ? "white" : "navy"} size={20} />
                  {m.label}
                </button>
              );
            })}
          </div>
          <div id="offer-panel" role="tabpanel" aria-labelledby={`offer-tab-${method}`}>
            {method === "url" && (
              <label className="block font-semibold text-[#112535]">
                Listing address
                <input type="url" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" className={input} {...field} />
                <span className="mt-1 block text-[13px] font-normal text-[#5B6676]">We do not fetch links in this preview.</span>
              </label>
            )}
            {method === "vin" && (
              <label className="block font-semibold text-[#112535]">
                VIN of the other vehicle
                <input value={vin} onChange={(e) => setVin(e.target.value)} maxLength={17} autoCapitalize="characters" autoComplete="off" className={`${input} uppercase`} {...field} />
              </label>
            )}
            {method === "file" && (
              <label className="block font-semibold text-[#112535]">
                Offer or quote (PDF, JPG or PNG, up to 10 MB)
                <input type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className={input} {...field} />
                <span className="mt-1 block text-[13px] font-normal text-[#5B6676]">The file stays on your device in this preview.</span>
              </label>
            )}
            {showError && (
              <p id="offer-input-error" role="alert" className="mt-2 flex items-center gap-2 text-[14px] font-semibold text-[#8A1A2E]">
                <Icon name="alert" tone="red" size={20} />
                {inputError}
              </p>
            )}
          </div>
          <Notice icon="lock">Purpose: what you share is used only to compare that offer with this vehicle. Remove names, account numbers and other personal details first. Nothing is uploaded or fetched in this preview.</Notice>
          <div>
            <label className="flex min-h-[44px] items-start gap-3 py-2">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className={`mt-0.5 h-5 w-5 shrink-0 accent-[#006B60] ${FOCUS}`} />
              <span>I have permission to share this offer and agree to its use for this comparison.</span>
            </label>
            {tried && !consent && (
              <p role="alert" className="text-[14px] font-semibold text-[#8A1A2E]">
                Please confirm permission before continuing.
              </p>
            )}
          </div>
          <Btn type="submit" variant="primary">
            Continue to review
          </Btn>
        </form>
      </Card>
    </div>
  );
}

interface OfferValues {
  advertised: string;
  fee: string;
  rebate: string;
  vehicle: string;
}
type OfferKey = keyof OfferValues;

const sampleOffer = (): OfferValues => ({
  advertised: String(RAW.offer_case.other_advertised),
  fee: String(RAW.offer_case.mandatory_fee),
  rebate: String(RAW.offer_case.ineligible_conditional_rebate),
  vehicle: "2027 QX60 LUXE AWD",
});

const parseMoney = (s: string): Cents | null => {
  const clean = s.replace(/[$,\s]/g, "");
  return /^\d{1,7}(\.\d{1,2})?$/.test(clean) ? dollars(Number(clean)) : null;
};

function OfferReview({ link }: Proof) {
  const navigate = useNavigate();
  const incoming = useLocation().state as { method?: Method } | null;
  const [values, setValues] = useState<OfferValues>(sampleOffer);
  const [edited, setEdited] = useState<Partial<Record<OfferKey, boolean>>>({});
  const [reviewed, setReviewed] = useState(false);
  const [tried, setTried] = useState(false);
  const source = incoming?.method === "url" || incoming?.method === "vin" ? "demo sample value" : "read from document";
  const bad = (k: "advertised" | "fee" | "rebate") => (k === "advertised" || values[k].trim() !== "") && parseMoney(values[k]) === null;
  const invalid = bad("advertised") || bad("fee") || bad("rebate");
  const fields: { key: OfferKey; label: string; money: boolean }[] = [
    { key: "vehicle", label: "Vehicle", money: false },
    { key: "advertised", label: "Advertised price", money: true },
    { key: "fee", label: "Mandatory fee not in the price", money: true },
    { key: "rebate", label: "Rebate in the price that you do not qualify for", money: true },
  ];

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (reviewed && !invalid) navigate(link("/offer/result"), { state: { values, edited: Object.keys(edited).length > 0 } });
  };

  return (
    <div className="mx-auto max-w-2xl">
      <Title sub="Check each value and correct anything that is wrong.">Review the other offer</Title>
      <Notice icon="info">Demo: this is a fixed sample extraction. Nothing you provided was uploaded or read.</Notice>
      <Card className="mt-3 p-4">
        <form noValidate onSubmit={submit} className="grid gap-4">
          {fields.map((f) => {
            const error = f.money && bad(f.key as "advertised" | "fee" | "rebate");
            const unknown = values[f.key].trim() === "";
            return (
              <label key={f.key} className="block font-semibold text-[#112535]">
                {f.label}
                <input
                  value={values[f.key]}
                  inputMode={f.money ? "decimal" : "text"}
                  placeholder="Unknown"
                  aria-invalid={error}
                  onChange={(e) => {
                    setValues((v) => ({ ...v, [f.key]: e.target.value }));
                    setEdited((d) => ({ ...d, [f.key]: true }));
                    setReviewed(false);
                  }}
                  className={`mt-1 block min-h-[44px] w-full rounded-lg border border-[#98A2B3] px-3 text-[16px] font-normal tabular-nums ${FOCUS}`}
                />
                <span className="mt-1 block text-[13px] font-normal text-[#5B6676]">
                  Source: {edited[f.key] ? "entered by you" : source}
                  {f.money && " · US dollars"}
                  {unknown && " · Unknown"}
                </span>
                {error && (
                  <span role="alert" className="block text-[14px] text-[#8A1A2E]">
                    {f.key === "advertised" ? "Enter the advertised price as a dollar amount." : "Enter a dollar amount, 0 if none, or leave blank if unknown."}
                  </span>
                )}
              </label>
            );
          })}
          <div>
            <p className="font-semibold text-[#112535]">Factory equipment</p>
            <p className="mt-1 flex items-center gap-2">
              <Icon name="unknown" tone="blue" size={22} />
              Unknown
            </p>
            <p className="text-[13px] text-[#5B6676]">The offer does not establish its factory equipment, so this can only be a price-only comparison.</p>
          </div>
          <div>
            <label className="flex min-h-[44px] items-start gap-3 py-2">
              <input type="checkbox" checked={reviewed} onChange={(e) => setReviewed(e.target.checked)} className={`mt-0.5 h-5 w-5 shrink-0 accent-[#006B60] ${FOCUS}`} />
              <span>I reviewed these values</span>
            </label>
            {tried && !reviewed && (
              <p role="alert" className="text-[14px] font-semibold text-[#8A1A2E]">
                Confirm that you reviewed the values before seeing the result.
              </p>
            )}
          </div>
          <Btn type="submit" variant="primary">
            Show comparison
          </Btn>
        </form>
      </Card>
    </div>
  );
}

function OfferSide({
  heading,
  icon,
  tint,
  art,
  label,
  name,
  dealer,
  priceLabel,
  price,
  children,
}: {
  heading: string;
  icon: string;
  tint: string;
  art: string | null;
  label: string;
  name: string;
  dealer: string;
  priceLabel: string;
  price: string;
  children: ReactNode;
}) {
  return (
    <Card className="overflow-hidden">
      <h2 className={`flex items-center gap-3 px-4 py-3 text-[22px] font-extrabold text-[#112535] ${tint}`}>
        <Icon name={icon} tone="navy" size={32} />
        {heading}
      </h2>
      <div className="grid gap-3 p-4 sm:grid-cols-2 sm:items-center">
        <VehicleArt art={art} size="thumbnail" label={label} className={`rounded-lg border border-[#EEF0F3] ${art ? ART_CLEAN : ""}`} />
        <div className="min-w-0">
          <p className="text-[18px] font-extrabold leading-6 text-[#112535]">{name}</p>
          <p className="text-[13px] text-[#5B6676]">{dealer}</p>
          <p className="mt-2 text-[12px] font-semibold uppercase tracking-[0.06em] text-[#5B6676]">{priceLabel}</p>
          <p className="text-[36px] font-extrabold leading-[44px] tabular-nums text-[#112535]">{price}</p>
        </div>
      </div>
      <dl className="border-t border-[#EEF0F3] px-4 py-1">{children}</dl>
    </Card>
  );
}

function OfferResult({ proj, link }: Proof) {
  const incoming = useLocation().state as { values?: OfferValues; edited?: boolean } | null;
  const values = incoming?.values ?? sampleOffer();
  const advertised = parseMoney(values.advertised) ?? dollars(RAW.offer_case.other_advertised);
  const fee = parseMoney(values.fee);
  const rebate = parseMoney(values.rebate);
  const result = compareOffer({ ourPrice: proj.ourPrice, advertised, mandatoryFee: fee, ineligibleRebate: rebate, equipmentKnown: false });
  const d = result.difference;
  const headline = d === null ? "Comparison incomplete" : d > 0 ? `${formatMoney(d)} less here` : d < 0 ? `${formatMoney(-d)} less on the other offer` : "Same adjusted price";
  const shown = (c: Cents | null) => (c === null ? "Unknown" : formatMoney(c));
  return (
    <div className="grid gap-4">
      <Title icon="scale" sub={incoming?.values ? "Based on the values you reviewed." : "Sample offer. You have not reviewed these values yet."}>Offer comparison</Title>
      <div className="grid gap-4 md:grid-cols-2">
        <OfferSide heading="Our vehicle" icon="shield" tint="bg-[#E6F4F2]" art={proj.vehicle.art} label={modelLine(proj.vehicle)} name={`${proj.vehicle.year} ${modelLine(proj.vehicle)}`} dealer={SNAPSHOT.rooftopName} priceLabel="Price" price={formatMoney(proj.ourPrice)}>
          <KV k="Advertised price" v={formatMoney(proj.ourPrice)} />
          <KV k="Comparable price" v={formatMoney(proj.ourPrice)} />
        </OfferSide>
        <OfferSide heading="Other offer" icon="layers" tint="bg-[#EEF4FA]" art={null} label="Other offer vehicle" name={values.vehicle || "Vehicle unknown"} dealer="Dealer not verified" priceLabel="Advertised price" price={formatMoney(advertised)}>
          <KV k="Advertised price" v={formatMoney(advertised)} />
          <KV k="Plus mandatory fee" v={shown(fee)} />
          <KV k="Plus rebate you do not qualify for" v={shown(rebate)} />
          <KV k="Adjusted price" v={shown(result.adjusted)} />
          <KV k="Factory equipment" v="Unknown" />
        </OfferSide>
      </div>
      <div className={`flex flex-col gap-3 rounded-xl border p-4 md:flex-row md:items-center md:gap-6 md:p-6 ${d !== null && d > 0 ? "border-[#2FB8A6] bg-[#E6F4F2]" : "border-[#D0D5DD] bg-white"}`} role="status">
        <p className="flex items-center gap-3 text-[20px] font-bold leading-6 text-[#112535] md:max-w-[200px] md:border-r md:border-[#D0D5DD] md:pr-6">
          <Icon name="scale" tone="teal" size={40} />
          Adjusted comparison
        </p>
        <div className="min-w-0">
          <p className="text-[36px] font-extrabold leading-[44px] tabular-nums text-[#112535] lg:text-[48px] lg:leading-[56px]">{headline}</p>
          <p className="mt-1">{result.statement}</p>
          {result.priceOnly && <p className="mt-2 font-semibold text-[#112535]">Price-only comparison: equipment unknown, not an exact match</p>}
        </div>
      </div>
      {result.adjusted !== null && (
        <p className="text-[14px] tabular-nums">
          {formatMoney(advertised)} advertised + {shown(fee)} fee + {shown(rebate)} ineligible rebate = {formatMoney(result.adjusted)} adjusted, against our {formatMoney(proj.ourPrice)}.
        </p>
      )}
      <p className="text-[13px] text-[#5B6676]">
        {incoming?.edited ? "Includes values entered by you." : "Demo sample values."} The dealership has not verified this offer. Tax, title and registration are excluded.
      </p>
      <div className="flex flex-wrap gap-2">
        {d !== null && d < 0 && (
          <Btn to={link("/offer")} variant="primary" icon="tag">
            Ask us to review options
          </Btn>
        )}
        <Btn to={link("/offer/review")} icon="edit">
          Correct values
        </Btn>
        <Btn to={link("/compare")} icon="car">
          Compare vehicles
        </Btn>
      </div>
    </div>
  );
}

function Placeholder({ icon, title, image, children }: { icon: string; title: string; image?: string; children?: ReactNode }) {
  return (
    <Card className="p-4">
      <h2 className="flex items-center gap-2 text-[17px] font-semibold text-[#112535]">
        <Icon name={icon} tone="navy" size={24} />
        {title}
      </h2>
      {image && <img src={stateUrl(image)} alt="" className="mt-2 h-28 w-full object-contain" />}
      <p className="mt-2 font-semibold text-[#5B6676]">Not provided in this preview</p>
      {children && <p className="text-[13px] text-[#5B6676]">{children}</p>}
    </Card>
  );
}

function PersonalOffer({ position, proj, link, stale }: Proof) {
  const compared = !stale && proj.offers.length > 0;
  return (
    <div className="grid gap-4">
      <Title icon="tag" sub={`${proj.vehicle.year} ${proj.vehicle.oem} ${modelLine(proj.vehicle)} · Stock ${proj.vehicle.stock}`}>Your offer</Title>
      {stale && <Notice tone="unavailable">The last capture was {stamp(proj.capturedAt)}. Confirm the price with the dealership.</Notice>}
      <div className={`grid gap-4 lg:items-start ${compared ? "lg:grid-cols-2" : "lg:grid-cols-1"}`}>
        <div className={`grid min-w-0 content-start gap-3 ${compared ? "" : "md:grid-cols-2"}`}>
          <VehiclePicture proj={proj} />
          <Card className="grid content-start gap-3 p-4" as="div">
            <PriceBlock proj={proj} />
            {compared && <ClaimBox proj={proj} />}
          </Card>
        </div>
        {compared && (
          <div className="grid min-w-0 content-start gap-3">
            <h2 className="text-[22px] font-extrabold text-[#112535]">Market comparison</h2>
            <PriceList proj={proj} sources={false} detail={false} />
            <h2 className="text-[22px] font-extrabold text-[#112535]">Factory equipment</h2>
            <EquipmentTable position={position} />
          </div>
        )}
      </div>
      <Card className="overflow-hidden">
        <h2 className="bg-[#EEF0F3] px-4 py-3 text-[22px] font-extrabold text-[#112535]">Your next steps</h2>
        <div className="grid gap-3 p-3 sm:grid-cols-2 lg:grid-cols-5">
          <Placeholder icon="play" title="Vehicle video" image="video_unavailable" />
          <Placeholder icon="calculator" title="Payment estimate">
            An estimate needs real terms, which are disclosed with it.
          </Placeholder>
          <Placeholder icon="swap" title="Trade estimate" />
          <Placeholder icon="person" title="Salesperson contact" image="employee_placeholder" />
          <Placeholder icon="document" title="Window sticker">
            <Link to={link("/equipment")} className={TEXT_LINK}>
              View equipment comparison
            </Link>
          </Placeholder>
        </div>
      </Card>
      <div className="flex flex-wrap gap-2">
        <Btn to={link("/offer/new")} variant="primary" icon="scale">
          Compare an offer
        </Btn>
        <Btn to={link("/room")} icon="layers">
          Customer Room
        </Btn>
      </div>
    </div>
  );
}

function RoomTile({ to, icon, label }: { to: string; icon: string; label: string }) {
  return (
    <Link to={to} className={`flex min-h-[64px] items-center gap-2 rounded-xl border border-[#D0D5DD] bg-white px-3 text-[15px] font-bold leading-5 text-[#112535] ${FOCUS}`}>
      <Icon name={icon} tone="teal" size={28} />
      <span className="min-w-0 flex-1">{label}</span>
      <Icon name="chevron" tone="muted" size={20} />
    </Link>
  );
}

function Room({ proj, link }: Proof) {
  const good = proj.claim.kind === "lowest" || proj.claim.kind === "tied";
  return (
    <div className="mx-auto grid max-w-2xl gap-3">
      <h1 className="text-[28px] font-extrabold leading-9 tracking-tight text-[#112535] md:text-[34px] md:leading-10">Your Customer Room</h1>
      <Card className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-center gap-3 p-3" as="div">
        <div>
          <VehicleArt art={proj.vehicle.art} size="mobile" label={modelLine(proj.vehicle)} className={ART_CLEAN} />
          <p className="text-[12px] leading-4 text-[#5B6676]">Illustrative artwork</p>
        </div>
        <div className="min-w-0">
          <p className="text-[15px] font-bold text-[#112535]">
            {proj.vehicle.year} {proj.vehicle.oem}
          </p>
          <p className="text-[20px] font-extrabold leading-6 text-[#112535] md:text-[28px] md:leading-9">{modelLine(proj.vehicle)}</p>
          <p className="text-[13px] text-[#5B6676]">Stock {proj.vehicle.stock}</p>
          <p className="mt-1 text-[24px] font-extrabold tabular-nums text-[#112535]">{formatMoney(proj.ourPrice)}</p>
        </div>
      </Card>
      {good && <ClaimBox proj={proj} />}
      <div className="grid grid-cols-2 gap-2">
        <RoomTile to={link("/equipment")} icon="document" label="Window sticker" />
        <RoomTile to={link("")} icon="layers" label="MarketProof" />
        <RoomTile to={link("/offer")} icon="calculator" label="Payments" />
        <RoomTile to={link("/offer/new")} icon="scale" label="Compare another offer" />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Placeholder icon="play" title="Vehicle video" />
        <Placeholder icon="person" title="Salesperson contact" image="employee_placeholder" />
      </div>
      <Card className="p-4">
        <p>This opens the dealership's existing AutoFILM Customer Room, for you and this vehicle only. It is not a new account.</p>
        <ul className="mt-3 list-disc space-y-1 pl-5">
          <li>The link is short-lived and limited to this customer and vehicle.</li>
          <li>The dealership can revoke it, and you can ask them to.</li>
          <li>It is shared only with your consent.</li>
        </ul>
        <div className="mt-4">
          <Btn variant="primary" icon="layers" disabled disabledReason="Not connected in preview">
            Open Customer Room
          </Btn>
        </div>
      </Card>
    </div>
  );
}

function MobileView({ proj, link }: Proof) {
  return (
    <div className="mx-auto grid max-w-[430px] gap-3">
      <div>
        <VehicleArt art={proj.vehicle.art} size="mobile" label={modelLine(proj.vehicle)} className={`rounded-xl border border-[#D0D5DD] bg-white ${ART_CLEAN}`} />
        <p className="mt-1 text-center text-[12px] text-[#5B6676]">Illustrative demo artwork, not a photo of this vehicle.</p>
      </div>
      <h1 className="text-center text-[24px] font-extrabold leading-8 text-[#112535]">
        {proj.vehicle.year} {proj.vehicle.oem} {proj.vehicle.model} {proj.vehicle.trim} {proj.vehicle.drivetrain}
      </h1>
      <p className="-mt-3 text-center text-[13px] text-[#5B6676]">Stock {proj.vehicle.stock}</p>
      <Card className="grid gap-3 p-3 text-center" as="div">
        <PriceBlock proj={proj} />
        <div className="text-left">
          <ClaimBox proj={proj} />
        </div>
      </Card>
      {proj.claim.kind === "higher" && <ReviewOptions link={link} />}
      <h2 className="text-[20px] font-bold text-[#112535]">All qualifying prices</h2>
      <PriceList proj={proj} sources={false} detail={false} />
      <p className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-[#263746]">
        <span>Matching equipment · {proj.offers.length} qualifying offers · No public listing links (demo data)</span>
        <Link to={link("/source")} className={TEXT_LINK}>
          Source details
        </Link>
      </p>
      <Btn to={link("/compare")} variant="primary" icon="car">
        Compare vehicles
      </Btn>
      <Btn icon="share" disabled disabledReason="Sharing creates a scoped link; disabled in preview" className="w-full">
        Share
      </Btn>
    </div>
  );
}

function PrintView({ proj }: Proof) {
  const checked = [
    { icon: "car", title: "Dealers", text: `${proj.observedDealers} of ${proj.approvedDealers} approved dealers` },
    { icon: "layers", title: "Trim and equipment", text: "Matching factory equipment" },
    { icon: "tag", title: "Pricing", text: "Fees and conditions adjusted" },
    { icon: "calendar", title: "Date captured", text: stamp(proj.capturedAt) },
  ];
  return (
    <article className="mx-auto max-w-[8.5in] rounded-xl border border-[#D0D5DD] bg-white p-4 sm:p-8 print:max-w-none print:rounded-none print:border-0 print:p-0">
      <style>{"@media print { @page { size: letter; margin: 0.5in; } }"}</style>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <p className="text-[13px] text-[#5B6676]">Letter layout</p>
        <Btn onClick={() => window.print()} variant="primary" icon="print">
          Print
        </Btn>
      </div>
      <header className="border-b-2 border-[#112535] pb-3">
        <p className="font-semibold text-[#112535]">{SNAPSHOT.rooftopName} · MarketProof · Demo data</p>
        <p className="flex items-center gap-2 text-[28px] font-extrabold leading-9 text-[#112535]">
          <Icon name="layers" tone="teal" size={32} />
          Your MarketProof report
        </p>
        <p className="text-[13px]">
          Stock {proj.vehicle.stock} · Comparison version {proj.revision} · {scopeLine(proj)}
        </p>
      </header>
      <div className="mt-3 grid break-inside-avoid gap-3 sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] print:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="grid grid-cols-2 items-center gap-2 rounded-xl border border-[#D0D5DD] p-2">
          <div>
            <VehicleArt art={proj.vehicle.art} size="mobile" label={modelLine(proj.vehicle)} className={ART_CLEAN} />
            <p className="text-[11px] leading-4 text-[#5B6676]">Illustrative artwork</p>
          </div>
          <h1 className="text-[18px] font-extrabold leading-6 text-[#112535]">
            {proj.vehicle.year} {proj.vehicle.oem} {modelLine(proj.vehicle)}
          </h1>
        </div>
        <div className="rounded-xl border border-[#2FB8A6] bg-[#E6F4F2] p-3">
          <p className="text-[12px] font-semibold uppercase tracking-[0.06em] text-[#112535]">Our advertised price</p>
          <p className="text-[36px] font-extrabold leading-[44px] tabular-nums text-[#112535]">{formatMoney(proj.ourPrice)}</p>
          <p className="text-[12px] leading-4 text-[#263746]">Tax, title and registration are not included.</p>
        </div>
      </div>
      <p className="mt-3 text-[17px] font-semibold text-[#112535]">{proj.claim.text}</p>
      <div className="mt-3 overflow-x-auto print:overflow-visible">
        <table className="w-full text-left text-[13px] leading-5">
          <caption className="sr-only">All qualifying prices</caption>
          <thead>
            <tr className="border-b border-[#112535]">
              <th scope="col" className="py-1 pr-2">
                Dealer
              </th>
              <th scope="col" className="py-1 pr-2 text-right">
                Price
              </th>
              <th scope="col" className="py-1 pr-2">
                Difference
              </th>
              <th scope="col" className="py-1">
                Captured and source
              </th>
            </tr>
          </thead>
          <tbody>
            {priceRows(proj).map((r) => (
              <tr key={r.own ? "own" : r.offer.dealerName} className={`break-inside-avoid border-b border-[#D0D5DD] ${r.own ? "bg-[#E6F4F2] font-semibold" : ""}`}>
                <th scope="row" className="py-1.5 pr-2 font-semibold">
                  {r.own ? `${SNAPSHOT.rooftopName} (this vehicle)` : r.offer.dealerName}
                </th>
                <td className="py-1.5 pr-2 text-right tabular-nums">{formatMoney(r.price)}</td>
                <td className="py-1.5 pr-2 tabular-nums">{r.own ? "Our price" : difference(r.offer.differenceFromOurs)}</td>
                <td className="break-words py-1.5">
                  {r.own ? stamp(proj.capturedAt) : `${stamp(r.offer.capturedAt)} · ${r.offer.sourceLink ?? "No public listing link (demo data)"}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <section className="mt-4 break-inside-avoid rounded-xl border border-[#D0D5DD] p-3">
        <h2 className="text-[17px] font-bold text-[#112535]">What was checked</h2>
        <ul className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4 print:grid-cols-4">
          {checked.map((c) => (
            <li key={c.title} className="flex items-start gap-2 text-[12px] leading-4">
              <Icon name={c.icon} tone="navy" size={24} />
              <span>
                <span className="block font-bold text-[#112535]">{c.title}</span>
                {c.text}
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section className="mt-4 text-[13px] leading-5">
        <h2 className="font-semibold text-[#112535]">Conditions</h2>
        <p>{METHOD}</p>
        <p className="mt-2">Source statement: comparison among qualifying observed offers from approved dealers at the capture times above, not the whole market. These dealers and offers are synthetic demo data. Prices and availability can change.</p>
        <p className="mt-2">QR codes are added only from an approved share link.</p>
      </section>
    </article>
  );
}

function StatusView({ proj, link }: Proof) {
  const reason = proj.offers.length
    ? "The last observations are too old to support a current price comparison."
    : "No qualifying matching offers were observed for this vehicle.";
  return (
    <div className="mx-auto max-w-2xl">
      <Card className="p-5">
        <Icon name={proj.offers.length ? "clock" : "unknown"} tone="navy" size={32} />
        <h1 className="mt-2 text-[24px] font-bold leading-8 text-[#112535]">Comparison unavailable</h1>
        <p className="mt-2">{reason}</p>
        <dl className="mt-3">
          <KV k="Vehicle" v={`${proj.vehicle.year} ${proj.vehicle.oem} ${modelLine(proj.vehicle)}`} />
          <KV k="Stock" v={proj.vehicle.stock} />
          <KV k="Last captured" v={stamp(proj.capturedAt)} />
        </dl>
        <p className="mt-3 text-[14px] text-[#5B6676]">No statement about market position is made. A new paid search is never started automatically.</p>
        <div className="mt-4 flex flex-wrap items-start gap-3">
          <Btn icon="refresh" disabled disabledReason="Not connected in preview">
            Ask the dealership to refresh
          </Btn>
          <Btn to={link("/source")} icon="info">
            How we compare
          </Btn>
        </div>
      </Card>
    </div>
  );
}
