import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { Helmet } from "react-helmet-async";
import PublicLegalFooter from "./PublicLegalFooter";

const WITHOUT_OWN_FOOTER: RegExp[] = [
  /^\/(scan|onboarding|waitlist|lookup|reset-password)\/?$/,
  /^\/(sign|review|deal|install|inspect|title|ready|approve)\/[^/]+\/?$/,
  /^\/vehicle\/[^/]+\/?$/,
  /^\/v\/[^/]+\/(documents|great-buy)\/?$/,
  /^\/v\/[^/]+\/(?!verification$|dealer$|vehicle-history$)[^/]+\/?$/,
  /^\/v-classic\/[^/]+\/documents\/?$/,
];

const FALLBACK_ONLY: RegExp[] = [/^\/(v|v3|v-next|v-classic)\/[^/]+\/?$/];

const hasOwnLegalNav = () =>
  Array.from(document.querySelectorAll('nav[aria-label="Legal"]')).some((n) => !n.closest("[data-global-legal]"));

export const needsFallbackFooter = (pathname: string) => FALLBACK_ONLY.some((re) => re.test(pathname));

const PRIVATE_LINK_ROUTE = /^\/(sign|review|deal|install|inspect|title|ready|approve)\/[^/]+\/?$/;

export const needsGlobalLegalFooter = (pathname: string) => WITHOUT_OWN_FOOTER.some((re) => re.test(pathname));

export default function GlobalLegalFooter() {
  const { pathname } = useLocation();
  const [ownMissing, setOwnMissing] = useState(false);
  const fallback = needsFallbackFooter(pathname);

  useEffect(() => {
    if (!fallback) { setOwnMissing(false); return; }
    let timer: number | undefined;
    const check = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setOwnMissing(!hasOwnLegalNav()), 400);
    };
    check();
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => { window.clearTimeout(timer); observer.disconnect(); };
  }, [fallback, pathname]);

  if (!needsGlobalLegalFooter(pathname) && !(fallback && ownMissing)) return null;
  return (
    <div data-global-legal>
      {PRIVATE_LINK_ROUTE.test(pathname) && (
        <Helmet>
          <meta name="robots" content="noindex,nofollow" />
          <meta name="referrer" content="no-referrer" />
        </Helmet>
      )}
      <PublicLegalFooter className="border-t border-slate-100 bg-white pb-24" />
    </div>
  );
}
