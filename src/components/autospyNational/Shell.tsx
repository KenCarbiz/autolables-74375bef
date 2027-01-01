import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { DemoBadge, Icon, fmtDate, fmtTime } from "./ui";
import { BASE, usePreview } from "@/pages/autospyNational/data";
import { useNationalSourceValue } from "./source";
import { DEALER_NOTE, LIVE_NOTE, HeaderIconButton, MobileHeader, MobileTabs, MobileTitle, useIsMobile } from "./mobile";

const PRIMARY = [
  { to: "/dashboard", label: "Dashboard", icon: "home" },
  { to: "/inventory", label: "Inventory", icon: "car" },
  { to: "/reports", label: "Daily Reports", icon: "bars" },
  { to: "/decisions", label: "Decisions", icon: "clipboard" },
  { to: "/marketproof", label: "MarketProof", icon: "layers" },
];
const SECONDARY = [
  { to: "/executive", label: "Executive Intelligence", icon: "bars" },
  { to: "/admin/competitors", label: "Administration", icon: "settings" },
];

export function Wordmark({ dark = true, size = 26 }: { dark?: boolean; size?: number }) {
  return (
    <span className="font-bold tracking-tight" style={{ fontSize: size, lineHeight: 1, color: dark ? "#FFFFFF" : "#112535" }}>
      auto<span style={{ color: dark ? "#2FB8A6" : "#006B60" }}>(SPY)</span>
    </span>
  );
}

function NavItems({ compact, onNavigate }: { compact: boolean; onNavigate?: () => void }) {
  const { keep } = usePreview();
  const loc = useLocation();
  const item = (n: { to: string; label: string; icon: string }, secondary = false) => {
    const onPosition = loc.pathname.startsWith(`${BASE}/inventory/market-position`);
    const active = onPosition ? n.to === "/dashboard" : loc.pathname.startsWith(`${BASE}${n.to.split("/").slice(0, 2).join("/")}`);
    return (
      <NavLink
        key={n.to}
        to={keep(n.to)}
        onClick={onNavigate}
        aria-current={active ? "page" : undefined}
        title={compact ? n.label : undefined}
        className={`flex min-h-[48px] items-center gap-3 rounded-lg px-3 ${compact ? "" : "xl:min-h-[51px] xl:pl-5 xl:pr-2"} ${compact ? "" : secondary ? "xl:gap-[22px]" : n.to === "/dashboard" ? "xl:mb-[7px] xl:gap-4" : "xl:gap-[19px]"} focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2FB8A6] ${compact ? "justify-center" : ""} ${active ? `bg-[#006B60] text-white ${compact ? "" : "md:bg-[#019280]"}` : "text-[#D6DEE6] hover:bg-white/10"} ${secondary ? "text-[16px] font-medium leading-5" : "text-[17px] font-semibold"}`}
      >
        <Icon name={n.icon} tone="white" size={secondary ? 26 : 28} />
        <span className={compact ? "sr-only" : ""}>{n.label}</span>
      </NavLink>
    );
  };
  return (
    <nav aria-label="auto(SPY) preview" className={`flex flex-1 flex-col ${compact ? "gap-1" : "gap-px"}`}>
      {PRIMARY.map((n) => item(n))}
      <div className="mx-2 mb-[10px] mt-4 border-t border-white/50" role="separator" />
      <p className="sr-only">Permission gated</p>
      {SECONDARY.map((n) => item(n, true))}
    </nav>
  );
}

const TitleCtx = createContext<(t: string | null) => void>(() => undefined);

export function DealerShell({ children, title }: { children: ReactNode; title: string }) {
  const source = useNationalSourceValue();
  const { snapshot, state, keep } = usePreview();
  const isMobile = useIsMobile();
  const navigate = useNavigate();
  const [drawer, setDrawer] = useState(false);
  const [pageTitle, setPageTitle] = useState<string | null>(null);
  const drawerBtn = useRef<HTMLButtonElement>(null);
  const loc = useLocation();
  const heading = pageTitle ?? title;
  useEffect(() => {
    document.title = `${title} | auto(SPY) preview`;
  }, [title]);
  useEffect(() => setDrawer(false), [loc.pathname]);
  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setDrawer(false);
      drawerBtn.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawer]);
  const cov = snapshot.sourceCoverage;
  const covOk = cov.checked === cov.approved && state !== "stale";
  const store = (
    <label className="block">
      <span className="mb-1 block text-[12px] font-semibold uppercase tracking-[0.08em] text-[#8FA0B3]">Store</span>
      <select className="min-h-[44px] w-full truncate rounded-lg border border-white/10 bg-transparent px-2 text-[13px] font-medium text-[#D6DEE6] [&>option]:bg-[#112535]" defaultValue={snapshot.rooftopId} aria-label="Store">
        <option value={snapshot.rooftopId}>{snapshot.rooftopName}</option>
        <option value="ROOFTOP-SYN-2" disabled>
          Second rooftop (no preview access)
        </option>
      </select>
    </label>
  );
  if (isMobile) {
    const at = (p: string) => loc.pathname.startsWith(`${BASE}${p}`);
    const more = at("/executive") || at("/admin") || at("/more") || at("/marketproof");
    const tabs = [
      { to: keep("/dashboard"), label: "Home", icon: "dashboard", active: at("/dashboard") },
      { to: keep("/inventory"), label: "Inventory", icon: "car", active: at("/inventory") },
      { to: keep("/reports"), label: "Reports", icon: "report", active: at("/reports") },
      { to: keep("/decisions"), label: "Decisions", icon: "clipboard", active: at("/decisions") },
      { to: keep("/more"), label: "More", icon: "more", active: more },
    ];
    const root = at("/dashboard");
    return (
      <TitleCtx.Provider value={setPageTitle}>
        <div className="min-h-screen bg-[#F4F6F7] text-[#263746]" style={{ fontFamily: "Inter, -apple-system, system-ui, sans-serif" }}>
          <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2">
            Skip to content
          </a>
          <MobileHeader
            subtitle="Market Intelligence & Sales Enablement"
            left={
              root ? (
                <HeaderIconButton icon="menu" label="Open navigation" onClick={() => setDrawer(true)} />
              ) : (
                <HeaderIconButton icon="arrow-left" label="Back" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate(keep("/dashboard")))} />
              )
            }
          />
          {drawer && (
            <div className="fixed inset-0 z-40" role="dialog" aria-modal="true" aria-label="Navigation">
              <button type="button" className="absolute inset-0 bg-black/40" aria-label="Close navigation" onClick={() => setDrawer(false)} />
              <div className="absolute inset-y-0 left-0 flex w-[280px] flex-col bg-[#112535] p-4">
                <div className="mb-4 flex items-center justify-between">
                  <Wordmark size={24} />
                  <button type="button" className="inline-flex h-11 w-11 items-center justify-center rounded-lg hover:bg-white/10" aria-label="Close navigation" onClick={() => setDrawer(false)} autoFocus>
                    <Icon name="close" tone="white" size={24} />
                  </button>
                </div>
                <NavItems compact={false} onNavigate={() => setDrawer(false)} />
                <div className="mt-4">{store}</div>
              </div>
            </div>
          )}
          <main id="main" className="min-w-0 pb-[96px]">
            {children}
          </main>
          <MobileTabs items={tabs} note={source === "live" ? LIVE_NOTE : DEALER_NOTE} label="auto(SPY) sections" />
        </div>
      </TitleCtx.Provider>
    );
  }
  return (
    <TitleCtx.Provider value={setPageTitle}>
      <div className="flex min-h-screen bg-[#FDFDFE] font-sans text-[#263746] lg:h-screen lg:overflow-hidden" style={{ fontFamily: "Inter, -apple-system, system-ui, sans-serif", "--al-r-xl": "10px" } as CSSProperties}>
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2">
          Skip to content
        </a>
        <aside className="hidden w-16 shrink-0 flex-col bg-[#081C2A] px-2 pb-4 md:flex xl:w-[214px] xl:px-2.5" aria-label="Primary">
          <div className="flex h-16 items-center justify-center xl:hidden">
            <Wordmark size={15} />
          </div>
          <div className="hidden pb-[24px] pl-[18px] pr-1 pt-[23px] xl:block">
            <Wordmark size={33} />
            <p className="mt-2 text-[16px] font-medium leading-5 text-[#E6ECF1]">Market Intelligence &amp; Sales Enablement</p>
          </div>
          <div className="flex flex-1 flex-col xl:hidden">
            <NavItems compact />
          </div>
          <div className="hidden flex-1 flex-col xl:flex">
            <NavItems compact={false} />
          </div>
          <div className="mt-4 hidden px-1 xl:block">{store}</div>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-3 border-b border-[#D0D5DD] bg-white px-3 text-[#041020] md:px-6 xl:h-[73px] xl:pl-[27px] xl:pr-[15px]">
            <button
              ref={drawerBtn}
              type="button"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-[#F4F6F7] md:hidden"
              aria-label="Open navigation"
              aria-expanded={drawer}
              onClick={() => setDrawer(true)}
            >
              <Icon name="menu" tone="navy" size={24} />
            </button>
            <span aria-hidden="true" className="hidden h-9 w-1.5 shrink-0 rounded-full bg-[#1F9E8C] sm:block xl:h-[42px]" />
            <h1 className={`min-w-0 truncate text-[22px] font-bold tracking-[-0.02em] text-[#041020] lg:text-[28px] xl:-mt-[13px] xl:ml-[9px] xl:leading-[52px] ${heading.length > 26 ? "min-[1400px]:text-[30px]" : heading.length > 22 ? "min-[1400px]:text-[36px]" : heading.length > 20 ? "min-[1400px]:text-[39px]" : "min-[1400px]:text-[41px]"}`}>{heading}</h1>
            <div className="ml-auto flex shrink-0 items-center gap-3">
              <span className="hidden whitespace-nowrap text-[12px] text-[#263746] xl:inline min-[1400px]:text-[15px]">
                {fmtDate(snapshot.asOf).replace(",", "")} • {fmtTime(snapshot.asOf)} • Snapshot {snapshot.id} • Rev {String(snapshot.revision).padStart(2, "0")}
              </span>
              {!covOk && (
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#FDF6E7] px-2.5 py-1 text-[14px] font-semibold text-[#5C4210]" aria-label={`Source coverage ${cov.checked} of ${cov.approved} approved competitors${state === "stale" ? ", stale snapshot" : ""}`}>
                  <Icon name="alert" tone="gold" size={20} />
                  {state === "stale" ? "Stale snapshot" : `${cov.checked} of ${cov.approved} competitors`}
                </span>
              )}
              <span aria-hidden="true" className="hidden h-9 w-px bg-[#D0D5DD] xl:block" />
              <DemoBadge />
            </div>
          </header>
          {drawer && (
            <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
              <button type="button" className="absolute inset-0 bg-black/40" aria-label="Close navigation" onClick={() => setDrawer(false)} />
              <div className="absolute inset-y-0 left-0 flex w-[280px] flex-col bg-[#112535] p-4">
                <div className="mb-4 flex items-center justify-between">
                  <Wordmark size={24} />
                  <button type="button" className="inline-flex h-11 w-11 items-center justify-center rounded-lg hover:bg-white/10" aria-label="Close navigation" onClick={() => setDrawer(false)} autoFocus>
                    <Icon name="close" tone="white" size={24} />
                  </button>
                </div>
                <NavItems compact={false} onNavigate={() => setDrawer(false)} />
                <div className="mt-4">{store}</div>
              </div>
            </div>
          )}
          <main id="main" className="min-w-0 flex-1 lg:overflow-y-auto">
            <div className="mx-auto w-full max-w-[1680px] p-3 md:px-5 md:py-4 xl:pl-[18px] xl:pr-[15px] xl:pt-[19px]">{children}</div>
          </main>
        </div>
      </div>
    </TitleCtx.Provider>
  );
}

export function PageTitle({ title, sub, right, crumbs }: { title: string; sub?: ReactNode; right?: ReactNode; crumbs?: { to: string; label: string }[] }) {
  const setTitle = useContext(TitleCtx);
  const isMobile = useIsMobile();
  const { snapshot } = usePreview();
  useLayoutEffect(() => {
    setTitle(title);
    return () => setTitle(null);
  }, [setTitle, title]);
  if (isMobile) return <MobileTitle store={snapshot.rooftopName} asOf={snapshot.asOf} title={title} sub={sub} />;
  if (!sub && !right && !crumbs) return null;
  return (
    <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        {crumbs && (
          <nav aria-label="Breadcrumb" className="mb-1 text-[14px] text-[#5B6676]">
            <ol className="flex flex-wrap items-center gap-1">
              {crumbs.map((c) => (
                <li key={c.to} className="inline-flex items-center gap-1">
                  <NavLink to={c.to} className="inline-flex min-h-[32px] items-center underline-offset-2 hover:text-[#006B60] hover:underline">
                    {c.label}
                  </NavLink>
                  <span aria-hidden="true">/</span>
                </li>
              ))}
            </ol>
          </nav>
        )}
        {sub && <p className="text-[16px] leading-6 text-[#344054] lg:text-[20px] lg:leading-7">{sub}</p>}
      </div>
      {right}
    </div>
  );
}
