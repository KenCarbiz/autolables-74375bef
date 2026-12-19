import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import NotFound from "@/pages/NotFound";
import { AutospyError, useAutospyCall, useAutospyScope } from "@/hooks/useAutospyCapabilities";
import { accessVariant, type AccessVariant } from "./accessVariants";

// Drawn on a direct auto(SPY) link when the store has no active paid access.
// Navigation never leads here: unpaid stores have no auto(SPY) entry point.
// The server picks the artwork once per visit and says which action the
// caller's role allows; it never returns competitor or billing data, and the
// artwork never changes what the store may access.

const VISIT_KEY = "autospy.accessVisit";
let leaving: ReturnType<typeof setTimeout> | null = null;

// One visit per intentional entry: kept across a refresh (sessionStorage),
// dropped when the person navigates away inside the app.
function useVisitId(): string {
  const [id] = useState(() => {
    const prior = typeof sessionStorage !== "undefined" ? sessionStorage.getItem(VISIT_KEY) : null;
    if (prior) return prior;
    const next = crypto.randomUUID();
    try { sessionStorage.setItem(VISIT_KEY, next); } catch { /* storage unavailable: one visit per mount */ }
    return next;
  });
  useEffect(() => {
    if (leaving) { clearTimeout(leaving); leaving = null; }
    return () => { leaving = setTimeout(() => { try { sessionStorage.removeItem(VISIT_KEY); } catch { /* ignore */ } leaving = null; }, 0); };
  }, []);
  return id;
}

type Action = "view_plans" | "contact_sales" | "ask_admin";

export function AccessCard({ variant, action, preview = false }: { variant: AccessVariant; action: Action; preview?: boolean }) {
  const [imageOk, setImageOk] = useState(true);
  const primary = "inline-flex min-h-[44px] min-w-[192px] items-center justify-center rounded-lg bg-[#004DE8] px-6 text-[16px] font-semibold sm:min-h-[34px] sm:text-[15px] text-white hover:bg-[#003FC0] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#004DE8]";
  return (
    <article aria-labelledby={`access-${variant.id}`} className="w-full max-w-[728px] overflow-hidden rounded-[12px] border border-[#DDE3EE] bg-[#F1F3FB] shadow-[0_1px_2px_rgba(13,33,58,0.06)]">
      {imageOk ? (
        <img
          src={variant.header}
          width={728}
          height={309}
          alt=""
          onError={() => setImageOk(false)}
          className="block h-auto w-full"
          style={{ aspectRatio: "728 / 309", objectFit: "contain" }}
          draggable={false}
        />
      ) : (
        <div className="flex h-[38px] items-center bg-[#0D1B3D] px-5 text-[18px] font-bold text-white">auto<span className="text-[#5B8CFF]">(SPY)</span></div>
      )}
      <div className="flex flex-col items-center px-6 pb-6 text-center sm:pb-4">
        <span className={`relative rounded-full bg-[#DBE5FC] px-4 text-[13px] ${variant.option >= 3 ? "sm:-mt-2" : ""} font-semibold leading-[24px] text-[#1E3A8A]`}>Subscription required</span>
        <h1 id={`access-${variant.id}`} className="mt-2 text-[28px] font-extrabold leading-[34px] tracking-[-0.01em] text-[#0E1730] sm:mt-1.5 sm:text-[32px] sm:leading-[40px]">{variant.headline}</h1>
        <p className="mt-1 text-[16px] leading-[22px] text-[#4A5873] sm:mt-0 sm:text-[15px] sm:leading-[20px]">{variant.copy}</p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-x-9 gap-y-3 sm:mt-[13px]">
          {preview ? (
            <span className={primary} aria-hidden="true">View subscription</span>
          ) : action === "view_plans" ? (
            <Link to="/autospy/plans" className={primary}>View subscription</Link>
          ) : action === "contact_sales" ? (
            <a href="mailto:sales@autocurb.io?subject=auto(SPY)%20subscription" className={primary}>Contact us about auto(SPY)</a>
          ) : (
            <p className="max-w-[320px] text-[15px] font-semibold text-[#0E1730]">Ask your dealership administrator about auto(SPY).</p>
          )}
          {preview ? (
            <span className="text-[15px] font-semibold text-[#004DE8]" aria-hidden="true">Back to inventory</span>
          ) : (
            <Link to="/inventory" className="inline-flex min-h-[44px] items-center text-[16px] font-semibold text-[#004DE8] hover:underline sm:min-h-[34px] sm:text-[15px]">Back to inventory</Link>
          )}
        </div>
      </div>
    </article>
  );
}

export function AutospyAccessScreen() {
  const call = useAutospyCall();
  const { tenantId, rooftopId } = useAutospyScope();
  const visitId = useVisitId();
  const q = useQuery({
    queryKey: ["autospy", "access_screen", tenantId ?? "", rooftopId ?? "", visitId],
    queryFn: () => call<{ entitled: boolean; variantId?: string; action?: Action }>("access_screen", { visitId }),
    staleTime: Infinity,
    retry: false,
  });
  if (q.isLoading) return null;
  if (q.error instanceof AutospyError && q.error.status === 404) return <NotFound />;
  if (q.data?.entitled) return <NotFound />;
  return (
    <div className="flex w-full justify-center px-4 py-8 sm:py-12">
      <AccessCard variant={accessVariant(q.data?.variantId)} action={q.data?.action ?? "ask_admin"} />
    </div>
  );
}
