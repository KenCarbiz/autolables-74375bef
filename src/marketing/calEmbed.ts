// Cal.com's official inline embed, with the loader from Cal.com's Embed Snippet
// Generator reproduced so the script element is ours: its `error` event is the
// clearest signal that a network or extension is blocking the provider. Same
// loader and booking link as the RooftopOS site.
export const CAL_EMBED_SRC = "https://app.cal.com/embed/embed.js";

type CalQueue = { q: unknown[] };
export type CalNamespace = ((...args: unknown[]) => void) & CalQueue;
type CalGlobal = ((...args: unknown[]) => void) & CalQueue & { loaded?: boolean; ns: Record<string, CalNamespace> };

declare global {
  interface Window {
    Cal?: CalGlobal;
  }
}

let scriptState: "idle" | "loading" | "loaded" | "failed" = "idle";
const waiters = new Set<(ok: boolean) => void>();

function settle(ok: boolean) {
  scriptState = ok ? "loaded" : "failed";
  for (const w of waiters) w(ok);
  waiters.clear();
}

function installLoader(): CalGlobal {
  if (window.Cal) return window.Cal;
  const push = (target: CalQueue, args: unknown) => target.q.push(args);
  const cal = function (...args: unknown[]) {
    const self = window.Cal as CalGlobal;
    if (!self.loaded) {
      self.loaded = true;
      const script = document.createElement("script");
      script.src = CAL_EMBED_SRC;
      script.async = true;
      script.addEventListener("load", () => settle(true));
      script.addEventListener("error", () => settle(false));
      scriptState = "loading";
      document.head.appendChild(script);
    }
    if (args[0] === "init" && typeof args[1] === "string") {
      const name = args[1];
      if (!self.ns[name]) {
        const api = function (...inner: unknown[]) {
          push(api, inner);
        } as CalNamespace;
        api.q = [];
        self.ns[name] = api;
      }
      push(self.ns[name], args);
      push(self, ["initNamespace", name]);
      return;
    }
    push(self, args);
  } as CalGlobal;
  cal.q = [];
  cal.ns = {};
  window.Cal = cal;
  return cal;
}

/** Resolves false if the provider script cannot be fetched. */
export function whenCalScript(): Promise<boolean> {
  if (scriptState === "loaded") return Promise.resolve(true);
  if (scriptState === "failed") return Promise.resolve(false);
  return new Promise((resolve) => waiters.add(resolve));
}

/** https://cal.com/user/event?utm_source=x -> the embed's origin, calLink and carried query. */
export function parseCalUrl(url: string) {
  const parsed = new URL(url);
  return {
    origin: parsed.origin,
    calLink: parsed.pathname.replace(/^\/+|\/+$/g, ""),
    params: Object.fromEntries(parsed.searchParams.entries()),
  };
}

let sequence = 0;

// One namespace per opening, so a reopened dialog never inherits the readiness
// of a frame that no longer exists. Namespaces are never deleted: the provider's
// queue may still hold an initNamespace for one opened and closed before its
// script arrived, and it throws on a missing entry.
export function createCalNamespace(origin: string): { name: string; api: CalNamespace } {
  // A script that never arrived left nothing running, so a later opening starts
  // the loader over instead of reporting the old failure again.
  if (scriptState === "failed") {
    document.querySelector(`script[src="${CAL_EMBED_SRC}"]`)?.remove();
    delete window.Cal;
    scriptState = "idle";
  }
  const cal = installLoader();
  sequence += 1;
  const name = `autolabels-demo-${sequence}`;
  cal("init", name, { origin });
  return { name, api: cal.ns[name] };
}
