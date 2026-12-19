// Pure, dependency-free URL redaction shared by the browser tracker and the
// record-engagement edge function. Private tokens live in the path of the
// routes below; a full URL or referrer that reaches an analytics column would
// otherwise carry a working credential for that route.

export const PRIVATE_TOKEN_ROUTES = [
  "sign",
  "review",
  "deal",
  "install",
  "inspect",
  "title",
  "ready",
  "approve",
  "q",
] as const;

const PRIVATE_ROUTE_SET = new Set<string>(PRIVATE_TOKEN_ROUTES);

const ALLOWED_QUERY_KEYS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "src",
]);

const OWN_HOST = /(^|\.)(autolabels\.io|autocurb\.io|lovable\.app|lovable\.dev|lovableproject\.com)$|^localhost$/i;

const TOKEN_LIKE = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[A-Za-z0-9_-]{20,})$/;

export const REDACTED = "[redacted]";

const redactPath = (pathname: string): string => {
  const parts = pathname.split("/");
  for (let i = 0; i < parts.length - 1; i++) {
    if (PRIVATE_ROUTE_SET.has(parts[i].toLowerCase()) && parts[i + 1]) {
      return [...parts.slice(0, i + 1), REDACTED].join("/");
    }
  }
  return pathname;
};

const redactQuery = (search: URLSearchParams): string => {
  const kept: string[] = [];
  search.forEach((value, key) => {
    const k = key.toLowerCase();
    if (!ALLOWED_QUERY_KEYS.has(k)) return;
    if (TOKEN_LIKE.test(value)) return;
    kept.push(`${encodeURIComponent(k)}=${encodeURIComponent(value.slice(0, 100))}`);
  });
  return kept.join("&");
};

export function redactPrivateUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const input = raw.trim();
  if (!input) return null;
  let url: URL;
  try {
    url = new URL(input, "https://relative.invalid");
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const origin = url.host === "relative.invalid" ? "" : url.origin;
  const query = redactQuery(url.searchParams);
  return `${origin}${redactPath(url.pathname)}${query ? `?${query}` : ""}`;
}

export function redactReferrer(raw: string | null | undefined, ownHost?: string | null): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const own = OWN_HOST.test(url.hostname) || (!!ownHost && url.host === ownHost);
  return own ? redactPrivateUrl(url.href) : url.origin;
}

const PATH_IN_TEXT = new RegExp(`(/(?:${PRIVATE_TOKEN_ROUTES.join("|")})/)[^\\s/?#"'<>)]+`, "gi");

export function redactPrivatePathsInText(text: string | null | undefined): string | null {
  if (typeof text !== "string") return null;
  return text.replace(PATH_IN_TEXT, `$1${REDACTED}`);
}
