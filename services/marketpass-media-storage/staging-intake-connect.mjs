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
