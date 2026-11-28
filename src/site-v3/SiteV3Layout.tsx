import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { Button, Icon, Tag, Wordmark } from "./primitives";
import { siteV3Routes, siteV3Titles, type SiteV3RouteKey } from "./routes";
import "./site-v3.css";

const productKeys: SiteV3RouteKey[] = ["documents", "installation", "choices", "records", "marketpass"];

export function SiteV3Header() {
  const { pathname } = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [productOpen, setProductOpen] = useState(false);
  const menuToggle = useRef<HTMLButtonElement>(null);
  const productToggle = useRef<HTMLButtonElement>(null);
  const productMenu = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);

  const current = (key: SiteV3RouteKey) => (pathname.replace(/\/$/, "") === siteV3Routes[key] ? "page" : undefined);

  useEffect(() => {
    setMenuOpen(false);
    setProductOpen(false);
  }, [pathname]);

  const onKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      const active = document.activeElement;
      if (productOpen) {
        setProductOpen(false);
        if (productMenu.current?.contains(active)) productToggle.current?.focus();
        if (!menuOpen) return;
      }
      if (menuOpen) {
        setMenuOpen(false);
        setProductOpen(false);
        if (!active || active === document.body || navRef.current?.contains(active) || active === menuToggle.current) {
          menuToggle.current?.focus();
        }
      }
    },
    [menuOpen, productOpen],
  );

  useEffect(() => {
    if (!menuOpen && !productOpen) return;
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [menuOpen, productOpen, onKeyDown]);

  useEffect(() => {
    if (!productOpen) return;
    const onPointer = (event: PointerEvent) => {
      if (!productMenu.current?.contains(event.target as Node)) setProductOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [productOpen]);

  return (
    <header className="site-header">
      <Link className="logo" to={siteV3Routes.home} aria-label="AutoLabels home">
        <Wordmark />
      </Link>
      <button
        ref={menuToggle}
        type="button"
        className="menu-toggle"
        aria-label="Menu"
        aria-expanded={menuOpen}
        aria-controls="site-v3-nav"
        onClick={() => setMenuOpen((open) => !open)}
      >
        <Icon name="menu" />
      </button>
      <nav ref={navRef} id="site-v3-nav" aria-label="Main navigation" className={menuOpen ? "open" : undefined}>
        <div ref={productMenu} className={productOpen ? "product-menu open" : "product-menu"}>
          <button
            ref={productToggle}
            type="button"
            aria-expanded={productOpen}
            aria-controls="site-v3-product-links"
            onClick={() => setProductOpen((open) => !open)}
          >
            Product <Icon name="chevron" />
          </button>
          <div id="site-v3-product-links" className="product-links">
            {productKeys.map((key) => (
              <Link key={key} to={siteV3Routes[key]} aria-current={current(key)}>
                {siteV3Titles[key]}
              </Link>
            ))}
          </div>
        </div>
        <Link to={siteV3Routes.documents} aria-current={current("documents")}>
          Documents &amp; Stickers
        </Link>
        <Link to={siteV3Routes.recon} aria-current={current("recon")}>
          Inventory &amp; Recon <Tag>Rolling out</Tag>
        </Link>
        <Link to={siteV3Routes.pricing} aria-current={current("pricing")}>
          Pricing
        </Link>
        <Link className="nav-login" to="/login">
          Login
        </Link>
        <Button>Request a Demo</Button>
      </nav>
    </header>
  );
}

export function SiteV3Footer() {
  return (
    <footer className="site-footer">
      <span>
        © 2026 AutoLabels.io <span className="divider">|</span> Proposed design · Demo people, vehicle and data
      </span>
      <div>
        <Link to={siteV3Routes.records}>FTC alignment</Link>
        <Link to="/privacy">Privacy</Link>
        <Link to="/terms">Terms</Link>
      </div>
    </footer>
  );
}

export function SiteV3Frame({ children }: { children: ReactNode }) {
  return (
    <div className="site-v3">
      <SiteV3Header />
      {children}
      <SiteV3Footer />
    </div>
  );
}

export default function SiteV3Layout() {
  return (
    <SiteV3Frame>
      <Suspense fallback={<main className="page" aria-busy="true" />}>
        <Outlet />
      </Suspense>
    </SiteV3Frame>
  );
}
