// Only same-origin paths survive. "//host" and "/\host" are both read by
// browsers as protocol-relative, so they fall back like any foreign URL.
export const safeNext = (raw: string | null, fallback = "/dashboard"): string => {
  if (!raw) return fallback;
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return fallback;
  return raw;
};

export const loginPathFor = (pathname: string, search: string, expired: boolean): string => {
  const params = new URLSearchParams();
  if (expired) params.set("expired", "1");
  // The bare dashboard is the role-based default, so admins still land on /admin.
  if (pathname !== "/dashboard" || search) params.set("next", pathname + search);
  const qs = params.toString();
  return qs ? `/login?${qs}` : "/login";
};
