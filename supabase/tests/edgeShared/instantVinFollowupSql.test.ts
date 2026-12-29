// Pins the text of the Instant VIN follow-up migration (20261223100000) and its rollback
// against the three applied files it builds on. The SQL itself is exercised on a scratch
// PostgreSQL by supabase/tests/instant_vin_admin_controls, instant_vin_settings_guard and
// supabase/proposed/tests/run-claims-scenarios.sh.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pullAuthorized } from "../../functions/instant-vin/service.ts";

describe("the Instant VIN follow-up migration (20261223100000)", () => {
  const proposed = (file: string) => readFileSync(resolve("supabase/proposed", file), "utf8");
  const up = proposed("20261223100000_instant_vin_followup.sql");
  const down = proposed("20261223100000_instant_vin_followup.rollback.sql");
  const code = (sql: string) => sql.replace(/^\s*--.*$/gm, "");
  /** One function's CREATE statement, from its name to the end of its body. */
  const definition = (sql: string, name: string, close: string) => {
    const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
    expect(start, name).toBeGreaterThanOrEqual(0);
    return sql.slice(start, sql.indexOf(close, start) + close.length);
  };
  const trimmed = (sql: string) => sql.split("\n").map((l) => l.trim());
  const profileLock = "PERFORM 1 FROM public.dealer_profiles dp WHERE dp.tenant_id = _tenant_id FOR UPDATE;";
  const redefined: Array<{ file: string; name: string; close: string; added: string[] }> = [
    { file: "20261223090200_instant_vin_settings_guard.sql", name: "dealer_profiles_instant_vin_guard", close: "\nEND $$;", added: [
      "RAISE WARNING 'instant_vin_settings_change_refused: settings.instant_vin of tenant % kept as it was', NEW.tenant_id",
      "USING DETAIL = 'change it through instant_vin_admin_set_rooftop, instant_vin_admin_set_store or as a platform admin';",
    ] },
    { file: "instant_vin_decode_claims.sql", name: "instant_vin_settle_claim", close: "\nEND $$;", added: [
      "BEGIN",
      "EXCEPTION WHEN unique_violation THEN",
      "-- An approval granted for this VIN while this ran is the newer one: it",
      "-- stands, this one stays spent, and the settlement is kept.",
      "NULL;",
      "END;",
    ] },
    { file: "20261223090200_instant_vin_settings_guard.sql", name: "merge_dealer_settings", close: "\n$function$;", added: [
      "-- The profile row before the audit rows: the order every other writer of",
      "-- dealer_profiles takes the two in (admin_doc_fee_change_apply, the settings",
      "-- guard, the Super Admin functions), so a save cannot deadlock with them.",
      profileLock,
      "",
    ] },
  ];

  it("runs under the migration tool: no transaction control, nothing that names its reserved role", () => {
    for (const sql of [up, down]) {
      expect(sql).not.toMatch(/^\s*(BEGIN|COMMIT|ROLLBACK|START\s+TRANSACTION)\s*;/im);
      expect(sql).not.toMatch(/sandbox_exec/i);
      expect(code(sql)).not.toMatch(/CREATE POLICY|DROP TABLE|DROP FUNCTION|TRUNCATE|ALTER TABLE|CREATE TRIGGER|DROP TRIGGER|provider_call_/);
    }
  });
  it("refuses to run before the three applied files, before it changes anything", () => {
    for (const file of ["instant_vin_decode_claims.sql", "20261223090100_instant_vin_admin_controls.sql", "20261223090200_instant_vin_settings_guard.sql"]) {
      expect(up).toContain(`RAISE EXCEPTION 'instant_vin_followup needs ${file} applied first'`);
    }
    const firstChange = Math.min(up.indexOf("CREATE OR REPLACE FUNCTION"), up.indexOf("\nREVOKE "));
    expect(up.lastIndexOf("RAISE EXCEPTION 'instant_vin_followup needs")).toBeLessThan(firstChange);
  });
  it("redefines three functions, each the applied definition plus the lines of its fix", () => {
    expect([...code(up).matchAll(/CREATE OR REPLACE FUNCTION public\.(\w+)/g)].map((m) => m[1]).sort()).toEqual(redefined.map((r) => r.name).sort());
    for (const { file, name, close, added } of redefined) {
      const applied = trimmed(definition(proposed(file), name, close));
      const now = trimmed(definition(up, name, close));
      const rest = [...now];
      let previous = -1;
      for (const line of added) {
        // The last match: the settlement's added block opens with its own BEGIN.
        // An added blank line is the one that followed the line removed before it.
        const at = line === "" ? previous : rest.lastIndexOf(line);
        expect(rest[at], `${name}: ${line}`).toBe(line);
        rest.splice(at, 1);
        previous = at;
      }
      expect(rest, name).toEqual(applied);
      expect(now.length, name).toBe(applied.length + added.length);
    }
  });
  it("leaves the Super Admin functions and the live gate as applied, and locks the profile row before the first audit row", () => {
    expect(code(up)).not.toMatch(/FUNCTION public\.(instant_vin_admin_\w+|instant_vin_claim_decode|instant_vin_authorize_pull)\s*\(\s*\w+ \w+/);
    const merge = definition(up, "merge_dealer_settings", "\n$function$;");
    expect(merge.indexOf(profileLock)).toBeGreaterThan(merge.indexOf("RAISE EXCEPTION 'not_authorized_for_settings_keys'"));
    expect(merge.indexOf(profileLock)).toBeLessThan(merge.indexOf("INSERT INTO public.audit_log"));
  });
  it("the rollback holds the three applied definitions byte for byte and puts nothing back that an earlier rollback removed", () => {
    for (const { file, name, close } of redefined) {
      expect(down, name).toContain(`THEN\n    EXECUTE $fn$\n${definition(proposed(file), name, close)}\n$fn$;`);
    }
    expect([...down.matchAll(/CREATE OR REPLACE FUNCTION/g)]).toHaveLength(3);
    expect([...down.matchAll(/IF to_regprocedure\('public\.\w+\([^']*\)'\) IS NOT NULL THEN\n\s+EXECUTE \$fn\$/g)]).toHaveLength(2);
    // merge_dealer_settings always exists: it is restored only while it is the follow-up's definition.
    expect(down).toContain(`AND position('${profileLock}' IN p.prosrc) > 0) THEN\n    EXECUTE $fn$\nCREATE OR REPLACE FUNCTION public.merge_dealer_settings(`);
  });
  it("closes the v1 fallback and the direct activation writes for the edge role, and the rollback opens them again", () => {
    const sql = code(up);
    expect(sql).toMatch(/REVOKE EXECUTE ON FUNCTION public\.instant_vin_authorize_pull\(uuid, text, text\) FROM service_role;/);
    expect(sql).toMatch(/REVOKE INSERT, UPDATE ON public\.instant_vin_tenant_authorization, public\.instant_vin_store_authorization FROM service_role;/);
    expect(sql).not.toMatch(/\bGRANT\b/);
    expect(code(down)).toMatch(/GRANT EXECUTE ON FUNCTION public\.instant_vin_authorize_pull\(uuid, text, text\) TO service_role;/);
    expect(code(down)).toMatch(/GRANT INSERT, UPDATE ON public\.instant_vin_tenant_authorization TO service_role;/);
    expect(code(down)).toMatch(/GRANT INSERT, UPDATE ON public\.instant_vin_store_authorization TO service_role;/);
    expect(code(down)).not.toMatch(/\bREVOKE\b/);
  });
  it("a v1 call the database refuses reads as the gate being unavailable, never as a yes", () => {
    expect(pullAuthorized({ data: null, error: { code: "42501", message: "permission denied for function instant_vin_authorize_pull" } }))
      .toEqual({ ok: false, reason: "pull_gate_unavailable" });
  });
});
