// Worker database connection for the staging intake edge function. The platform
// supplies SUPABASE_DB_URL (an owner connection); only its host, port and
// database are reused. The user is always mp_manual_intake_login (pooler form
// keeps the ".<project ref>" suffix) and the password is the staging secret
// MP_MANUAL_INTAKE_DB_PASSWORD that Ken generated on his own machine.
export function createWorkerQuery(env, postgres) {
  const raw = env?.SUPABASE_DB_URL, password = env?.MP_MANUAL_INTAKE_DB_PASSWORD;
  if (typeof raw !== "string" || typeof password !== "string" || password.length < 32 || typeof postgres !== "function") return null;
  let url;
  try { url = new URL(raw); } catch { return null; }
  const base = decodeURIComponent(url.username), dot = base.indexOf(".");
  const sql = postgres({
    host: url.hostname, port: Number(url.port || 5432), database: decodeURIComponent(url.pathname.slice(1)) || "postgres",
    username: "mp_manual_intake_login" + (dot > 0 ? base.slice(dot) : ""), password,
    ssl: url.searchParams.get("sslmode") === "disable" ? false : "require",
    max: 2, prepare: false, idle_timeout: 20, connect_timeout: 5, connection: { application_name: "marketpass-manual-intake" },
  });
  return async (text, values, { signal } = {}) => {
    if (signal?.aborted) throw Error("aborted");
    const pending = sql.unsafe(text, values);
    const stop = () => pending.cancel();
    signal?.addEventListener("abort", stop, { once: true });
    try { return Array.from(await pending); } finally { signal?.removeEventListener("abort", stop); }
  };
}

// Hosted edge entry only. The lower-level connection factory is also used by
// the disposable PostgreSQL test harness, which has no hosted project identity.
// A staging origin alone is not proof that the database URL targets staging.
export function stagingDatabaseIdentity(env, expectedRef) {
  if (typeof expectedRef !== "string" || !/^[a-z0-9]{20}$/.test(expectedRef)
    || env?.MP_MANUAL_INTAKE_ENABLED !== "staging"
    || env?.SUPABASE_URL !== "https://" + expectedRef + ".supabase.co"
    || typeof env?.SUPABASE_DB_URL !== "string") return false;
  try {
    const u = new URL(env.SUPABASE_DB_URL);
    if (!["postgresql:", "postgres:"].includes(u.protocol) || u.hash
      || u.pathname !== "/postgres" || !["", "5432", "6543"].includes(u.port)) return false;
    const modes = u.searchParams.getAll("sslmode");
    if (modes.length > 1 || (modes.length === 1 && !["require", "verify-ca", "verify-full"].includes(modes[0]))) return false;
    const user = decodeURIComponent(u.username);
    if (!user || user.includes("/") || user.includes("@")) return false;
    const dot = user.indexOf(".");
    const suffix = dot < 0 ? null : user.slice(dot + 1);
    if (u.hostname === "db." + expectedRef + ".supabase.co") return suffix === null || suffix === expectedRef;
    if (/^[a-z0-9-]+\.pooler\.supabase\.com$/.test(u.hostname)) return suffix === expectedRef;
    // Custom/internal hosts must receive independently reviewed identity
    // evidence before any allowlist expansion, never an implicit fallback.
    return false;
  } catch { return false; }
}
export function createStagingWorkerQuery(env, postgres, expectedRef) {
  return stagingDatabaseIdentity(env, expectedRef) ? createWorkerQuery(env, postgres) : null;
}
