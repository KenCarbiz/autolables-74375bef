import { useEffect, useRef, useState, type ReactNode } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { DemoBadge, Icon, fmtDate, fmtTime } from "./ui";
import { BASE, usePreview } from "@/pages/autospyNational/data";

const PRIMARY = [
  { to: "/dashboard", label: "Dashboard", icon: "dashboard" },
  { to: "/inventory", label: "Inventory", icon: "car" },
  { to: "/reports", label: "Daily Reports", icon: "report" },
  { to: "/decisions", label: "Decisions", icon: "clipboard" },
  { to: "/marketproof", label: "MarketProof", icon: "layers" },
];
const SECONDARY = [
  { to: "/executive", label: "Executive Intelligence", icon: "chart" },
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
    const active = loc.pathname.startsWith(`${BASE}${n.to.split("/").slice(0, 2).join("/")}`);
    return (
      <NavLink
        key={n.to}
        to={keep(n.to)}
        onClick={onNavigate}
        aria-current={active ? "page" : undefined}
        title={compact ? n.label : undefined}
        className={`flex min-h-[44px] items-center gap-3 rounded-lg px-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2FB8A6] ${compact ? "justify-center" : ""} ${active ? "bg-[#006B60] text-white" : "text-[#D6DEE6] hover:bg-white/10"} ${secondary ? "text-[14px]" : "text-[15px] font-semibold"}`}
      >
        <Icon name={n.icon} tone="white" size={secondary ? 20 : 22} />
        <span className={compact ? "sr-only" : ""}>{n.label}</span>
      </NavLink>
    );
  };
  return (
    <nav aria-label="auto(SPY) preview" className="flex flex-1 flex-col gap-1">
      {PRIMARY.map((n) => item(n))}
      <div className="my-3 border-t border-white/15" role="separator" />
      <p className={`px-3 pb-1 text-[11px] font-semibold uppercase tracking-[0.1em] text-[#8FA0B3] ${compact ? "sr-only" : ""}`}>Permission gated</p>
      {SECONDARY.map((n) => item(n, true))}
    </nav>
  );
}

export function DealerShell({ children, title }: { children: ReactNode; title: string }) {
  const { snapshot, state } = usePreview();
  const [drawer, setDrawer] = useState(false);
  const [menu, setMenu] = useState(false);
  const menuBtn = useRef<HTMLButtonElement>(null);
  const drawerBtn = useRef<HTMLButtonElement>(null);
  const loc = useLocation();
  useEffect(() => {
    document.title = `${title} | auto(SPY) preview`;
  }, [title]);
  useEffect(() => setDrawer(false), [loc.pathname]);
  useEffect(() => {
    if (!drawer && !menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (drawer) {
        setDrawer(false);
        drawerBtn.current?.focus();
      }
      if (menu) {
        setMenu(false);
        menuBtn.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawer, menu]);
  const cov = snapshot.sourceCoverage;
  const covOk = cov.checked === cov.approved && state !== "stale";
  return (
    <div className="flex min-h-screen flex-col bg-[#F4F6F7] font-sans text-[#263746] lg:h-screen lg:overflow-hidden" style={{ fontFamily: "Inter, -apple-system, system-ui, sans-serif" }}>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2">
        Skip to content
      </a>
      <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-3 bg-[#112535] px-3 text-white md:px-4">
        <button
          ref={drawerBtn}
          type="button"
          className="inline-flex h-11 w-11 items-center justify-center rounded-lg hover:bg-white/10 md:hidden"
          aria-label="Open navigation"
          aria-expanded={drawer}
          onClick={() => setDrawer(true)}
        >
          <Icon name="menu" tone="white" size={24} />
        </button>
        <span className="hidden w-[192px] shrink-0 xl:block">
          <Wordmark />
        </span>
        <span className="xl:hidden">
          <Wordmark size={22} />
        </span>
        <label className="ml-1 hidden min-w-0 items-center gap-2 sm:flex">
          <span className="sr-only">Store</span>
          <Icon name="store" tone="white" size={20} />
          <select
            className="min-h-[40px] max-w-[260px] truncate rounded-md border border-white/20 bg-[#1B3346] px-2 text-[14px] font-semibold text-white"
            defaultValue={snapshot.rooftopId}
            aria-label="Store"
          >
            <option value={snapshot.rooftopId}>{snapshot.rooftopName}</option>
            <option value="ROOFTOP-SYN-2" disabled>
              Second rooftop (no preview access)
            </option>
          </select>
        </label>
        <div className="ml-auto flex items-center gap-2 md:gap-3">
          <span className="hidden items-center gap-2 text-[13px] text-[#D6DEE6] lg:inline-flex">
            <Icon name="calendar" tone="white" size={20} />
            {fmtDate(snapshot.asOf)} · {fmtTime(snapshot.asOf)}
          </span>
          <span
            className={`hidden items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-semibold md:inline-flex ${covOk ? "bg-[#E3F2EA] text-[#17603F]" : "bg-[#FDF6E7] text-[#5C4210]"}`}
            aria-label={`Source coverage ${cov.checked} of ${cov.approved} approved competitors${state === "stale" ? ", stale snapshot" : ""}`}
          >
            <Icon name={covOk ? "check-circle" : "alert"} tone={covOk ? "green" : "gold"} size={18} />
            {state === "stale" ? "Stale snapshot" : `${cov.checked} of ${cov.approved} competitors`}
          </span>
          <DemoBadge dark />
          <div className="relative">
            <button
              ref={menuBtn}
              type="button"
              aria-haspopup="menu"
              aria-expanded={menu}
              onClick={() => setMenu((m) => !m)}
              className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-white/10 text-[14px] font-bold hover:bg-white/20"
              aria-label="Account menu, demo manager"
            >
              DM
            </button>
            {menu && (
              <div role="menu" className="absolute right-0 top-12 w-64 rounded-xl border border-[#D0D5DD] bg-white p-2 text-[#263746] shadow-lg">
                <p className="px-3 py-2 text-[13px] text-[#5B6676]">Demo manager · synthetic access to one rooftop</p>
                <button role="menuitem" type="button" disabled className="w-full cursor-not-allowed rounded-md px-3 py-2 text-left text-[14px] text-[#667085]">
                  Sign out (disabled in preview)
                </button>
              </div>
            )}
          </div>
        </div>
      </header>
      <div className="flex min-h-0 flex-1">
        <aside className="hidden w-16 shrink-0 flex-col bg-[#112535] px-2 py-4 md:flex xl:w-[216px] xl:px-3" aria-label="Primary">
          <div className="flex flex-1 flex-col xl:hidden">
            <NavItems compact />
          </div>
          <div className="hidden flex-1 flex-col xl:flex">
            <NavItems compact={false} />
          </div>
          <p className="mt-4 hidden px-3 text-[12px] leading-4 text-[#8FA0B3] xl:block">Private preview. Synthetic records only. No live calls, sends or price writes.</p>
        </aside>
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
            </div>
          </div>
        )}
        <main id="main" className="min-w-0 flex-1 lg:overflow-y-auto">
          <div className="mx-auto w-full max-w-[1680px] p-3 md:p-4">{children}</div>
        </main>
      </div>
    </div>
  );
}

export function PageTitle({ title, sub, right, crumbs }: { title: string; sub?: ReactNode; right?: ReactNode; crumbs?: { to: string; label: string }[] }) {
  return (
    <div className="mb-2.5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        {crumbs && (
          <nav aria-label="Breadcrumb" className="mb-1 text-[13px] text-[#5B6676]">
            <ol className="flex flex-wrap items-center gap-1">
              {crumbs.map((c) => (
                <li key={c.to} className="inline-flex items-center gap-1">
                  <NavLink to={c.to} className="underline-offset-2 hover:text-[#006B60] hover:underline">
                    {c.label}
                  </NavLink>
                  <span aria-hidden="true">/</span>
                </li>
              ))}
            </ol>
          </nav>
        )}
        <h1 className="text-[24px] font-bold leading-8 tracking-tight text-[#112535] lg:text-[26px] lg:leading-8">{title}</h1>
        {sub && <p className="text-[15px] leading-6 text-[#5B6676]">{sub}</p>}
      </div>
      {right}
    </div>
  );
}
