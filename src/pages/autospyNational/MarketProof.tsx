import { useEffect, useState, type FormEvent, type KeyboardEvent, type ReactNode, type ComponentProps, type CSSProperties } from "react";
import { Link, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import { dollars, formatMoney, positionVehicle, type Cents, type EquipmentState, type VehiclePosition } from "@/lib/autospyNational/engine";
import { AS_OF, DEALERS, FEATURES, OBSERVATIONS, POSITIONS, RAW, SNAPSHOT, positionByStock } from "@/lib/autospyNational/fixture";
import { buildCustomerProjection, compareOffer, type CustomerOffer, type CustomerProjection } from "@/lib/autospyNational/projection";
import { Btn, Card, CardHeader, DemoBadge, Icon, KV, Money, Notice, VehicleArt, fmtDate, fmtTime, stateUrl } from "@/components/autospyNational/ui";
import { PriceLadder } from "@/components/autospyNational/charts";
import { DealerShell, PageTitle } from "@/components/autospyNational/Shell";
import { usePreview } from "@/pages/autospyNational/data";
import { CUSTOMER_NOTE, HeaderIconButton, MButton, MCard, MobileHeader, MobileTabs, MobileTitle, useIsMobile } from "@/components/autospyNational/mobile";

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

const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const word = (n: number) => WORDS[n] ?? String(n);
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const carName = (v: CustomerProjection["vehicle"]) => `${v.model} ${v.trim} ${v.drivetrain}`;
const versusOurs = (c: Cents) => (c === 0 ? "Same as ours" : `${formatMoney(c, { signed: true })} vs. ours`);

function PhoneScreen({ proj, title, sub, children }: { proj: CustomerProjection; title: string; sub?: ReactNode; children: ReactNode }) {
  return (
    <>
      <div className="-mt-2">
        <MobileTitle store={SNAPSHOT.rooftopName} asOf={proj.capturedAt} title={title} sub={sub} />
      </div>
      <div className={`flex flex-col gap-3 px-4 pb-6 ${sub ? "pt-[7px]" : "pt-3"}`}>{children}</div>
    </>
  );
}

const PHONE_NOTE = {
  info: { bg: "bg-[#EAF1F7]", icon: "info", tone: "navy" },
  success: { bg: "bg-[#E8F3EF]", icon: "check-circle", tone: "teal" },
  warn: { bg: "bg-[#FBF3E1]", icon: "alert", tone: "navy" },
} as const;

function PhoneNote({ tone = "info", children, more }: { tone?: keyof typeof PHONE_NOTE; children: ReactNode; more?: ReactNode }) {
  const n = PHONE_NOTE[tone];
  const [open, setOpen] = useState(false);
  const cls = `flex min-h-[50px] w-full items-start gap-3 rounded-[10px] py-[10px] pl-3 pr-3.5 text-left text-[13px] font-medium leading-[18px] text-[#112535] ${n.bg}`;
  const body = (
    <>
      <Icon name={n.icon} tone={n.tone} size={23} className="-ml-px mt-0.5" />
      <span className="-ml-0.5 min-w-0 flex-1 self-center">{children}</span>
    </>
  );
  if (!more) return <div className={cls}>{body}</div>;
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={`${cls} ${FOCUS}`}>
        {body}
      </button>
      {open && <p className="pt-2 text-[13px] leading-[18px] text-[#5B6676]">{more}</p>}
    </div>
  );
}

function PhoneButton(props: ComponentProps<typeof MButton>) {
  return (
    <div className="[&>*]:!pb-1.5 [&>*]:!text-[15px]">
      <MButton {...props} />
    </div>
  );
}

interface PhoneRow {
  icon: string;
  title: string;
  sub: string;
  to?: string;
  detail?: ReactNode;
}

function PhoneList({ rows, label }: { rows: PhoneRow[]; label: string }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <MCard label={label} className="px-3 py-[5px]">
      <ul>
        {rows.map((r, i) => {
          const expanded = open === r.title;
          const body = (
            <>
              <Icon name={r.icon} tone="teal" size={24} />
              <span className={`flex min-w-0 flex-1 items-center gap-2 self-stretch pb-[11px] pt-[5px] ${i ? "border-t border-[#E4E7EC]" : ""}`}>
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-semibold leading-5 text-[#112535]">{r.title}</span>
                  <span className="mt-px block text-[11px] leading-4 text-[#5B6676]">{r.sub}</span>
                </span>
                <Icon name={expanded ? "chevron-down" : "chevron"} tone="navy" size={20} />
              </span>
            </>
          );
          const cls = `flex min-h-[54px] w-full items-center gap-3 text-left ${FOCUS}`;
          return (
            <li key={r.title}>
              {r.to ? (
                <Link to={r.to} className={cls}>
                  {body}
                </Link>
              ) : (
                <button type="button" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : r.title)} className={cls}>
                  {body}
                </button>
              )}
              {expanded && <p className="pb-2 pl-9 text-[13px] leading-[18px] text-[#263746]">{r.detail}</p>}
            </li>
          );
        })}
      </ul>
    </MCard>
  );
}

function PhoneRows({ rows, label }: { rows: { k: string; v: string; vClass?: string }[]; label: string }) {
  return (
    <MCard label={label} className="px-3 py-[7px]">
      <dl>
        {rows.map((r, i) => (
          <div key={r.k} className={`flex min-h-[44px] items-center justify-between gap-3 pb-1.5 ${i ? "border-t border-[#E4E7EC]" : ""}`}>
            <dt className="text-[13px] leading-5 text-[#5B6676]">{r.k}</dt>
            <dd className={`text-right text-[15.5px] font-semibold leading-5 tabular-nums ${r.vClass ?? "text-[#112535]"}`}>{r.v}</dd>
          </div>
        ))}
      </dl>
    </MCard>
  );
}

function PhonePair({ items }: { items: { label: string; value: string; sub: string; valueClass?: string }[] }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      {items.map((k) => (
        <MCard key={k.label} className="px-[11px] pb-1.5 pt-2">
          <p className="text-[12.2px] font-medium leading-5 text-[#5B6676]">{k.label}</p>
          <p className={`mt-0.5 text-[29.4px] font-bold leading-9 tracking-[-0.01em] tabular-nums ${k.valueClass ?? "text-[#112535]"}`}>{k.value}</p>
          <p className="mt-0.5 text-[10.4px] leading-4 tracking-[-0.01em] text-[#5B6676]">{k.sub}</p>
        </MCard>
      ))}
    </div>
  );
}

function PhoneHero({ position, proj }: { position: VehiclePosition; proj: CustomerProjection }) {
  const v = proj.vehicle;
  return (
    <MCard className="px-2 pb-[10px] text-center">
      <div className="flex h-[124px] items-center justify-center overflow-hidden pt-[3px]">
        <VehicleArt art={v.art} size="mobile" label={`${v.year} ${v.oem} ${carName(v)}`} className="w-[198px] shrink-0 [&_img]:scale-[1.48] [&_img]:brightness-[1.04]" />
      </div>
      <p className="-mt-px text-[17px] font-bold leading-6 text-[#112535]">
        {v.year} {v.oem} {carName(v)}
      </p>
      <p className="mt-[3px] text-[12.5px] leading-[18px] text-[#5B6676]">
        Stock {v.stock} · {position.vehicle.vinRef}
      </p>
    </MCard>
  );
}

function PhoneVehicle({ proj }: { proj: CustomerProjection }) {
  const v = proj.vehicle;
  return (
    <MCard className="flex min-h-[100px] items-center gap-[19px] px-2">
      <div className="relative -top-0.5 left-0.5 flex w-[130px] shrink-0 justify-center overflow-hidden">
        <VehicleArt art={v.art} size="mobile" label={carName(v)} className="w-[130px] [&_img]:scale-[1.52] [&_img]:brightness-[1.04]" />
      </div>
      <div className="relative -top-px min-w-0">
        <p className="text-[13px] leading-5 text-[#5B6676]">
          {v.year} {v.oem}
        </p>
        <p className="text-[18px] font-bold leading-6 text-[#112535]">{carName(v)}</p>
        <p className="mt-0.5 text-[13px] leading-5 text-[#5B6676]">Stock {v.stock}</p>
      </div>
    </MCard>
  );
}

function PhonePriceTable({ proj }: { proj: CustomerProjection }) {
  return (
    <MCard label="Qualifying prices" className="px-2 pb-1 pt-1.5">
      <div className="flex justify-between px-1.5 pb-1 text-[11px] font-medium leading-5 text-[#5B6676]">
        <span>Dealership</span>
        <span>Comparable price</span>
      </div>
      <ol>
        {priceRows(proj).map((r) => (
          <li key={r.own ? "own" : r.offer.dealerName} className={`flex items-start justify-between gap-2 px-1.5 ${r.own ? "min-h-[48px] rounded-lg bg-[#E8F3EF] pt-1" : "min-h-[51px] pt-1.5"}`}>
            <span className={`text-[13.5px] font-semibold leading-5 ${r.own ? "text-[#006B60]" : "text-[#112535]"}`}>{r.own ? `${SNAPSHOT.rooftopName.replace(/ Hartford| \(synthetic\)/g, "")} (ours)` : r.offer.dealerName}</span>
            <span className="shrink-0 text-right">
              <span className={`block text-[16px] font-bold leading-5 tabular-nums ${r.own ? "text-[#006B60]" : "text-[#112535]"}`}>{formatMoney(r.price)}</span>
              <span className={`block text-[11.5px] font-medium leading-5 tabular-nums text-[#5B6676] ${r.own ? "" : "mt-0.5"}`}>{r.own ? "Our vehicle" : versusOurs(r.offer.differenceFromOurs)}</span>
            </span>
          </li>
        ))}
      </ol>
    </MCard>
  );
}

function phoneTab(sub: string) {
  if (sub.startsWith("/equipment")) return "Equipment";
  if (sub.startsWith("/mobile") || sub.startsWith("/print")) return "Share";
  if (sub === "" || sub === "/offer" || sub.startsWith("/room")) return "Vehicle";
  return "Compare";
}

const PHONE_BACK: Record<string, string> = {
  "/compare": "",
  "/vehicles": "/compare",
  "/equipment": "",
  "/source": "/compare",
  "/offer": "",
  "/offer/new": "/compare",
  "/offer/review": "/offer/new",
  "/offer/result": "/offer/review",
  "/room": "/offer",
  "/mobile": "",
  "/print": "/mobile",
  "/status": "",
};

const PHONE_MENU: [string, string, string][] = [
  ["", "Your vehicle", "car"],
  ["/compare", "Market comparison", "scale"],
  ["/vehicles", "Compare vehicles", "car"],
  ["/equipment", "Equipment and value", "layers"],
  ["/source", "How we compare", "info"],
  ["/offer", "Your offer", "tag"],
  ["/offer/new", "Compare an offer", "upload"],
  ["/room", "Customer Room", "person"],
];

function PhoneMenu({ link, onClose }: { link: Proof["link"]; onClose: () => void }) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Menu"
      className="fixed inset-0 z-40 flex items-end bg-[#061E2F]/60 print:hidden"
      onClick={onClose}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
    >
      <div className="max-h-full w-full overflow-y-auto rounded-t-2xl bg-white px-4 pb-4 pt-2" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <p className="text-[17px] font-bold text-[#112535]">Menu</p>
          <button type="button" autoFocus aria-label="Close menu" onClick={onClose} className={`flex h-11 w-11 items-center justify-center rounded-lg ${FOCUS}`}>
            <Icon name="close" tone="navy" size={24} />
          </button>
        </div>
        <ul>
          {PHONE_MENU.map(([path, label, icon]) => (
            <li key={label} className="border-t border-[#E4E7EC]">
              <Link to={link(path)} onClick={onClose} className={`flex min-h-[48px] items-center gap-3 text-[15px] font-semibold text-[#112535] ${FOCUS}`}>
                <Icon name={icon} tone="teal" size={22} />
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function PhoneFrame({ children, sub, link }: { children: ReactNode; sub: string; link: Proof["link"] | null }) {
  const [menu, setMenu] = useState(false);
  const tab = phoneTab(sub);
  return (
    <div className="min-h-screen bg-[#F5F7F8] text-[15px] leading-6 text-[#263746] print:bg-white" style={{ fontFamily: "Inter, -apple-system, system-ui, sans-serif" }}>
      <div className="contents print:hidden">
        <MobileHeader
          subtitle="MarketProof"
          left={
            !link ? (
              <span className="w-2" />
            ) : sub === "" ? (
              <HeaderIconButton icon="menu" label="Open menu" onClick={() => setMenu(true)} />
            ) : (
              <HeaderIconButton icon="arrow-left" label="Back" to={link(PHONE_BACK[sub] ?? "")} />
            )
          }
        />
      </div>
      <main className="pb-24 print:pb-0">{children}</main>
      {link && (
        <MobileTabs
          label="Vehicle comparison"
          note={CUSTOMER_NOTE}
          items={[
            { to: link(""), label: "Vehicle", icon: "car", active: tab === "Vehicle" },
            { to: link("/compare"), label: "Compare", icon: "scale", active: tab === "Compare" },
            { to: link("/equipment"), label: "Equipment", icon: "layers", active: tab === "Equipment" },
            { to: link("/mobile"), label: "Share", icon: "share", active: tab === "Share" },
          ]}
        />
      )}
      {menu && link && <PhoneMenu link={link} onClose={() => setMenu(false)} />}
    </div>
  );
}

interface Meta {
  capturedAt: string;
  observed: number;
  approved: number;
}

function Frame({ children, screen = "MarketProof", light = false, meta }: { children: ReactNode; screen?: string; light?: boolean; meta?: Meta }) {
  return (
    <div className={`min-h-screen text-[15px] leading-6 text-[#263746] print:bg-white ${light ? "bg-[#FEFEFE]" : "bg-[#FBFBFD]"}`} style={{ fontFamily: "Inter, -apple-system, system-ui, sans-serif", "--al-r-xl": "12px" } as CSSProperties}>
      <header className={`print:hidden ${light ? "border-b border-[#D5DAE1] bg-[#FEFEFE] text-[#0A1F33]" : "bg-[#061E2F] text-white"}`}>
        <div className={`mx-auto flex max-w-[1440px] flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 md:px-[27px] xl:flex-nowrap xl:py-0 ${light ? "xl:h-[73px] xl:pb-[7px] xl:pl-[45px]" : "xl:h-[69px] xl:pb-[7px] xl:pl-[42px]"}`}>
          <p className={`text-[28px] font-extrabold leading-9 tracking-[-0.02em] xl:leading-[48px] ${light ? "xl:text-[39px]" : "xl:text-[34.5px]"}`}>
            auto<span className={light ? "text-[#01674E]" : "text-[#16B89A]"}>(SPY)</span>
          </p>
          <span aria-hidden="true" className={`h-8 w-[5px] rounded-full xl:h-10 ${light ? "xl:ml-[18px]" : "xl:ml-[16px]"} ${light ? "bg-[#01674E]" : "bg-[#16B89A]"}`} />
          <p className={`text-[22px] font-bold leading-8 tracking-[-0.015em] xl:leading-[44px] ${light ? "xl:ml-[10px] xl:text-[39.5px]" : "xl:ml-[12px] xl:text-[35px]"}`}>{screen}</p>
          <span className="hidden flex-1 md:block" />
          {meta && (
            <p className="order-last w-full text-[13px] font-medium leading-5 md:order-none md:w-auto xl:-mr-[2px] xl:text-[16.7px]">
              {fmtDate(meta.capturedAt).replace(",", "")}
              <span className="px-2 xl:px-[9px]">&bull;</span>
              {fmtTime(meta.capturedAt)}
              <span className="px-2 xl:px-[9px]">&bull;</span>
              {meta.observed} of {meta.approved} competitors
            </p>
          )}
          {meta && <span aria-hidden="true" className="hidden h-10 w-px bg-[#98A2B3]/60 md:block" />}
          <span className={`ml-auto rounded-[10px] px-3 py-1 text-[13px] font-bold text-[#0A1F33] md:ml-0 xl:flex xl:h-9 xl:items-center xl:px-[15px] xl:text-[16.3px] xl:md:ml-[5px] ${light ? "bg-[#D4F2E6]" : "bg-[#BDF2CF]"}`}>Demo data</span>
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
  const isMobile = useIsMobile();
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
    const gone = (
      <div className="mx-auto max-w-lg px-4 py-10">
        <Card className="p-6 text-center">
          <Icon name="lock" tone="muted" size={32} className="mx-auto" />
          <h1 className="mt-3 text-[24px] font-bold leading-8 text-[#112535]">This link is no longer available</h1>
          <p className="mt-2">Please contact the dealership for current vehicle information.</p>
        </Card>
      </div>
    );
    if (isMobile)
      return (
        <PhoneFrame sub="" link={null}>
          {gone}
        </PhoneFrame>
      );
    return (
      <Frame>
        <main>{gone}</main>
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

  const sub = pathname.replace(/\/$/, "").split(`/${token}`)[1] ?? "";
  const inner = /^\/(compare|vehicles|equipment|source|offer|room|mobile|print|status)(\/|$)/.test(sub) && sub !== "/offer/result";
  const bespoke = sub === "/offer/result" || (!inner && !proof.stale && proof.proj.offers.length > 0);

  const routes = (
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
  );

  if (isMobile)
    return (
      <PhoneFrame sub={sub} link={link}>
        {routes}
      </PhoneFrame>
    );

  return (
    <Frame screen={sub === "/offer/result" ? "Competing Offer" : "MarketProof"} light={!inner && sub !== "/offer/result"} meta={{ capturedAt: proof.proj.capturedAt, observed: proof.proj.observedDealers, approved: proof.proj.approvedDealers }}>
      {!bespoke && <SubNav link={link} />}
      <main className={`mx-auto w-full print:max-w-none print:p-0 ${bespoke ? "max-w-[1440px]" : "max-w-6xl px-4 py-5"}`}>
        {routes}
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

const CARD_LINK = `flex min-h-[72px] items-center rounded-xl border border-[#C9CFD8] bg-white ${FOCUS}`;

function AccentTitle({ children, as: H, className }: { children: ReactNode; as: "h1" | "h2"; className: string }) {
  return (
    <H className={`flex items-center font-extrabold tracking-[-0.02em] text-[#041020] ${className}`}>
      <span aria-hidden="true" className="h-[1.15em] w-[9px] shrink-0 rounded-full bg-[#01674E]" />
      {children}
    </H>
  );
}

function Overview({ position, proj, link }: Proof) {
  const isMobile = useIsMobile();
  const { kind, amount } = proj.claim;
  const good = kind === "lowest" || kind === "tied";
  const v = proj.vehicle;
  const means = [
    { icon: "check-circle", lines: ["Verified comparable", "offers"], to: "/vehicles" },
    { icon: "car", lines: ["Matching model", "and trim scope"], to: "/source" },
    { icon: "layers", lines: ["Equipment differences", "shown separately when needed"], to: "/equipment" },
  ];
  const facts = [
    { icon: "coins", label: "MSRP", value: formatMoney(position.vehicle.msrp) },
    { icon: "car", label: "Stock", value: v.stock },
  ];
  const links = [
    ...(kind === "higher" ? [["/offer", "Ask us to review options"]] : []),
    ["/offer/new", "Compare an offer"],
    ["/offer", "Your offer"],
    ["/room", "Customer Room"],
  ];
  if (isMobile)
    return (
      <PhoneScreen proj={proj} title="Your vehicle">
        <PhoneHero position={position} proj={proj} />
        <MCard className="px-3 pb-[17px] pt-2 text-center">
          <p className="text-[14.5px] leading-5 text-[#5B6676]">Our advertised price</p>
          <p className="text-[47.5px] font-bold leading-[64px] tracking-[-0.02em] tabular-nums text-[#006B60]">{formatMoney(proj.ourPrice)}</p>
          <p className="mt-1 text-[12px] leading-5 text-[#5B6676]">
            MSRP {formatMoney(position.vehicle.msrp)} <span className="px-1.5">·</span> Stock {v.stock}
          </p>
        </MCard>
        <PhoneNote tone={good ? "success" : "warn"}>
          {kind === "lowest" && amount !== null
            ? `${formatMoney(amount)} below the next-lowest qualifying offer among ${word(proj.observedDealers)} compared dealers.`
            : kind === "tied"
              ? `Tied for lowest among ${word(proj.observedDealers)} compared dealers.`
              : proj.claim.text}
        </PhoneNote>
        <PhoneList
          label="Explore this vehicle"
            rows={[
            { icon: "scale", title: "Compare market prices", sub: `See the ${word(proj.offers.length)} qualifying offers`, to: link("/compare") },
            { icon: "layers", title: "Equipment & features", sub: "Understand what is included", to: link("/equipment") },
          ]}
        />
        {kind === "higher" && (
          <PhoneButton to={link("/offer")} variant="secondary">
            Ask us to review options
          </PhoneButton>
        )}
        <PhoneButton to={link("/compare")}>View market comparison</PhoneButton>
      </PhoneScreen>
    );
  return (
    <div>
      <section className="relative overflow-hidden px-4 pb-4 pt-4 xl:h-[445px] xl:p-0">
        <div aria-hidden="true" className="absolute inset-y-0 right-0 hidden w-[64%] [mask-image:linear-gradient(90deg,transparent,#000_34%)] xl:block">
          <div className="absolute inset-0 bg-gradient-to-b from-[#EEF2F5] via-[#C9D7E0] via-60% to-[#F6F7F8]" />
          <div className="absolute inset-x-0 top-[40px] h-[265px] bg-[repeating-linear-gradient(90deg,transparent_0,transparent_74px,#F4F7F9_74px,#F4F7F9_82px)]" />
          <div className="absolute inset-x-0 bottom-0 h-[140px] bg-gradient-to-b from-[#D5DBE0] to-[#FBFBFD]" />
        </div>
        <div className="relative -mx-4 -mt-4 overflow-hidden bg-white md:float-right md:m-0 md:w-1/2 xl:bg-transparent xl:absolute xl:left-[35.5%] xl:top-[-74px] xl:w-[74.5%]">
          <VehicleArt art={v.art} size="desktop" label={`${v.year} ${v.oem} ${modelLine(v)}`} className="mix-blend-multiply [&_img]:brightness-[1.03]" />
        </div>
        <div className="relative xl:pl-[47px] xl:pt-[53px]">
          <h1 className="text-[28px] font-extrabold leading-9 tracking-[-0.025em] text-[#041020] xl:ml-[4px] xl:whitespace-nowrap xl:text-[46.7px] xl:leading-[54px]">
            {v.year} {v.oem.toUpperCase()} {v.model} {v.trim} {v.drivetrain}
          </h1>
          <p className="text-[64px] font-extrabold leading-[72px] tracking-[-0.05em] tabular-nums text-[#01674E] xl:-ml-[4px] xl:mt-[1px] xl:text-[103px] xl:leading-[120px]">{formatMoney(proj.ourPrice)}</p>
          <Link to={link("/compare")} className={`mt-2 flex min-h-[96px] items-center rounded-2xl border border-[#BFE3D9] bg-[#EAF8F3] py-3 xl:-ml-[9px] xl:mt-[17px] xl:h-[131px] xl:w-[600px] xl:py-0 ${FOCUS}`}>
            <span className="flex w-[84px] shrink-0 justify-center xl:w-[123px]">
              <Icon name={good ? "target-arrow" : "info"} tone={good ? "teal" : "navy"} size={76} className="!h-14 !w-14 xl:!h-[76px] xl:!w-[76px]" />
            </span>
            <span aria-hidden="true" className="h-[70px] w-px shrink-0 bg-[#98B5AE] xl:h-[88px]" />
            <span className={`min-w-0 px-4 font-extrabold tracking-[-0.02em] text-[#041020] xl:pl-[24px] ${good ? "text-[24px] leading-8 xl:text-[43.5px] xl:leading-[46px] xl:!tracking-[-0.025em]" : "text-[18px] leading-6 xl:text-[22px] xl:leading-8"}`}>
              {kind === "lowest" && amount !== null ? (
                <>
                  <span className="text-[#01674E]">{formatMoney(amount)} lower</span> among <span className="xl:block">qualifying offers</span>
                </>
              ) : kind === "tied" ? (
                <>
                  <span className="text-[#01674E]">Tied for lowest</span> among <span className="xl:block">qualifying offers</span>
                </>
              ) : (
                proj.claim.text
              )}
            </span>
          </Link>
          <p className="mt-2 text-[16px] text-[#5B6676] xl:mt-[11px] xl:pl-[2px] xl:text-[22px] xl:leading-[28px]">
            {kind === "unavailable"
              ? `${proj.observedDealers} of ${proj.approvedDealers} approved dealers checked.`
              : `Compared with ${proj.offers.length} similar vehicles in the same snapshot.`}
          </p>
        </div>
      </section>
      <div className="relative grid gap-3 px-4 md:grid-cols-3 xl:-mt-[3px] xl:h-[95px] xl:grid-cols-[444fr_432fr_442fr] xl:gap-[24px] xl:pl-[37px] xl:pr-[37px]">
        {facts.map((f) => (
          <div key={f.label} className="flex min-h-[72px] items-center rounded-xl border border-[#C9CFD8] bg-white">
            <span className={`flex w-[72px] shrink-0 justify-center xl:pl-[14px] ${f.icon === "car" ? "xl:w-[131px]" : "xl:w-[119px]"}`}>
              <Icon name={f.icon} tone="teal" size={56} className="!h-11 !w-11 xl:!h-[58px] xl:!w-[58px]" />
            </span>
            <span aria-hidden="true" className="h-12 w-px bg-[#C9CFD8] xl:h-[60px]" />
            <p className="min-w-0 pl-4 font-extrabold text-[#041020] xl:pl-[26px]">
              <span className="block text-[15px] leading-5 xl:text-[21px] xl:leading-[26px]">{f.label}</span>
              <span className="block text-[24px] leading-7 tabular-nums xl:text-[33px] xl:leading-[40px]">{f.value}</span>
            </p>
          </div>
        ))}
        <Link to={link("/source")} className={CARD_LINK}>
          <span className="flex w-[72px] shrink-0 justify-center xl:w-[112px] xl:pl-[14px]">
            <Icon name="layers" tone="navy" size={60} className="!h-11 !w-11 xl:!h-[60px] xl:!w-[60px]" />
          </span>
          <span aria-hidden="true" className="h-12 w-px bg-[#C9CFD8] xl:h-[60px]" />
          <span className="min-w-0 pl-4 text-[17px] font-bold text-[#041020] xl:pl-[27px] xl:text-[23px]">Shared demo snapshot</span>
        </Link>
      </div>
      <div className="px-4 pt-5 xl:pl-[43px] xl:pr-[31px] xl:pt-[45px]">
        <AccentTitle as="h2" className="gap-4 text-[28px] leading-9 xl:h-[50px] xl:gap-[22px] xl:text-[42px] xl:leading-[50px]">
          What this means
        </AccentTitle>
        <ul className="mt-3 grid gap-3 md:grid-cols-3 xl:-ml-[9px] xl:mt-[18px] xl:grid-cols-[442fr_418fr_476fr] xl:gap-[19px]">
          {means.map((m) => (
            <li key={m.to} className="grid">
              <Link to={link(m.to)} className={`${CARD_LINK} py-2 md:!bg-[#F7FAF9] xl:h-[101px] xl:py-0`}>
                <span className={`flex w-[72px] shrink-0 justify-center ${m.icon === "layers" ? "xl:w-[114px]" : "xl:w-[121px]"}`}>
                  <Icon name={m.icon} tone="teal" size={66} className="!h-11 !w-11 xl:!h-[66px] xl:!w-[66px]" />
                </span>
                <span className="relative min-w-0 pr-3 text-[17px] font-bold leading-6 text-[#041020] xl:-top-[3px] xl:pr-0 xl:text-[22.8px] xl:leading-[32px]">
                  {m.lines[0]} <span className="xl:block">{m.lines[1]}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
      <footer className="mx-4 mt-4 flex flex-wrap items-center justify-between gap-x-4 border-t border-[#D5DAE1] py-1 xl:ml-[28px] xl:mr-[31px] xl:mt-[19px] xl:h-[55px] xl:py-0">
        <p className="flex items-center gap-[15px] py-2 text-[14px] leading-5 text-[#5B6676] xl:relative xl:-top-[5px] xl:text-[17.4px]">
          <Icon name="info" tone="muted" size={32} />
          Demo data only. Customer-facing presentation from shared synthetic fixtures.
        </p>
        <nav aria-label="More options" className="flex flex-wrap gap-x-4">
          {links.map(([path, label]) => (
            <Link key={label} to={link(path)} className={`${TEXT_LINK} !text-[14px]`}>
              {label}
            </Link>
          ))}
        </nav>
      </footer>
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

function Compare({ proj, link, unfavorable }: Proof) {
  const isMobile = useIsMobile();
  if (isMobile) {
    const low = proj.offers[0];
    if (proj.claim.kind === "higher" && low)
      return (
        <PhoneScreen proj={proj} title="Another offer is lower" sub="A transparent comparison">
          <PhoneVehicle proj={proj} />
          <PhonePair
            items={[
              { label: "Our price", value: formatMoney(proj.ourPrice), sub: "Comparable price" },
              { label: "Other price", value: formatMoney(low.comparablePrice), sub: "Comparable price" },
            ]}
          />
          <PhoneNote tone="warn">
            The other qualifying offer is {formatMoney(-low.differenceFromOurs)} lower{unfavorable ? " in this example" : ""}.
          </PhoneNote>
          <PhoneNote>Review the actual equipment, offer conditions and availability before deciding. We do not hide a cheaper qualifying offer.</PhoneNote>
          <PhoneButton to={link("/vehicles")}>Review offer details</PhoneButton>
          <PhoneButton to={link("/offer")} variant="secondary">
            Ask us to review options
          </PhoneButton>
        </PhoneScreen>
      );
    return (
      <PhoneScreen proj={proj} title="Market comparison" sub={`${cap(word(proj.offers.length))} qualifying dealers · same demo snapshot`}>
        <PhoneVehicle proj={proj} />
        <PhonePriceTable proj={proj} />
        <PhoneNote tone={proj.claim.kind === "unavailable" ? "warn" : "success"}>
          {proj.claim.kind === "lowest" && proj.claim.amount !== null ? `${formatMoney(proj.claim.amount)} below the next-lowest qualifying offer.` : proj.claim.text} Prices and availability may change.
        </PhoneNote>
        <PhoneButton to={link("/equipment")}>View equipment comparison</PhoneButton>
      </PhoneScreen>
    );
  }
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

function PhoneOfferCard({ art, label, name, price, note, own = false, to, detail }: { art: string | null; label: string; name: string; price: string; note: string; own?: boolean; to?: string; detail?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const body = (
    <>
      <VehicleArt art={art} size="mobile" label={label} className="-left-[3px] -top-px w-[160px] shrink-0 [&_img]:scale-[1.52]" />
      <span className="relative -left-px -top-px ml-1.5 min-w-0 flex-1 pb-2.5">
        <span className="block text-[15px] font-semibold leading-5 text-[#112535]">{name}</span>
        <span className={`mt-2 block text-[27px] font-bold leading-9 tracking-[-0.01em] tabular-nums ${own ? "text-[#006B60]" : "text-[#112535]"}`}>{price}</span>
        <span className="mt-1 block text-[12px] leading-5 text-[#5B6676]">{note}</span>
      </span>
      <Icon name={open ? "chevron-down" : "chevron"} tone="navy" size={20} />
    </>
  );
  const cls = `flex min-h-[138px] w-full items-center gap-3 px-3 text-left ${FOCUS}`;
  return (
    <MCard>
      {to ? (
        <Link to={to} className={cls}>
          {body}
        </Link>
      ) : (
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={cls}>
          {body}
        </button>
      )}
      {open && <div className="border-t border-[#E4E7EC] px-3 py-2 text-[13px] leading-5 text-[#5B6676]">{detail}</div>}
    </MCard>
  );
}

function Vehicles({ proj, link }: Proof) {
  const isMobile = useIsMobile();
  if (isMobile) {
    const standIns = ["qx60_white", "qx60_blue"];
    const shown = proj.offers.slice(0, standIns.length);
    const more = proj.offers.length - shown.length;
    return (
      <PhoneScreen proj={proj} title="Compare vehicles" sub="Choose a comparable offer">
        <PhoneOfferCard own art={proj.vehicle.art} label={carName(proj.vehicle)} name={`Our ${proj.vehicle.model}`} price={formatMoney(proj.ourPrice)} note="Our offer" to={link("/offer")} />
        {shown.map((o, i) => (
          <PhoneOfferCard
            key={o.dealerName}
            art={standIns[i]}
            label={`${o.dealerName} comparison`}
            name={o.dealerName}
            price={formatMoney(o.comparablePrice)}
            note={versusOurs(o.differenceFromOurs)}
            detail={
              <>
                <p>
                  {proj.vehicle.year} {proj.vehicle.model} {o.matchSummary}
                </p>
                <p>
                  {o.distanceMiles} miles · captured {stamp(o.capturedAt)}
                </p>
                <p>Availability as observed at capture; not confirmed now.</p>
                <SourceLink offer={o} />
              </>
            }
          />
        ))}
        <PhoneNote>
          Illustrative artwork only.
          {more > 0 && ` ${cap(word(more))} additional qualifying dealer ${more === 1 ? "offer is" : "offers are"} listed in Market comparison.`}
        </PhoneNote>
        <PhoneButton to={link("/compare")}>{`See all ${word(proj.offers.length)} dealers`}</PhoneButton>
      </PhoneScreen>
    );
  }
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

function Equipment({ position, proj, link }: Proof) {
  const leader = leaderOf(position);
  const isMobile = useIsMobile();
  const [list, setList] = useState(false);
  if (isMobile)
    return (
      <PhoneScreen proj={proj} title="Equipment & value" sub="Compare known vehicle details">
        <PhoneVehicle proj={proj} />
        <PhoneRows
          label="Vehicle details"
          rows={[
            { k: "Model", v: proj.vehicle.model },
            { k: "Trim", v: proj.vehicle.trim },
            { k: "Drivetrain", v: proj.vehicle.drivetrain },
            { k: "Match status", v: proj.offers.length ? "Exact · demo" : "Unknown" },
          ]}
        />
        <PhoneNote>The equipment match is simulated demo data. Window stickers are not available. Unknown equipment is never shown as absent.</PhoneNote>
        <PhoneButton to={link("/source")} variant="secondary">
          View comparison sources
        </PhoneButton>
        <PhoneButton variant="secondary" onClick={() => setList(!list)}>
          {list ? "Hide equipment list" : "Show equipment list"}
        </PhoneButton>
        {list && (
          <>
            <EquipmentTable position={position} />
            <p className="text-[13px] leading-[18px] text-[#5B6676]">Demo equipment. Price alone does not establish that two vehicles are of equal value, and no dollar value is assigned to any equipment.</p>
          </>
        )}
      </PhoneScreen>
    );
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
  const isMobile = useIsMobile();
  if (isMobile) {
    const low = proj.offers[0];
    const captured = new Date(proj.capturedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });
    const time = new Date(proj.capturedAt).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }).replace(":00", "");
    return (
      <PhoneScreen proj={proj} title="How we compare" sub="Source and methodology">
        <PhoneRows
          label="Comparison facts"
          rows={[
            { k: "Compared dealers", v: proj.observedDealers === proj.approvedDealers ? String(proj.observedDealers) : `${proj.observedDealers} of ${proj.approvedDealers}` },
            { k: "Snapshot", v: `${captured} · ${time} ET` },
            { k: "Our price", v: formatMoney(proj.ourPrice) },
            { k: low && low.differenceFromOurs < 0 ? "Lowest other price" : "Next qualifying price", v: low ? formatMoney(low.comparablePrice) : "Unavailable" },
          ]}
        />
        <PhoneNote>Prices are normalized for known mandatory charges and applicable incentive conditions. Comparisons are restricted to qualifying vehicles.</PhoneNote>
        <PhoneNote>This is synthetic data, not a live dealer listing or out&#8209;the&#8209;door quote. Actual source links are unavailable.</PhoneNote>
        <PhoneButton to={link("")}>Back to MarketProof</PhoneButton>
      </PhoneScreen>
    );
  }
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

function OfferIntake({ proj, link }: Proof) {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const [picked, setPicked] = useState<Method | null>(null);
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

  const fieldsBlock = (
    <>
      <div id="offer-panel" role={isMobile ? "group" : "tabpanel"} aria-labelledby={`offer-tab-${method}`}>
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
    </>
  );

  if (isMobile) {
    const choose: { value: Method; icon: string; title: string; sub: string }[] = [
      { value: "url", icon: "link", title: "Paste a listing URL", sub: "Provide the competing vehicle listing" },
      { value: "vin", icon: "barcode", title: "Enter a VIN", sub: "Identify the competing vehicle" },
      { value: "file", icon: "upload", title: "Upload an offer", sub: "PDF or photo · review extracted details" },
    ];
    return (
      <PhoneScreen proj={proj} title="Compare an offer" sub="Have a quote from another dealership?">
        <PhoneNote>We compare the vehicle, known charges and incentive conditions, not just the advertised price.</PhoneNote>
        <MCard label="How to share the offer" className="px-3">
          <form noValidate onSubmit={submit}>
            {choose.map((c, i) => {
              const on = picked === c.value;
              return (
                <div key={c.value}>
                  <button
                    id={`offer-tab-${c.value}`}
                    type="button"
                    aria-expanded={on}
                    onClick={() => {
                      setPicked(on ? null : c.value);
                      setMethod(c.value);
                      setTried(false);
                    }}
                    className={`flex min-h-[57px] w-full items-center gap-3 text-left ${FOCUS}`}
                  >
                    <Icon name={c.icon} tone="teal" size={24} />
                    <span className={`flex min-w-0 flex-1 items-center gap-2 self-stretch py-1.5 ${i ? "border-t border-[#E4E7EC]" : ""}`}>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[15px] font-semibold leading-5 text-[#112535]">{c.title}</span>
                        <span className="block text-[12px] leading-4 text-[#5B6676]">{c.sub}</span>
                      </span>
                      <Icon name={on ? "chevron-down" : "chevron"} tone="navy" size={20} />
                    </span>
                  </button>
                  {on && (
                    <div className="grid gap-3 pb-3 pt-1">
                      {fieldsBlock}
                      <PhoneButton type="submit">Continue to review</PhoneButton>
                    </div>
                  )}
                </div>
              );
            })}
          </form>
        </MCard>
        <PhoneButton onClick={() => navigate(link("/offer/review"), { state: { method: "url" } })}>Review example offer</PhoneButton>
        <PhoneNote>Demo input only. No live website request or upload is performed.</PhoneNote>
      </PhoneScreen>
    );
  }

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
          {fieldsBlock}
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

function OfferReview({ proj, link }: Proof) {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const [editing, setEditing] = useState(false);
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

  const inputs = (
    <>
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
    </>
  );

  if (isMobile) {
    const amount = (s: string) => formatMoney(s.trim() === "" ? null : parseMoney(s));
    const known = (s: string) => (s.trim() === "" ? "Unknown" : amount(s));
    const rebate = parseMoney(values.rebate);
    const confirm = () => {
      setTried(true);
      if (invalid) return setEditing(true);
      navigate(link("/offer/result"), { state: { values, edited: Object.keys(edited).length > 0 } });
    };
    return (
      <PhoneScreen proj={proj} title="Review the offer" sub="Confirm the extracted terms">
        {editing ? (
          <MCard label="Edit offer details" className="grid gap-3 p-3">
            {inputs}
          </MCard>
        ) : (
          <PhoneRows
            label="Extracted terms"
            rows={[
              { k: "Advertised price", v: amount(values.advertised) },
              { k: "Mandatory charge", v: known(values.fee) },
              { k: "Ineligible rebate", v: known(values.rebate) },
              { k: "Equipment", v: "Unknown" },
            ]}
          />
        )}
        <PhoneNote>
          {rebate === null
            ? "The rebate condition is unknown, so the comparison cannot be completed until it is entered."
            : rebate === 0
              ? "No ineligible rebate is added back for this offer."
              : `The ${formatMoney(rebate)} rebate is already reflected in the advertised price and is added back because this example customer is not eligible.`}
        </PhoneNote>
        <PhoneButton onClick={confirm}>Confirm & compare</PhoneButton>
        <PhoneButton variant="secondary" onClick={() => setEditing(!editing)}>
          {editing ? "Done editing" : "Edit details"}
        </PhoneButton>
        <p className="text-[12px] leading-4 text-[#5B6676]">
          {Object.keys(edited).length ? "Includes values entered by you." : "Fixed sample extraction."} Nothing you provided was uploaded or read.
        </p>
      </PhoneScreen>
    );
  }

  return (
    <div className="mx-auto max-w-2xl">
      <Title sub="Check each value and correct anything that is wrong.">Review the other offer</Title>
      <Notice icon="info">Demo: this is a fixed sample extraction. Nothing you provided was uploaded or read.</Notice>
      <Card className="mt-3 p-4">
        <form noValidate onSubmit={submit} className="grid gap-4">
          {inputs}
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

const OFFER_ART = "relative h-[200px] overflow-hidden rounded-xl bg-gradient-to-b from-[#CFE3F4] via-[#F4F8FB] to-[#E4E6E9] md:h-[232px]";

function OfferResult({ proj, link }: Proof) {
  const incoming = useLocation().state as { values?: OfferValues; edited?: boolean } | null;
  const isMobile = useIsMobile();
  const values = incoming?.values ?? sampleOffer();
  const advertised = parseMoney(values.advertised) ?? dollars(RAW.offer_case.other_advertised);
  const fee = parseMoney(values.fee);
  const rebate = parseMoney(values.rebate);
  const result = compareOffer({ ourPrice: proj.ourPrice, advertised, mandatoryFee: fee, ineligibleRebate: rebate, equipmentKnown: false });
  const d = result.difference;
  const headline = d === null ? "Comparison incomplete" : d > 0 ? `${formatMoney(d)} less here` : d < 0 ? `${formatMoney(-d)} less on the other offer` : "Same adjusted price";
  const badge = d === null ? "Difference: unknown" : `Difference: ${formatMoney(Math.abs(d))}`;
  const good = d !== null && d > 0;
  const plus = (c: Cents | null) => (c === null ? "Unknown" : `+${formatMoney(c)}`);
  const shown = (c: Cents | null) => (c === null ? "Unknown" : formatMoney(c));
  const rows = [
    ["Advertised price", formatMoney(advertised)],
    ["Mandatory charges", plus(fee)],
    ["Conditional rebate not applied", plus(rebate)],
  ];
  const links = [
    ...(d !== null && d < 0 ? [["/offer", "Ask us to review options"]] : []),
    ["/offer/review", "Correct values"],
    ["/compare", "Compare vehicles"],
  ];
  if (isMobile)
    return (
      <PhoneScreen proj={proj} title="Your offer comparison" sub="Compare normalized prices">
        <PhonePair
          items={[
            { label: "Our price", value: formatMoney(proj.ourPrice), sub: "Known charges included", valueClass: "text-[#006B60]" },
            { label: "Other adjusted price", value: shown(result.adjusted), sub: "After known adjustments" },
          ]}
        />
        <PhoneRows
          label="Other offer adjustments"
          rows={[
            { k: "Other advertised price", v: formatMoney(advertised) },
            { k: "Mandatory charge", v: plus(fee) },
            { k: "Ineligible rebate", v: plus(rebate) },
            { k: "Adjusted other price", v: shown(result.adjusted) },
          ]}
        />
        <div role="status" className={`rounded-[10px] px-3.5 pb-3 pt-[9px] ${good ? "bg-[#E8F3EF]" : "bg-[#EAF1F7]"}`}>
          <p className={`text-center text-[32.8px] font-bold leading-10 tracking-[-0.015em] ${good ? "text-[#006B60]" : "text-[#112535]"} ${d === null || d < 0 ? "!text-[22px] !leading-8" : ""}`}>{headline}</p>
          <p className="mt-0.5 text-[13px] font-medium leading-[18px] text-[#112535]">Adjusted price difference only. Equipment is unknown; exact match not confirmed.</p>
        </div>
        {d !== null && d < 0 && (
          <PhoneButton to={link("/offer")} variant="secondary">
            Ask us to review options
          </PhoneButton>
        )}
        <PhoneButton to={link("/equipment")} variant="secondary">
          Review equipment
        </PhoneButton>
        <PhoneButton to={link("")}>Return to your vehicle</PhoneButton>
        <p className="text-[12px] leading-4 text-[#5B6676]">
          {incoming?.edited ? "Includes values entered by you." : "Sample offer."} Not verified by the dealership. Tax, title and registration excluded.
        </p>
      </PhoneScreen>
    );
  return (
    <div className="px-4 pt-4 xl:pl-[32px] xl:pr-[31px] xl:pt-[21px]">
      <AccentTitle as="h1" className="gap-4 text-[28px] leading-9 xl:ml-[11px] xl:h-[56px] xl:gap-[26px] xl:text-[47.5px] xl:leading-[56px]">
        Your offer comparison
      </AccentTitle>
      <div className="relative mt-4 grid gap-4 md:grid-cols-2 xl:mt-[23px] xl:gap-[51px]">
        <section aria-label="Our vehicle" className="rounded-2xl border border-[#AFC0CC] bg-white p-4 xl:h-[598px] xl:pb-0 xl:pt-[18px]">
          <div className={`${OFFER_ART} xl:h-[264px]`}>
            <div className="absolute left-1/2 top-1/2 w-[123%] max-w-[775px] -translate-x-1/2 -translate-y-1/2 mix-blend-multiply xl:ml-[16px] xl:mt-[5px]">
              <VehicleArt art={proj.vehicle.art} size="desktop" label={modelLine(proj.vehicle)} className="[&_img]:brightness-[1.03]" />
            </div>
            <p className="absolute bottom-1 right-2 text-[11px] leading-4 text-[#344054]">Illustrative artwork</p>
          </div>
          <div className="pt-3 xl:pl-[65px] xl:pt-[18px]">
            <h2 className="text-[24px] font-extrabold leading-8 tracking-[-0.015em] text-[#041020] xl:text-[35px] xl:leading-[40px]">
              Our {proj.vehicle.model} {proj.vehicle.trim} {proj.vehicle.drivetrain}
            </h2>
            <p className="text-[16px] text-[#5B6676] xl:mt-[14px] xl:text-[23.5px] xl:leading-[30px]">Normalized comparable price</p>
            <p className="text-[52px] font-extrabold leading-[60px] tracking-[-0.055em] tabular-nums text-[#041020] xl:-ml-[6px] xl:mt-[2px] xl:text-[76px] xl:leading-[90px]">{formatMoney(proj.ourPrice)}</p>
          </div>
          <p role="status" className={`mt-3 flex min-h-[64px] items-center gap-4 rounded-xl px-4 font-extrabold tracking-[-0.02em] xl:mx-[5px] xl:mt-[24px] xl:h-[77px] xl:gap-[25px] xl:pl-[53px] ${good ? "bg-[#D9F6EC] text-[#01674E]" : "bg-[#EEF0F3] text-[#041020]"} ${d !== null && d > 0 ? "text-[28px] leading-9 xl:text-[43px]" : "text-[20px] leading-7 xl:text-[26px]"}`}>
            <Icon name={good ? "check-circle" : "info"} tone={good ? "teal" : "navy"} size={62} className="!h-11 !w-11 xl:!h-[62px] xl:!w-[62px]" />
            {headline}
          </p>
        </section>
        <p
          className="mx-auto flex h-[52px] w-[271px] items-center justify-center bg-[#015747] text-[20px] font-bold tabular-nums text-white md:order-last md:col-span-2 xl:absolute xl:left-1/2 xl:top-[380px] xl:z-10 xl:-translate-x-1/2 xl:h-[62px] xl:text-[25px]"
          style={{ clipPath: "polygon(8% 0, 92% 0, 100% 50%, 92% 100%, 8% 100%, 0 50%)" }}
        >
          {badge}
        </p>
        <section aria-label="Competing offer" className="rounded-2xl border border-[#AFC0CC] bg-white p-4 xl:h-[598px] xl:pb-0 xl:pt-[18px]">
          <div className={`${OFFER_ART} xl:h-[232px]`}>
            <div className="absolute left-1/2 top-1/2 w-[114%] max-w-[717px] -translate-x-1/2 -translate-y-1/2 mix-blend-multiply xl:ml-[12px] xl:mt-[11px]">
              <VehicleArt art="qx60_white" size="desktop" label="Competing offer, stand-in vehicle" className="[&_img]:brightness-[1.03]" />
            </div>
            <p className="absolute bottom-1 right-2 text-[11px] leading-4 text-[#344054]">Illustrative artwork</p>
          </div>
          <div className="pt-3 xl:pl-[108px] xl:pr-[49px] xl:pt-[5px]">
            <h2 className="text-[22px] font-extrabold leading-8 text-[#041020] xl:text-[30px] xl:leading-[36px]">Competing offer</h2>
            <p className="text-[15px] text-[#5B6676] xl:text-[19px] xl:leading-[25px]">Normalized comparable price</p>
            <p className="text-[40px] font-extrabold leading-[48px] tracking-[-0.02em] tabular-nums text-[#041020] xl:text-[55px] xl:leading-[56px]">{shown(result.adjusted)}</p>
            <dl className="mt-1 overflow-hidden rounded-[10px] border border-[#BCC6D0] text-[14px] text-[#041020] xl:ml-[5px] xl:text-[17px]">
              {rows.map(([k, val]) => (
                <div key={k} className="mx-2 flex min-h-[34px] items-center justify-between gap-3 border-b border-[#D5DAE1] px-2 last:border-0 xl:mx-[11px] xl:h-[36px] xl:min-h-0">
                  <dt>{k}</dt>
                  <dd className="font-bold tabular-nums">{val}</dd>
                </div>
              ))}
              <div className="flex min-h-[44px] items-center justify-between gap-3 bg-[#D9F6EC] px-4 font-extrabold xl:h-[48px] xl:px-[15px] xl:text-[18px]">
                <dt>Normalized comparable price</dt>
                <dd className="tabular-nums text-[#01674E] xl:text-[22px]">{shown(result.adjusted)}</dd>
              </div>
            </dl>
            <p className="mt-2 flex items-center gap-3 text-[14px] leading-5 text-[#5B6676] xl:mt-[12px] xl:gap-[14px] xl:text-[17.6px]">
              <Icon name="info" tone="navy" size={30} />
              Equipment status: unknown
            </p>
          </div>
        </section>
      </div>
      <div className="mt-4 flex min-h-[53px] items-center gap-3 rounded-xl border border-[#BFE3D9] bg-[#EAF8F6] px-4 py-2 xl:mt-[18px] xl:h-[52px] xl:py-0 xl:gap-[19px] xl:pl-[27px]">
        <Icon name="info" tone="teal" size={38} />
        <p className="text-[15px] font-bold leading-5 text-[#041020] xl:text-[20.7px] xl:leading-7">Normalized comparison adjusts fees and conditional rebates exactly once.</p>
      </div>
      {result.priceOnly && <p className="mt-1 text-[13px] font-semibold leading-5 text-[#041020] xl:sr-only">Price-only comparison: equipment unknown, not an exact match</p>}
      <footer className="mt-3 flex flex-wrap items-center justify-between gap-x-4 border-t border-[#D5DAE1] py-1 xl:mt-[10px] xl:h-[46px] xl:py-0">
        <p className="py-1 text-[13px] leading-5 text-[#5B6676] xl:text-[15px]">
          Demo data only. {incoming?.edited ? "Includes values entered by you." : "Sample offer."} Not verified by the dealership. Tax, title and registration excluded. Price-only comparison.
        </p>
        <nav aria-label="Offer actions" className="flex flex-wrap gap-x-4">
          {links.map(([path, label]) => (
            <Link key={label} to={link(path)} className={`${TEXT_LINK} !text-[14px]`}>
              {label}
            </Link>
          ))}
        </nav>
      </footer>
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
  const isMobile = useIsMobile();
  if (isMobile)
    return (
      <PhoneScreen proj={proj} title="Your personalized offer" sub={`Stock ${proj.vehicle.stock}`}>
        {stale && <PhoneNote tone="warn">The last capture was {stamp(proj.capturedAt)}. Confirm the price with the dealership.</PhoneNote>}
        <PhoneHero position={position} proj={proj} />
        <PhoneRows
          label="Price"
          rows={[
            { k: "Advertised price", v: formatMoney(proj.ourPrice), vClass: "text-[#006B60]" },
            { k: "MSRP", v: formatMoney(position.vehicle.msrp) },
          ]}
        />
        <PhoneList
          label="Your next steps"
          rows={[
            { icon: "calculator", title: "Payment options", sub: "Terms not supplied in demo", detail: "An estimate needs real terms, which are disclosed with it. Not provided in this preview." },
            { icon: "swap", title: "Trade information", sub: "No trade value provided", detail: "Ask the dealership for a trade evaluation. Not provided in this preview." },
            { icon: "document", title: "Window sticker", sub: "Factory evidence unavailable", to: link("/equipment") },
          ]}
        />
        <PhoneButton to={link("/room")}>Open Customer Room</PhoneButton>
        <p className="text-[12px] leading-4 text-[#5B6676]">Tax, title and registration are not included.</p>
        <Link to={link("/offer/new")} className={`${TEXT_LINK} self-center !text-[14px]`}>
          Compare an offer
        </Link>
      </PhoneScreen>
    );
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
  const isMobile = useIsMobile();
  if (isMobile)
    return (
      <PhoneScreen proj={proj} title="Your Customer Room" sub="Everything for your selected vehicle">
        <PhoneVehicle proj={proj} />
        <PhoneList
          label="In your Customer Room"
          rows={[
            { icon: "car", title: "MarketProof", sub: `Market comparison · ${formatMoney(proj.ourPrice)}`, to: link("/compare") },
            { icon: "play", title: "Vehicle video", sub: "No video attached", detail: "No video has been attached for this vehicle in this preview." },
            { icon: "document", title: "MarketPASS / window sticker", sub: "Factory evidence unavailable", to: link("/equipment") },
            { icon: "calculator", title: "Payment estimator", sub: "No terms supplied", detail: "An estimate needs real terms, which are disclosed with it." },
            { icon: "swap", title: "Trade evaluation", sub: "No trade provided", detail: "No trade information has been provided in this preview." },
            { icon: "person", title: "Your salesperson", sub: "Contact details not provided", detail: "Please contact the dealership for current vehicle information." },
          ]}
        />
        <PhoneNote more="The dealership's existing AutoFILM Customer Room is for you and this vehicle only, not a new account. The link is short-lived, can be revoked, and is shared only with your consent. It is not connected in this preview.">Shared customer access is a demo preview only.</PhoneNote>
      </PhoneScreen>
    );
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

function MobileView({ position, proj, link }: Proof) {
  const isMobile = useIsMobile();
  const { kind, amount, text } = proj.claim;
  if (isMobile)
    return (
      <PhoneScreen proj={proj} title="Share MarketProof" sub="Take your comparison with you">
        <PhoneHero position={position} proj={proj} />
        <PhoneNote tone={kind === "lowest" || kind === "tied" ? "success" : "warn"}>
          {formatMoney(proj.ourPrice)} advertised price · {kind === "lowest" && amount !== null ? `${formatMoney(amount)} below the next-lowest qualifying offer.` : text}
        </PhoneNote>
        <PhoneList
          label="Ways to share"
          rows={[
            { icon: "share", title: "Share link", sub: "Authorized customer link required", detail: "Sharing creates a scoped link; it is disabled in this preview." },
            { icon: "mail", title: "Email", sub: "No sending in demo", detail: "Nothing is emailed from this preview." },
            { icon: "print", title: "Printable report", sub: "Preview comparison", to: link("/print") },
          ]}
        />
        <PhoneButton to={link("/print")} variant="secondary">
          Preview report
        </PhoneButton>
      </PhoneScreen>
    );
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
  const isMobile = useIsMobile();
  const checked = [
    { icon: "car", title: "Dealers", text: `${proj.observedDealers} of ${proj.approvedDealers} approved dealers` },
    { icon: "layers", title: "Trim and equipment", text: "Matching factory equipment" },
    { icon: "tag", title: "Pricing", text: "Fees and conditions adjusted" },
    { icon: "calendar", title: "Date captured", text: stamp(proj.capturedAt) },
  ];
  const sheet = (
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
  if (!isMobile) return sheet;
  return (
    <>
      <div className="print:hidden">
        <PhoneScreen proj={proj} title="Printable MarketProof" sub="Print preview · synthetic snapshot">
          <PhoneVehicle proj={proj} />
          <PhonePriceTable proj={proj} />
          <PhoneNote>Known charges and incentive conditions determine comparable price. Taxes, title and registration are not included in this demo.</PhoneNote>
          <PhoneButton variant="secondary" onClick={() => window.print()}>
            Print preview
          </PhoneButton>
        </PhoneScreen>
      </div>
      <div className="hidden print:block">{sheet}</div>
    </>
  );
}

function StatusView({ proj, link, stale }: Proof) {
  const isMobile = useIsMobile();
  const reason = proj.offers.length
    ? "The last observations are too old to support a current price comparison."
    : "No qualifying matching offers were observed for this vehicle.";
  if (isMobile)
    return (
      <PhoneScreen proj={proj} title="Comparison unavailable" sub="Stale / insufficient evidence state">
        <MCard className="px-[25px] pb-[26px] pt-5">
          <Icon name="shield" tone="navy" size={48} className="mx-auto" />
          <h2 className="mt-2 text-center text-[21px] font-bold leading-7 text-[#112535]">We need current evidence</h2>
          <p className="mt-1.5 text-[13px] leading-5 text-[#5B6676]">A pricing advantage cannot be confirmed.</p>
          {!proj.offers.length && <p className="mt-1 text-[12px] leading-4 text-[#5B6676]">{reason}</p>}
        </MCard>
        <PhoneNote>If an observation is missing, stale or cannot establish a qualifying match, MarketProof suppresses the savings claim.</PhoneNote>
        <PhoneButton to={link(stale || !proj.offers.length ? "/offer" : "")} variant="secondary">
          Return to vehicle
        </PhoneButton>
        <PhoneButton to={link("/source")} variant="secondary">
          Check available evidence
        </PhoneButton>
      </PhoneScreen>
    );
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
