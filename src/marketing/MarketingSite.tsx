import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import Seo from "@/components/Seo";
import { supabase } from "@/integrations/supabase/client";
import {
  DEMO_CALENDAR_URL,
  INTEREST_KEYS,
  MARKETING_DESCRIPTIONS,
  MARKETING_PATHS,
  MARKETING_TITLES,
  MODAL_COPY,
  PLAN_KEYS,
  PLAN_NAMES,
  SCENES,
  SCENE_SELECTOR,
  paper,
  qx60Demo,
  renderMarketingPage,
  usd,
  type DocumentKind,
  type MarketingPage,
  type PlanKey,
} from "./content";
import { createCalNamespace, parseCalUrl, whenCalScript } from "./calEmbed";
import "./marketing.css";

type Theme = "light" | "dark";

const INQUIRY_SOURCE = "marketing_dealer_inquiry";
// Long enough for a slow dealership network, short enough that nobody is left
// watching a spinner; a late linkReady still wins over the failure card.
const CAL_LOAD_DEADLINE_MS = 10000;

function mountScene(root: HTMLElement, page: MarketingPage) {
  const main = root.querySelector<HTMLElement>(".page");
  const stage = main?.querySelector<HTMLElement>(SCENE_SELECTOR[page]);
  if (!main || !stage) return;
  const scene = SCENES[page];
  const photo = document.createElement("img");
  photo.className = "campaign-photo";
  photo.src = `/marketing/dealership/${page}.webp`;
  photo.alt = scene.alt;
  photo.width = 1672;
  photo.height = 941;
  if (page === "home" || page === "documents" || page === "pricing") photo.setAttribute("fetchpriority", "high");
  photo.style.objectPosition = scene.position;
  stage.classList.add("campaign-stage");
  main.classList.add("campaign-page");
  stage.prepend(photo);
  if (page === "choices" || page === "marketpass") {
    const mobile = photo.cloneNode() as HTMLImageElement;
    mobile.className = "mobile-scene";
    mobile.alt = "";
    mobile.setAttribute("aria-hidden", "true");
    main.querySelector(".intro")?.after(mobile);
  }
}

const LEGACY_ANCHORS: Record<string, MarketingPage> = {
  pricing: "pricing",
  passport: "marketpass",
  "passport-showcase": "marketpass",
  studio: "documents",
  power: "choices",
  risk: "records",
};

// Inbound links to the retired single-page landing (/#pricing, /#passport) and
// prototype-style hash routes (/#/documents) resolve to the new page routes.
function legacyHashTarget(hash: string): string | null {
  const raw = hash.replace(/^#\/?/, "");
  const [name, query = ""] = raw.split("?");
  const key = (name === "passport" && hash.startsWith("#/") ? "marketpass" : LEGACY_ANCHORS[name]) ??
    (hash.startsWith("#/") && name in MARKETING_PATHS ? (name as MarketingPage) : null);
  if (!key || key === "home") return null;
  return MARKETING_PATHS[key] + (query ? `?${query}` : "");
}

const field = (form: HTMLFormElement, name: string) =>
  (form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | null)?.value.trim() ?? "";

const MarketingSite = ({ page }: { page: MarketingPage }) => {
  const rootRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const html = useMemo(() => renderMarketingPage(page, location.search), [page, location.search]);

  useEffect(() => {
    if (page !== "home" || !location.hash) return;
    const target = legacyHashTarget(location.hash);
    if (target) navigate(target, { replace: true });
  }, [page, location.hash, navigate]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    if (new URLSearchParams(location.search).get("capture") === "full") root.dataset.capture = "full";
    else delete root.dataset.capture;
    root.innerHTML = html;
    mountScene(root, page);
    window.scrollTo(0, 0);
  }, [html, page, location.search]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const q = <T extends Element = HTMLElement>(s: string) => root.querySelector<T>(s);
    const qa = <T extends Element = HTMLElement>(s: string) => Array.from(root.querySelectorAll<T>(s));

    let resting: Theme = "light";
    const elections: Record<string, "accept" | "decline"> = {};
    let submitting = false;

    const setTheme = (t: Theme, remember = false) => {
      if (remember) resting = t;
      qa(".device").forEach((el) => (el.dataset.theme = t));
      qa<HTMLButtonElement>("button[data-theme]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.theme === resting)));
    };
    const opposite = (): Theme => (resting === "light" ? "dark" : "light");
    const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");

    const closeMenus = () => {
      q("#alm-nav")?.classList.remove("open");
      q(".menu-toggle")?.setAttribute("aria-expanded", "false");
      q(".product-menu")?.classList.remove("open");
      q("#product-toggle")?.setAttribute("aria-expanded", "false");
    };

    const openModal = (key: string) => {
      const [title, body] = MODAL_COPY[key] ?? MODAL_COPY.records;
      const dialog = q<HTMLDialogElement>("#alm-dialog");
      if (!dialog) return;
      q("#alm-dialog-title")!.textContent = title;
      q("#alm-dialog-body")!.textContent = body;
      dialog.showModal();
    };

    const demo = q<HTMLDialogElement>("#alm-demo");
    let demoTrigger: HTMLElement | null = null;
    let stopEmbed: (() => void) | null = null;
    const startEmbed = () => {
      const host = demo?.querySelector<HTMLElement>("[data-cal-embed]");
      if (!demo || !host) return;
      let live = true;
      const setState = (state: "loading" | "ready" | "blocked") => {
        if (live) demo.dataset.state = state;
      };
      setState("loading");
      const { origin, calLink, params } = parseCalUrl(DEMO_CALENDAR_URL);
      const ns = createCalNamespace(origin);
      const onReady = () => setState("ready");
      const onFailed = () => setState("blocked");
      ns.api("on", { action: "linkReady", callback: onReady });
      ns.api("on", { action: "linkFailed", callback: onFailed });
      ns.api("inline", { elementOrSelector: host, calLink, config: { ...params, layout: "month_view", theme: "light" } });
      ns.api("ui", { theme: "light", hideEventTypeDetails: false, layout: "month_view" });
      void whenCalScript().then((ok) => {
        if (!ok) onFailed();
      });
      const timer = window.setTimeout(() => {
        if (demo.dataset.state === "loading") setState("blocked");
      }, CAL_LOAD_DEADLINE_MS);
      stopEmbed = () => {
        live = false;
        window.clearTimeout(timer);
        ns.api("off", { action: "linkReady", callback: onReady });
        ns.api("off", { action: "linkFailed", callback: onFailed });
        host.replaceChildren();
        stopEmbed = null;
      };
    };
    const onDemoClose = () => {
      stopEmbed?.();
      document.documentElement.classList.remove("alm-demo-open");
      demoTrigger?.focus({ preventScroll: true });
      demoTrigger = null;
    };
    demo?.addEventListener("close", onDemoClose);
    const openDemo = (trigger: HTMLElement) => {
      closeMenus();
      if (!demo) {
        q<HTMLInputElement>("#inquiry input[name=name]")?.focus();
        return;
      }
      if (demo.open) return;
      demoTrigger = trigger;
      document.documentElement.classList.add("alm-demo-open");
      demo.showModal();
      startEmbed();
    };

    const onClick = (e: MouseEvent) => {
      const target = e.target as Element;
      const plainClick = !e.defaultPrevented && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
      const demoLink = target.closest<HTMLAnchorElement>("a[data-demo]");
      if (demoLink && plainClick) {
        e.preventDefault();
        openDemo(demoLink);
        return;
      }
      if (target.closest("[data-demo-close]") || (demo?.open && target === demo)) {
        demo?.close();
        return;
      }
      const a = target.closest<HTMLAnchorElement>("a[data-link]");
      if (a && plainClick) {
        e.preventDefault();
        q<HTMLDialogElement>("#original-addendum-dialog")?.close();
        if (demo?.open) {
          demoTrigger = null;
          demo.close();
        }
        closeMenus();
        navigate(a.getAttribute("href") ?? "/");
        return;
      }
      const proof = target.closest<HTMLButtonElement>("[data-proof-view]");
      if (proof) {
        const col = proof.closest(".proof-column");
        const native = proof.dataset.proofView === "ui";
        const art = col?.querySelector<HTMLElement>(".proof-art");
        const ui = col?.querySelector<HTMLElement>(".proof-native");
        if (art) art.hidden = native;
        if (ui) ui.hidden = !native;
        col?.querySelectorAll("[data-proof-view]").forEach((x) => x.setAttribute("aria-pressed", String(x === proof)));
        return;
      }
      const menu = target.closest(".menu-toggle");
      if (menu) {
        const on = menu.getAttribute("aria-expanded") !== "true";
        menu.setAttribute("aria-expanded", String(on));
        q("#alm-nav")?.classList.toggle("open", on);
        return;
      }
      const product = target.closest("#product-toggle");
      if (product) {
        const on = product.getAttribute("aria-expanded") !== "true";
        product.setAttribute("aria-expanded", String(on));
        q(".product-menu")?.classList.toggle("open", on);
        return;
      }
      const themeBtn = target.closest<HTMLButtonElement>("button[data-theme]");
      if (themeBtn) {
        setTheme(themeBtn.dataset.theme as Theme, true);
        return;
      }
      const doc = target.closest<HTMLButtonElement>("[data-document]");
      if (doc) {
        qa("[data-document]").forEach((x) => x.setAttribute("aria-pressed", String(x === doc)));
        const stage = q("#paper-preview");
        if (stage) {
          stage.innerHTML = paper(doc.dataset.document as DocumentKind);
          if (window.matchMedia("(max-width: 767px)").matches) stage.scrollIntoView({ block: "start" });
        }
        return;
      }
      const modal = target.closest<HTMLButtonElement>("[data-modal]");
      if (modal) {
        openModal(modal.dataset.modal ?? "records");
        return;
      }
      if (target.closest("#alm-dialog-close")) {
        q<HTMLDialogElement>("#alm-dialog")?.close();
        return;
      }
      const expand = target.closest<HTMLButtonElement>("[data-expand-addendum]");
      if (expand) {
        const dialog = q<HTMLDialogElement>("#original-addendum-dialog");
        if (!dialog || dialog.open) return;
        dialog.showModal();
        dialog.scrollTop = 0;
        dialog.addEventListener("close", () => expand.focus({ preventScroll: true }), { once: true });
        return;
      }
      const election = target.closest<HTMLButtonElement>("[data-election]");
      if (election) {
        const item = election.dataset.item ?? "";
        elections[item] = election.dataset.election as "accept" | "decline";
        qa<HTMLButtonElement>("[data-election]")
          .filter((x) => x.dataset.item === item)
          .forEach((x) => x.setAttribute("aria-pressed", String(x === election)));
        const amount = elections.valueshield === "accept" ? qx60Demo.optional.price : 0;
        const total = q("#added-total");
        if (total) total.textContent = usd(amount);
        const hint = q(".selection-total")?.nextElementSibling;
        if (hint) hint.textContent = "Sample selections only. Not signed or saved.";
      }
    };

    const hoverStages = qa("[data-hover-theme]");
    const enter = () => finePointer.matches && setTheme(opposite());
    const focusIn = () => setTheme(opposite());
    const leave = () => setTheme(resting);
    hoverStages.forEach((el) => {
      el.addEventListener("mouseenter", enter);
      el.addEventListener("mouseleave", leave);
      el.addEventListener("focus", focusIn);
      el.addEventListener("blur", leave);
    });

    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const nav = q("#alm-nav");
      const wasOpen = nav?.classList.contains("open") || q(".product-menu")?.classList.contains("open");
      closeMenus();
      if (wasOpen) q<HTMLButtonElement>(".menu-toggle")?.focus();
    };

    const forms = qa<HTMLFormElement>("form[data-inquiry]");
    const onSubmit = async (e: SubmitEvent) => {
      e.preventDefault();
      const form = e.currentTarget as HTMLFormElement | null;
      if (!form || submitting) return;
      const status = form.querySelector<HTMLElement>(".form-status");
      const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');
      if (!form.reportValidity()) return;
      if (field(form, "website")) {
        form.reset();
        if (status) status.textContent = "Thank you. We will be in touch shortly.";
        return;
      }
      const interest = field(form, "interest");
      const plan = field(form, "plan");
      const notes = [
        interest && (INTEREST_KEYS as readonly string[]).includes(interest) ? `Interest: ${interest}` : "",
        plan && (PLAN_KEYS as readonly string[]).includes(plan) ? `Plan: ${PLAN_NAMES[plan as PlanKey]}` : "",
      ].filter(Boolean).join(" · ");
      submitting = true;
      if (submit) {
        submit.disabled = true;
        submit.setAttribute("aria-busy", "true");
        submit.textContent = "Sending…";
      }
      if (status) status.textContent = "Sending your request…";
      const { error } = await supabase.from("waitlist_signups").insert({
        full_name: field(form, "name"),
        email: field(form, "email").toLowerCase(),
        dealership_name: field(form, "dealership"),
        phone: field(form, "phone") || null,
        notes: notes || null,
        source: INQUIRY_SOURCE,
        user_agent: typeof navigator !== "undefined" ? navigator.userAgent : null,
      });
      submitting = false;
      if (submit) {
        submit.removeAttribute("aria-busy");
        submit.textContent = "Request a demo";
      }
      if (error) {
        if (submit) submit.disabled = false;
        if (status) status.textContent = "We could not send your request. Please try again in a moment.";
        return;
      }
      form.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select").forEach((el) => (el.disabled = true));
      if (status) status.textContent = "Thank you. Your request was received and we will be in touch shortly.";
    };
    forms.forEach((f) => f.addEventListener("submit", onSubmit));

    root.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    setTheme("light", true);
    const review = new URLSearchParams(location.search);
    if (review.get("view") === "ui") q<HTMLButtonElement>("[data-proof-view=ui]")?.click();
    if (review.get("theme") === "dark") setTheme("dark", true);

    return () => {
      root.removeEventListener("click", onClick);
      document.removeEventListener("keydown", onKey);
      forms.forEach((f) => f.removeEventListener("submit", onSubmit));
      demo?.removeEventListener("close", onDemoClose);
      stopEmbed?.();
      document.documentElement.classList.remove("alm-demo-open");
      hoverStages.forEach((el) => {
        el.removeEventListener("mouseenter", enter);
        el.removeEventListener("mouseleave", leave);
        el.removeEventListener("focus", focusIn);
        el.removeEventListener("blur", leave);
      });
    };
  }, [html, navigate, location.search]);

  return (
    <>
      <Seo
        title={page === "home" ? "AutoLabels | Every vehicle. Clearly documented." : `${MARKETING_TITLES[page]} | AutoLabels`}
        description={MARKETING_DESCRIPTIONS[page]}
        path={MARKETING_PATHS[page]}
      />
      <div ref={rootRef} className="alm" />
    </>
  );
};

export default MarketingSite;
