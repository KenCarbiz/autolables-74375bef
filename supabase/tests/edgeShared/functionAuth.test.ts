// ── Caller authentication: the contract, not the library ───────────────────
//
// `@supabase/server` does the verifying and is not re-tested here. What IS
// tested is everything around it that we own and that a mistake in would be
// silent: which keys are trusted, where a credential is read from, what a
// verified identity is then allowed to do, and — by source guard — that the
// writer still cannot reach money before any of it has run.

import { describe, it, expect } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, execSync } from "node:child_process";
import {
  SECRET_KEY_ENV_NAMES, FORBIDDEN_SECRET_ENV_NAMES,
  buildSecretKeySet, credentialCarrier, decideUserAuthorization,
  denyForVerifierStatus, jwksSource, readCredentials, redactCredentials,
  constantTimeEquals, matchesLegacyServiceRole, matchesDedicatedInvocationKey,
  WRITER_AUTH_HEADER, WRITER_AUTH_ENV_NAME, CLIENT_VISIBLE_ENV_PREFIXES,
  isClientVisibleEnvName,
  DENY_UNAUTHENTICATED, DENY_NOT_A_MEMBER, DENY_MISCONFIGURED,
} from "../../functions/_shared/functionAuth.ts";

/** Source with comments removed, so a guard cannot fire on documentation. */
const stripComments = (src: string): string =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

/**
 * Trees outside the committed-source boundary. `grep -r` walks every directory
 * it is not told to skip, so these are excluded at traversal time rather than
 * filtered out of the results afterwards: node_modules alone is ~480 MB, and
 * walking it pushed this scan past vitest's default timeout whenever the rest
 * of the suite competed for I/O. None of them hold tracked files, so the
 * scanned set is exactly the committed source either way.
 */
const UNSCANNED_DIRS = [
  "node_modules", ".git", "dist", "dist-ssr",
  "coverage", ".turbo", ".vite", ".cache", ".temp",
] as const;

/** Committed-source file types the secret scan covers. */
const SCANNED_GLOBS = ["*.ts", "*.tsx", "*.sql", "*.toml", "*.json"] as const;

/**
 * The forbidden shape: the env name bound to a literal value. The single
 * backslash matters. `\\s` in an ERE is an escaped backslash, so the earlier
 * spelling demanded a literal `\` before the `=` and could not match any real
 * assignment — the guard passed because it found nothing it was able to find.
 */
const secretAssignment = () =>
  `${WRITER_AUTH_ENV_NAME}\\s*=\\s*["'][A-Za-z0-9+/=_-]{16,}`;

/**
 * Scan one tree for a committed secret assignment; returns matching lines.
 *
 * Argv, not a shell command line. The pattern carries a `'` inside its `["']`
 * character class, and quoting that into a shell string is what the previous
 * spelling got wrong. Passing argv directly removes the quoting layer, and with
 * it the whole class of bug that left this guard matching nothing.
 */
const scanForCommittedSecret = (root: string): string => {
  try {
    return execFileSync("grep", [
      "-rnE", secretAssignment(),
      ...UNSCANNED_DIRS.map((d) => `--exclude-dir=${d}`),
      ...SCANNED_GLOBS.map((g) => `--include=${g}`),
      root,
    ], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch (err) {
    // grep exits 1 for "no matches". Any other status is a real failure and
    // must not be swallowed into a passing guard.
    if ((err as { status?: number }).status === 1) return "";
    throw err;
  }
};

const WRITER = "supabase/functions/market-valuation-write/index.ts";
const writerSrc = () => readFileSync(WRITER, "utf8");

/**
 * The writer with whole-line comments removed.
 *
 * The negative guards below are about what the function DOES, and the file
 * documents the defect it replaced by name. Asserting against raw text would
 * force the explanation to be deleted to keep the test green — which is the
 * wrong trade: the comment is why the next person does not reintroduce it.
 * Only full-line comments are stripped, so `https://` inside an import is
 * untouched.
 */
const writerCode = () =>
  writerSrc()
    .split("\n")
    .filter((line) => {
      const t = line.trim();
      return !(t.startsWith("//") || t.startsWith("*") || t.startsWith("/*"));
    })
    .join("\n");

const envOf = (map: Record<string, string>) => (name: string) => map[name];

const SERVICE_ROLE = "eyJhbGciOiJIUzI1NiJ9.service-role-fixture.signature";
const PUBLISHABLE = "eyJhbGciOiJIUzI1NiJ9.publishable-fixture.signature";
const MODERN_SECRET = "sb_secret_fixture_abcdefghijklmnop";

// ── Which keys are trusted ─────────────────────────────────────────────────

describe("trusted secret key set", () => {
  it("is a set, so a rotation can keep two keys live at once", () => {
    const keys = buildSecretKeySet(envOf({
      SUPABASE_SECRET_KEYS: JSON.stringify({ current: MODERN_SECRET, previous: "sb_secret_old_key_value" }),
      SUPABASE_SERVICE_ROLE_KEY: SERVICE_ROLE,
    }));
    expect(Object.keys(keys).sort()).toEqual(["current", "previous", "service_role"]);
    expect(Object.values(keys)).toContain(MODERN_SECRET);
    expect(Object.values(keys)).toContain(SERVICE_ROLE);
  });

  it("keeps the platform service-role key trusted, so existing callers survive", () => {
    // The live marketcheck-market-pricing proxy sends exactly this credential
    // and must not be redeployed as part of this change.
    const keys = buildSecretKeySet(envOf({ SUPABASE_SERVICE_ROLE_KEY: SERVICE_ROLE }));
    expect(Object.values(keys)).toEqual([SERVICE_ROLE]);
  });

  it("never trusts a publishable or anon key, whatever it is named", () => {
    const keys = buildSecretKeySet(envOf({
      SUPABASE_ANON_KEY: PUBLISHABLE,
      SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE,
      SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ web: PUBLISHABLE }),
    }));
    expect(keys).toEqual({});
    for (const forbidden of FORBIDDEN_SECRET_ENV_NAMES) {
      expect(SECRET_KEY_ENV_NAMES as readonly string[]).not.toContain(forbidden);
    }
  });

  it("survives a malformed rotation blob without widening trust", () => {
    expect(buildSecretKeySet(envOf({ SUPABASE_SECRET_KEYS: "{not json" }))).toEqual({});
    expect(buildSecretKeySet(envOf({ SUPABASE_SECRET_KEYS: '["array"]' }))).toEqual({});
    expect(buildSecretKeySet(envOf({ SUPABASE_SECRET_KEYS: '{"blank":""}' }))).toEqual({});
  });

  it("is empty when nothing is configured, so nothing is trusted by default", () => {
    expect(buildSecretKeySet(envOf({}))).toEqual({});
  });
});

// ── Where a credential is read from ────────────────────────────────────────

describe("credential presentation", () => {
  const post = (headers: Record<string, string>) =>
    new Request("https://example.test/market-valuation-write", { method: "POST", headers });

  it("reads a bearer token and an apikey header", () => {
    const c = readCredentials(post({ Authorization: `Bearer ${SERVICE_ROLE}`, apikey: MODERN_SECRET }));
    expect(c.token).toBe(SERVICE_ROLE);
    expect(c.apikey).toBe(MODERN_SECRET);
  });

  it("mirrors a lone bearer into apikey, so the live proxy keeps working", () => {
    // The proxy sends Authorization only. Secret mode reads apikey only.
    const carrier = credentialCarrier(post({ Authorization: `Bearer ${SERVICE_ROLE}` }));
    expect(carrier.headers.get("apikey")).toBe(SERVICE_ROLE);
    expect(carrier.headers.get("authorization")).toBe(`Bearer ${SERVICE_ROLE}`);
  });

  it("never overwrites an apikey the caller actually sent", () => {
    const carrier = credentialCarrier(post({ Authorization: `Bearer ${SERVICE_ROLE}`, apikey: MODERN_SECRET }));
    expect(carrier.headers.get("apikey")).toBe(MODERN_SECRET);
  });

  it("invents no credential when the caller presented none", () => {
    const carrier = credentialCarrier(post({}));
    expect(carrier.headers.get("apikey")).toBeNull();
    expect(carrier.headers.get("authorization")).toBeNull();
  });

  it("carries headers only, leaving the handler's body untouched", async () => {
    const req = new Request("https://example.test/x", {
      method: "POST",
      headers: { Authorization: `Bearer ${SERVICE_ROLE}`, "content-type": "application/json" },
      body: JSON.stringify({ vin: "3PCAJ5FB1SF109708" }),
    });
    const carrier = credentialCarrier(req);
    expect(carrier.method).toBe("GET");
    expect(req.bodyUsed).toBe(false);
    // The handler can still read its own body afterwards.
    await expect(req.json()).resolves.toEqual({ vin: "3PCAJ5FB1SF109708" });
  });

  it("ignores a non-bearer authorization scheme", () => {
    expect(readCredentials(post({ Authorization: `Basic ${SERVICE_ROLE}` })).token).toBeNull();
  });
});

// ── Where user tokens are verified ─────────────────────────────────────────

describe("jwks source", () => {
  it("falls back to the project's published endpoint, which the platform does not set", () => {
    expect(jwksSource(envOf({ SUPABASE_URL: "https://onnbmmdbrsgytfozfozn.supabase.co" })))
      .toBe("https://onnbmmdbrsgytfozfozn.supabase.co/auth/v1/.well-known/jwks.json");
  });

  it("prefers an explicitly configured url", () => {
    expect(jwksSource(envOf({ SUPABASE_JWKS_URL: "https://x/jwks", SUPABASE_URL: "https://x.supabase.co" })))
      .toBe("https://x/jwks");
  });

  it("returns a url and never an inline key set", () => {
    // An inline SUPABASE_JWKS would have to be asserted into JSONWebKeySet —
    // an unchecked claim about a security-critical value. The remote form
    // needs no such claim.
    const src = jwksSource(envOf({ SUPABASE_JWKS: '{"keys":[]}', SUPABASE_URL: "https://x.supabase.co" }));
    expect(src).toBe("https://x.supabase.co/auth/v1/.well-known/jwks.json");
  });

  it("is null when there is nothing to verify against", () => {
    expect(jwksSource(envOf({}))).toBeNull();
  });
});

// ── What a verified identity may do ────────────────────────────────────────

describe("tenant authorization for a verified user", () => {
  it("lets a platform admin act on any tenant", () => {
    expect(decideUserAuthorization({ userId: "u1", isPlatformAdmin: true, isTenantMember: false }))
      .toEqual({ ok: true, mode: "user", userId: "u1" });
  });

  it("lets a member act on their own tenant", () => {
    expect(decideUserAuthorization({ userId: "u2", isPlatformAdmin: false, isTenantMember: true }))
      .toEqual({ ok: true, mode: "user", userId: "u2" });
  });

  it("refuses a signed-in stranger with 403, not 401", () => {
    // The distinction matters: they authenticated fine, they just do not own
    // this dealer's data.
    expect(decideUserAuthorization({ userId: "u3", isPlatformAdmin: false, isTenantMember: false }))
      .toEqual(DENY_NOT_A_MEMBER);
  });

  it("refuses a verified token that identifies no user", () => {
    expect(decideUserAuthorization({ userId: null, isPlatformAdmin: true, isTenantMember: true }))
      .toEqual(DENY_UNAUTHENTICATED);
  });
});

describe("verifier failures map to responses", () => {
  it("answers 401 for anything the caller got wrong, without saying which half", () => {
    for (const status of [400, 401, 403, undefined, null]) {
      expect(denyForVerifierStatus(status as number)).toEqual(DENY_UNAUTHENTICATED);
    }
    expect(DENY_UNAUTHENTICATED.error).toBe("authentication required");
  });

  it("answers 500 for a server misconfiguration rather than blaming the caller", () => {
    // Answering 401 to "no keys are configured" is exactly how the original
    // defect stayed invisible: it looked like every caller was unauthorised.
    expect(denyForVerifierStatus(500)).toEqual(DENY_MISCONFIGURED);
    expect(DENY_MISCONFIGURED.status).toBe(500);
  });
});

describe("credential redaction", () => {
  it("strips a secret from anything about to be serialized", () => {
    const out = redactCredentials({ note: `bearer ${SERVICE_ROLE}`, nested: { k: SERVICE_ROLE } }, [SERVICE_ROLE]);
    expect(JSON.stringify(out)).not.toContain(SERVICE_ROLE);
    expect(out.nested.k).toBe("[redacted]");
  });

  it("ignores trivially short values so it cannot blank out ordinary text", () => {
    expect(redactCredentials({ a: "yes" }, ["yes"])).toEqual({ a: "yes" });
  });
});

// ── The writer still cannot reach money before authenticating ──────────────

describe("writer authentication wiring", () => {
  it("no longer decides trust by comparing against one environment variable", () => {
    const code = writerCode();
    // The env var is READ again by the legacy compatibility path, which is
    // fine and necessary. What must never come back is deciding trust with a
    // string comparison against it.
    expect(code).not.toMatch(/auth\s*!==\s*SERVICE_KEY/);
    expect(code).not.toMatch(/===\s*SERVICE_KEY/);
    expect(code).not.toMatch(/[!=]==\s*Deno\.env\.get\(/);
    expect(code).not.toContain("SERVICE_KEY ||");
    // and the old unverified fallback is gone with it
    expect(code).not.toContain("auth.getUser(");
    // the only use of the canonical key is the constant-time matcher
    expect(code).toContain("matchesLegacyServiceRole(");
  });

  it("delegates verification to the documented Supabase mechanism", () => {
    const src = writerSrc();
    expect(src).toMatch(/import \{ createSupabaseContext \} from "https:\/\/esm\.sh\/@supabase\/server@/);
    expect(src).toContain("createSupabaseContext(credentialCarrier(req)");
  });

  it("tries secret before user, and uses the wildcard so a named key set matches", () => {
    // Plain "secret" resolves to the key literally named `default`; without the
    // wildcard a named set matches nothing and 401s every trusted caller.
    expect(writerSrc()).toContain('auth: ["secret:*", "user"]');
  });

  it("authenticates before the reservation, the provider call and every insert", () => {
    const src = writerSrc();
    const authAt = src.indexOf("await authenticateCaller(");
    for (const spend of [
      "market_reserve_provider_call",
      "callProvider(",
      "market_valuation_commit",
      'from("audit_log").insert(',
    ]) {
      const at = src.indexOf(spend);
      expect(at).toBeGreaterThan(-1);
      expect(at).toBeGreaterThan(authAt);
    }
    // and the handler returns immediately when it is not satisfied
    expect(src).toMatch(/if \(!caller\.ok\) return json\(caller\.status/);
  });

  it("logs only the failure code and non-secret shape, never a credential", () => {
    const code = writerCode();
    expect(code).toContain('console.error("writer_auth_denied", error.code,');
    expect(code).not.toMatch(/console\.(log|error|warn)\([^)]*\berror\.toJSON\(\)/);
    // Presence booleans are fine and are why this diagnostic exists; the
    // credential VALUES are what must never reach a log.
    expect(code).not.toMatch(/presented\.apikey\s*[,}]/);
    expect(code).not.toMatch(/presented\.token\s*[,}]/);
    expect(code).not.toMatch(/(apikey|token)(\.slice|\.substring|\.length)/);
  });

  it("keeps CORS preflight ahead of authentication", () => {
    const src = writerSrc();
    expect(src.indexOf("preflight(req)")).toBeLessThan(src.indexOf("await authenticateCaller("));
  });

  it("contains no secret-shaped literal", () => {
    const code = writerCode();
    expect(code).not.toMatch(/sb_secret_[A-Za-z0-9_-]{8,}/);
    expect(code).not.toMatch(/eyJ[A-Za-z0-9_-]{20,}\./);
  });
});

// ── Legacy service-role compatibility ──────────────────────────────────────
//
// The modern verifier answers INVALID_API_KEY for a legacy JWT-shaped
// service_role key, which is this project's canonical credential. The
// compatibility path accepts that ONE value and nothing that merely resembles
// it. These tests are the difference between "a narrow compatibility shim" and
// "a second way in".

const CANONICAL =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJvbGUiOiJzZXJ2aWNlX3JvbGUifQ.canonical-fixture-signature";

const creds = (h: Record<string, string>) => readCredentials(new Request("https://x/f", { headers: h }));

describe("constant-time comparison", () => {
  it("is true only for identical strings", async () => {
    expect(await constantTimeEquals(CANONICAL, CANONICAL)).toBe(true);
    expect(await constantTimeEquals(CANONICAL, CANONICAL + "x")).toBe(false);
    expect(await constantTimeEquals("a", "b")).toBe(false);
  });

  it("absorbs a length difference instead of exiting early on it", async () => {
    // Both operands are digested to 32 bytes before anything is compared, so
    // "wrong length" and "wrong content" are indistinguishable to a caller.
    expect(await constantTimeEquals("short", "a-much-longer-value-entirely")).toBe(false);
    expect(await constantTimeEquals(CANONICAL, CANONICAL.slice(0, 10))).toBe(false);
  });

  it("treats an absent operand as no match, never as a match", async () => {
    expect(await constantTimeEquals("", "")).toBe(false);
    expect(await constantTimeEquals("", CANONICAL)).toBe(false);
    expect(await constantTimeEquals(CANONICAL, "")).toBe(false);
  });
});

describe("legacy service-role compatibility", () => {
  it("accepts the canonical key in the apikey header", async () => {
    expect(await matchesLegacyServiceRole(creds({ apikey: CANONICAL }), CANONICAL)).toBe(true);
  });

  it("accepts the canonical key as Authorization-only, preserving the proxy contract", async () => {
    // marketcheck-market-pricing sends no apikey header and must keep working.
    expect(await matchesLegacyServiceRole(
      creds({ Authorization: `Bearer ${CANONICAL}` }), CANONICAL,
    )).toBe(true);
  });

  it("rejects a different project's legacy service-role JWT", async () => {
    const otherProject =
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJvbGUiOiJzZXJ2aWNlX3JvbGUifQ.a-different-projects-signature";
    expect(await matchesLegacyServiceRole(creds({ apikey: otherProject }), CANONICAL)).toBe(false);
  });

  it("rejects a legacy anon JWT", async () => {
    const anon =
      "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJvbGUiOiJhbm9uIn0.anon-fixture-signature";
    expect(await matchesLegacyServiceRole(creds({ apikey: anon }), CANONICAL)).toBe(false);
    expect(await matchesLegacyServiceRole(creds({ Authorization: `Bearer ${anon}` }), CANONICAL)).toBe(false);
  });

  it("rejects the canonical key with its final character altered", async () => {
    const altered = CANONICAL.slice(0, -1) + (CANONICAL.endsWith("e") ? "f" : "e");
    expect(altered).not.toBe(CANONICAL);
    expect(await matchesLegacyServiceRole(creds({ apikey: altered }), CANONICAL)).toBe(false);
  });

  it("rejects a truncated key", async () => {
    expect(await matchesLegacyServiceRole(creds({ apikey: CANONICAL.slice(0, -1) }), CANONICAL)).toBe(false);
    expect(await matchesLegacyServiceRole(creds({ apikey: CANONICAL.slice(0, 20) }), CANONICAL)).toBe(false);
  });

  it("rejects an empty credential", async () => {
    expect(await matchesLegacyServiceRole(creds({ apikey: "" }), CANONICAL)).toBe(false);
    expect(await matchesLegacyServiceRole(creds({}), CANONICAL)).toBe(false);
  });

  it("is unavailable, not permissive, when the runtime has no service-role key", async () => {
    for (const configured of [undefined, null, "", "   "]) {
      expect(await matchesLegacyServiceRole(creds({ apikey: CANONICAL }), configured)).toBe(false);
    }
  });

  it("does not accept a forged privileged claim", async () => {
    // The payload says service_role. Nothing reads it, so it buys nothing.
    const forged = [
      "eyJhbGciOiJub25lIn0",
      btoa(JSON.stringify({ iss: "supabase", role: "service_role", admin: true })),
      "forged",
    ].join(".");
    expect(await matchesLegacyServiceRole(creds({ apikey: forged }), CANONICAL)).toBe(false);
    expect(await matchesLegacyServiceRole(creds({ Authorization: `Bearer ${forged}` }), CANONICAL)).toBe(false);
  });

  it("never returns true for a credential that is merely shaped like the real one", async () => {
    const sameLength = "x".repeat(CANONICAL.length);
    expect(sameLength.length).toBe(CANONICAL.length);
    expect(await matchesLegacyServiceRole(creds({ apikey: sameLength }), CANONICAL)).toBe(false);
  });
});

describe("the removed defect stays removed", () => {
  it("no direct equality against the service-role key returns an authorization", () => {
    // Comments are stripped first. Both files DOCUMENT the deleted line, and a
    // guard that fires on its own documentation teaches people to delete the
    // documentation.
    const src = stripComments(
      writerSrc() + "\n" + readFileSync("supabase/functions/_shared/functionAuth.ts", "utf8"),
    );
    expect(src).not.toMatch(/auth\s*!==\s*SERVICE_KEY/);
    expect(src).not.toMatch(/auth\s*===\s*SERVICE_KEY/);
    expect(src).not.toMatch(/[!=]==\s*Deno\.env\.get\(\s*["']SUPABASE_SERVICE_ROLE_KEY["']\s*\)/);
    expect(src).not.toMatch(/SERVICE_ROLE_KEY["']\s*\)\s*[!=]==/);
  });

  it("the legacy comparison is the keyed-digest one, not a string compare", () => {
    const mod = readFileSync("supabase/functions/_shared/functionAuth.ts", "utf8");
    const fn = mod.slice(mod.indexOf("export async function matchesLegacyServiceRole"));
    const body = fn.slice(0, fn.indexOf("\n}"));
    expect(body).toContain("constantTimeEquals");
    expect(body).not.toMatch(/[!=]==\s*configured/);
  });

  it("authentication is resolved before any spend, reservation or commit", () => {
    const src = writerSrc();
    const auth = src.indexOf("const caller = await authenticateCaller(");
    for (const later of [
      "market_reserve_provider_call", "callProvider(", "market_valuation_commit",
      'from("vehicle_listings").update(',
    ]) {
      expect(src.indexOf(later)).toBeGreaterThan(auth);
    }
  });

  it("logs no credential, only presence and configuration shape", () => {
    const src = writerSrc();
    const log = src.slice(src.indexOf('console.error("writer_auth_denied"'));
    const block = log.slice(0, log.indexOf("});") + 3);
    expect(block).toContain("apikey_present");
    expect(block).not.toMatch(/presented\.(apikey|token)\s*[,})]/);
    expect(block).not.toContain("SECRET_KEYS[");
    expect(block).not.toMatch(/\.slice\(/);
    // A COUNT of configured keys is fine; the LENGTH of a presented credential
    // is not — it narrows the search space for whoever reads the logs.
    expect(block).not.toMatch(/presented\.(apikey|token)\s*\.\s*length/);
    expect(block).not.toMatch(/\b(apikey|token|credential)_length\b/);
  });
});

// ── Gateway configuration ──────────────────────────────────────────────────
//
// Turning off the platform's JWT gate is the kind of change that is safe
// exactly once and dangerous forever after, so it is pinned here rather than
// left to a reviewer's memory. The gate is off because a trusted caller
// presents a secret in `apikey`, which the gate rejects before the handler can
// see it; the handler is what actually authenticates, and these guards assert
// it still does, in the right order.

const CONFIG = "supabase/config.toml";
const configSrc = () => readFileSync(CONFIG, "utf8");

/** Every function block and its verify_jwt value, parsed from the real file. */
function verifyJwtByFunction(): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  let current: string | null = null;
  for (const raw of configSrc().split("\n")) {
    const line = raw.trim();
    if (line.startsWith("#")) continue;
    const header = line.match(/^\[functions\.([A-Za-z0-9_-]+)\]$/);
    if (header) { current = header[1]; continue; }
    const setting = line.match(/^verify_jwt\s*=\s*(true|false)$/);
    if (setting && current) { out[current] = setting[1] === "true"; current = null; }
  }
  return out;
}

describe("edge function gateway configuration", () => {
  it("gives market-valuation-write an explicit configuration block", () => {
    expect(configSrc()).toContain("[functions.market-valuation-write]");
    expect(verifyJwtByFunction()).toHaveProperty("market-valuation-write");
  });

  it("disables the gateway JWT check for it, so an apikey secret reaches the handler", () => {
    expect(verifyJwtByFunction()["market-valuation-write"]).toBe(false);
  });

  it("requires the gateway JWT check for authenticated Chevrolet morning-report reads", () => {
    expect(verifyJwtByFunction()["autospy-morning-reports"]).toBe(true);
  });

  it("requires the gateway JWT check for authenticated morning inbox reads and acknowledgements", () => {
    expect(verifyJwtByFunction()["autospy-morning-notifications"]).toBe(true);
  });

  it("changes no other function's gate", () => {
    // Pinned in full. A future edit that flips any of these fails here rather
    // than in production, and `oem-*` / `packet-backfill` are deliberately
    // `true` because they spend money on an anonymous caller's behalf.
    expect(verifyJwtByFunction()).toEqual({
      "record-engagement": false,
      "vehicle-lookup": false,
      "autofilm-feed": false,
      // AutoFilm presents x-lookup-secret and no Supabase JWT; the handler
      // authenticates the secret or a tenant member before anything is spent.
      "instant-vin": false,
      "public-document-asset": false,
      "oem-brochure": true,
      "oem-owners-manual": true,
      "packet-backfill": true,
      "oem-document-store": true,
      "market-valuation-write": false,
      // Shoppers have no session; customer grants need a server-issued nonce
      // and staff_attest verifies the staff JWT in the handler.
      "consent-capture": false,
      // Signal House mints no Supabase JWT; the function authenticates the
      // delivery itself against SIGNALHOUSE_WEBHOOK_SECRET.
      "signalhouse-webhook": false,
      // RooftopOS spine: each authenticates in code and is dormant unless
      // ROOFTOP_INTEGRATIONS_ENABLED is "true".
      "rooftop-integrations": false,
      // Files.com folder webhooks carry no Supabase JWT; the receiver
      // verifies X-Files-Signature-V2 against FILESCOM_WEBHOOK_SECRET.
      "files-inventory-notify": false,
      // Share crawlers fetch the homepage og:image with no JWT. Settings
      // reads and writes re-check has_role admin inside the function.
      "link-previews": false,
      // Opened from an email link with no session; authenticates by an
      // HMAC-signed token and can only append a suppression row.
      "email-unsubscribe": false,
      // AutoFilm signs MPI events with AUTOFILM_MPI_SECRET; no Supabase JWT.
      "autofilm-mpi-ingest": false,
      // AutoCurb signs pulls with AUTOCURB_HANDOFF_SECRET; no Supabase JWT.
      "autocurb-handoff": false,
      // AutoFilm's server mints no Supabase JWT for this project; the receiver
      // verifies X-Autofilm-Signature against AUTOFILM_OWNERSHIP_SECRET.
      "autofilm-ownership-ingest": false,
      // AutoFilm's staff projection (x-lookup-secret) and AutoCurb's billing
      // events (X-Autospy-Signature) carry no Supabase JWT; staff ops verify
      // the bearer inside the function and answer 404 without paid access.
      "autospy": false,
      // Morning reports require a user JWT plus current scoped read authority.
      "autospy-morning-reports": true,
      "autospy-morning-notifications": true,
      // The private prospect site carries no JWT; admin routes re-check
      // has_role admin inside the function, and /site checks the link.
      "autospy-studio": false,
      // AutoFilm presents x-lookup-secret and no Supabase JWT; counts only.
      "integrity-evidence": false,
    });
  });

  it("states why the gate is off, next to the switch that turns it off", () => {
    const block = configSrc().slice(0, configSrc().indexOf("[functions.market-valuation-write]"));
    const preamble = block.slice(block.lastIndexOf("\n#", block.length));
    const whole = configSrc();
    const idx = whole.indexOf("[functions.market-valuation-write]");
    const comment = whole.slice(Math.max(0, idx - 1400), idx);
    expect(comment).toMatch(/does NOT make the function public/i);
    expect(comment).toContain("authenticateCaller");
    expect(comment).toMatch(/apikey/);
    expect(preamble.length).toBeGreaterThan(0);
  });
});

describe("no unauthenticated path reaches money or evidence", () => {
  const src = () => writerSrc();

  it("authenticates before the reservation, the provider call and every write", () => {
    const s = src();
    const authAt = s.indexOf("const caller = await authenticateCaller(");
    expect(authAt).toBeGreaterThan(-1);
    for (const guarded of [
      "market_reserve_provider_call",
      "callProvider(",
      "market_valuation_commit",
      'from("audit_log").insert(',
      'from("vehicle_listings").update(',
    ]) {
      expect(s.indexOf(guarded)).toBeGreaterThan(authAt);
    }
  });

  it("returns immediately when the caller is not authorized", () => {
    const s = src();
    const authAt = s.indexOf("const caller = await authenticateCaller(");
    const after = s.slice(authAt, authAt + 300);
    expect(after).toMatch(/if\s*\(\s*!caller\.ok\s*\)\s*return json\(caller\.status/);
  });

  it("has exactly one authentication call site and no bypass flag", () => {
    const s = src();
    expect(s.match(/authenticateCaller\(/g)?.length).toBe(2); // definition + call
    expect(s).not.toMatch(/skip_auth|bypass|allow_unauthenticated|x-internal-secret/i);
  });

  it("still verifies user JWTs against the project JWKS", () => {
    const s = src();
    expect(s).toContain('auth: ["secret:*", "user"]');
    expect(s).toMatch(/jwks:\s*JWKS/);
    expect(s).toContain("jwksSource(");
  });

  it("still requires constant-time equality for the legacy credential", () => {
    const mod = readFileSync("supabase/functions/_shared/functionAuth.ts", "utf8");
    const fn = mod.slice(mod.indexOf("export async function matchesLegacyServiceRole"));
    const body = fn.slice(0, fn.indexOf("\n}"));
    expect(body).toContain("constantTimeEquals");
    expect(body).not.toMatch(/[!=]==\s*configured/);
    expect(mod).toContain("crypto.subtle.importKey");
  });
});

describe("the budget cannot arm itself", () => {
  it("defaults to disabled in the schema", () => {
    const migration = readFileSync(
      "supabase/migrations/20260910140209_d9884db9-8fc7-4d63-bd50-b5e2ba5e5002.sql", "utf8",
    );
    const table = migration.slice(migration.indexOf("CREATE TABLE IF NOT EXISTS public.market_provider_budgets"));
    const body = table.slice(0, table.indexOf(");"));
    expect(body).toMatch(/enabled\s+boolean\s+NOT NULL\s+DEFAULT\s+false/i);
  });

  it("is never enabled from function code", () => {
    const s = writerSrc();
    expect(s).not.toMatch(/market_provider_budgets/);
    expect(s).not.toMatch(/enabled\s*:\s*true/);
  });
});

// ── Dedicated, function-scoped invocation secret ───────────────────────────
//
// Authorises exactly one function, grants no database access, and travels in
// its own header so it cannot be confused with — or forwarded as — an apikey
// or Authorization credential.

const WRITER_KEY = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

const reqWith = (headers: Record<string, string>, url = "https://x/functions/v1/market-valuation-write") =>
  new Request(url, { method: "POST", headers });

describe("dedicated invocation secret", () => {
  it("uses its own header and env name, not apikey or Authorization", () => {
    expect(WRITER_AUTH_HEADER).toBe("x-market-valuation-writer-key");
    expect(WRITER_AUTH_ENV_NAME).toBe("MARKET_VALUATION_WRITER_AUTH_KEY");
  });

  it("accepts the correct secret", async () => {
    expect(await matchesDedicatedInvocationKey(
      reqWith({ [WRITER_AUTH_HEADER]: WRITER_KEY }), WRITER_KEY,
    )).toBe(true);
  });

  it("rejects an incorrect secret", async () => {
    expect(await matchesDedicatedInvocationKey(
      reqWith({ [WRITER_AUTH_HEADER]: "a".repeat(WRITER_KEY.length) }), WRITER_KEY,
    )).toBe(false);
  });

  it("rejects an altered final character", async () => {
    const altered = WRITER_KEY.slice(0, -1) + (WRITER_KEY.endsWith("5") ? "6" : "5");
    expect(altered).not.toBe(WRITER_KEY);
    expect(await matchesDedicatedInvocationKey(reqWith({ [WRITER_AUTH_HEADER]: altered }), WRITER_KEY)).toBe(false);
  });

  it("rejects truncated and empty secrets", async () => {
    for (const bad of [WRITER_KEY.slice(0, -1), WRITER_KEY.slice(0, 8), ""]) {
      expect(await matchesDedicatedInvocationKey(reqWith({ [WRITER_AUTH_HEADER]: bad }), WRITER_KEY)).toBe(false);
    }
    expect(await matchesDedicatedInvocationKey(reqWith({}), WRITER_KEY)).toBe(false);
  });

  it("is unavailable, not permissive, when the runtime secret is missing", async () => {
    for (const configured of [undefined, null, "", "   "]) {
      expect(await matchesDedicatedInvocationKey(
        reqWith({ [WRITER_AUTH_HEADER]: WRITER_KEY }), configured,
      )).toBe(false);
    }
  });

  it("reads the secret only from its own header", async () => {
    // Presented in the wrong slot, it must not authenticate.
    expect(await matchesDedicatedInvocationKey(reqWith({ apikey: WRITER_KEY }), WRITER_KEY)).toBe(false);
    expect(await matchesDedicatedInvocationKey(
      reqWith({ Authorization: `Bearer ${WRITER_KEY}` }), WRITER_KEY,
    )).toBe(false);
  });

  it("compares in constant time over a fixed-width digest, never with ===", () => {
    const mod = readFileSync("supabase/functions/_shared/functionAuth.ts", "utf8");
    const fn = mod.slice(mod.indexOf("export async function matchesDedicatedInvocationKey"));
    const body = fn.slice(0, fn.indexOf("\n}"));
    expect(body).toContain("constantTimeEquals");
    expect(body).not.toMatch(/[!=]==\s*configured/);
    expect(body).not.toMatch(/presented\s*[!=]==\s*/);
  });
});

describe("the invocation secret cannot leak", () => {
  it("names every client-visible prefix as forbidden", () => {
    for (const prefix of ["VITE_", "PUBLIC_", "NEXT_PUBLIC_", "REACT_APP_"]) {
      expect(CLIENT_VISIBLE_ENV_PREFIXES as readonly string[]).toContain(prefix);
      expect(isClientVisibleEnvName(`${prefix}MARKET_VALUATION_WRITER_AUTH_KEY`)).toBe(true);
    }
    expect(isClientVisibleEnvName(WRITER_AUTH_ENV_NAME)).toBe(false);
  });

  it("is never read from a client-visible environment name", () => {
    const src = writerSrc() + readFileSync("supabase/functions/_shared/functionAuth.ts", "utf8");
    for (const prefix of CLIENT_VISIBLE_ENV_PREFIXES) {
      expect(src).not.toContain(`${prefix}MARKET_VALUATION`);
    }
  });

  it("never appears in the browser bundle's source tree", () => {
    // Nothing under src/ may reference the name; that tree is what ships.
    const hits = execSync(
      "grep -rl 'MARKET_VALUATION_WRITER_AUTH_KEY' src/ 2>/dev/null || true",
      { encoding: "utf8" },
    ).trim();
    expect(hits).toBe("");
  });

  it("is not exposed through the CORS allow-list", () => {
    // Only server callers send it. A browser that cannot send the header
    // cannot be tricked into spending a dealer's money with it.
    const http = readFileSync("supabase/functions/_shared/http.ts", "utf8");
    expect(http).not.toContain(WRITER_AUTH_HEADER);
  });

  it("is not logged, returned or written to evidence", () => {
    const src = writerSrc();
    // The diagnostic may record PRESENCE of the header, never its value.
    expect(src).not.toMatch(/console\.\w+\([^)]*headers\.get\(["']x-market-valuation-writer-key["']\)\s*[,)]\s*$/m);
    const log = src.slice(src.indexOf('console.error("writer_auth_denied"'));
    const block = log.slice(0, log.indexOf("});") + 3);
    expect(block).toContain("writer_key_header_present");
    expect(block).toMatch(/writer_key_header_present:\s*req\.headers\.get\([^)]*\)\s*!==\s*null/);
    // audit details and the response carry nothing of it
    const audit = src.slice(src.indexOf('from("audit_log").insert('));
    expect(audit.slice(0, audit.indexOf("});") + 3)).not.toContain("writer");
  });

  it("is absent from every committed file", () => {
    // The value lives only in managed secret storage. Nothing in the repo may
    // contain the env name paired with an assignment.
    expect(scanForCommittedSecret(".")).toBe("");
  });
});

describe("the committed-secret scan can actually catch a leak", () => {
  /** A throwaway tree holding the same planted secret in a scanned and an
   *  excluded location, so one scan answers both questions. */
  const plantSecret = (): string => {
    const root = mkdtempSync(join(tmpdir(), "committed-secret-scan-"));
    mkdirSync(join(root, "src"), { recursive: true });
    mkdirSync(join(root, "node_modules", "vendor"), { recursive: true });
    const planted = `const ${WRITER_AUTH_ENV_NAME} = "A1b2C3d4E5f6G7h8J9k0";\n`;
    writeFileSync(join(root, "src", "planted.ts"), planted);
    writeFileSync(join(root, "node_modules", "vendor", "planted.ts"), planted);
    return root;
  };

  const withPlantedSecret = (assert: (hits: string) => void): void => {
    const root = plantSecret();
    try {
      assert(scanForCommittedSecret(root));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };

  it("detects a forbidden assignment in a scanned source path", () => {
    withPlantedSecret((hits) => expect(hits).toContain(join("src", "planted.ts")));
  });

  it("does not traverse the same secret inside an excluded dependency tree", () => {
    withPlantedSecret((hits) => expect(hits).not.toContain("node_modules"));
  });

  it("finishes the repository scan well inside the default timeout", () => {
    const started = Date.now();
    scanForCommittedSecret(".");
    // Excluding the dependency tree takes this from ~12s to ~0.02s. The bound
    // is deliberately loose: it proves the traversal fix, not a benchmark.
    expect(Date.now() - started).toBeLessThan(3000);
  });
});

describe("the dedicated key is tried first and changes nothing else", () => {
  it("runs before the legacy and modern paths", () => {
    const src = writerSrc();
    const dedicated = src.indexOf("matchesDedicatedInvocationKey(");
    const legacy = src.indexOf("matchesLegacyServiceRole(");
    const modern = src.indexOf("createSupabaseContext(credentialCarrier(req)");
    expect(dedicated).toBeGreaterThan(-1);
    expect(dedicated).toBeLessThan(legacy);
    expect(legacy).toBeLessThan(modern);
  });

  it("still runs before any reservation, provider call or write", () => {
    const src = writerSrc();
    const authAt = src.indexOf("const caller = await authenticateCaller(");
    for (const guarded of [
      "market_reserve_provider_call", "callProvider(", "market_valuation_commit",
      'from("audit_log").insert(', 'from("vehicle_listings").update(',
    ]) {
      expect(src.indexOf(guarded)).toBeGreaterThan(authAt);
    }
  });

  it("leaves the legacy, modern and user paths intact", () => {
    const src = writerSrc();
    expect(src).toContain("matchesLegacyServiceRole(");
    expect(src).toContain('auth: ["secret:*", "user"]');
    expect(src).toMatch(/jwks:\s*JWKS/);
    expect(src).toContain("decideUserAuthorization(");
  });
});
