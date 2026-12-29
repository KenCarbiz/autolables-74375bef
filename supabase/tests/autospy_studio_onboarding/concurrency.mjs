// Real disposable PostgreSQL sessions. No RPC mocks, provider calls or packages.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";

const database = process.env.TEST_DB ?? process.env.PGDATABASE ?? "autospy_studio_onboarding_test";
if (database !== "autospy_studio_onboarding_test") throw new Error("Refusing a non-fixture database");
const sessions = [];
let sequence = 0;
let assertions = 0;
const quote = value => "'" + String(value).replaceAll("'", "''") + "'";
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const check = (value, label) => { assert.ok(value, label); assertions++; console.log("passed: " + label); };

class Session {
  constructor(name) {
    this.name = "studio_onboarding_" + process.pid + "_" + name;
    this.buffer = "";
    this.stderr = "";
    this.pending = null;
    this.exited = false;
    this.child = spawn("psql", ["-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-d", database], {
      env: { ...process.env, PGAPPNAME: this.name },
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.exitPromise = new Promise(resolve => { this.resolveExit = resolve; });
    this.child.stdout.setEncoding("utf8");
    this.child.stderr.setEncoding("utf8");
    this.child.stdout.on("data", text => {
      this.buffer += text;
      while (this.buffer.includes("\n")) {
        const end = this.buffer.indexOf("\n");
        const line = this.buffer.slice(0, end).replace(/\r$/, "");
        this.buffer = this.buffer.slice(end + 1);
        const pending = this.pending;
        if (!pending) continue;
        if (line === pending.marker) {
          this.pending = null;
          clearTimeout(pending.timer);
          pending.resolve(pending.lines.join("\n").trim());
        } else pending.lines.push(line);
      }
    });
    this.child.stderr.on("data", text => { this.stderr = (this.stderr + text).slice(-8000); });
    this.child.stdin.on("error", error => this.fail(error));
    this.child.on("error", error => {
      this.exited = true;
      this.fail(error);
      this.resolveExit();
    });
    this.child.on("exit", (code, signal) => {
      this.exited = true;
      if (this.pending) this.fail(new Error("psql session stopped (" + code + "/" + signal + "): " + this.stderr));
      this.resolveExit();
    });
    sessions.push(this);
  }
  fail(error) {
    const pending = this.pending;
    this.pending = null;
    if (pending) { clearTimeout(pending.timer); pending.reject(error); }
  }
  run(sql) {
    if (this.exited || this.pending) throw new Error("Unavailable or busy psql session: " + this.name);
    const marker = "__studio_onboarding_marker_" + (++sequence) + "__";
    const promise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.fail(new Error("Timed out waiting for psql session " + this.name + ": " + this.stderr));
        this.child.kill("SIGTERM");
      }, 15_000);
      this.pending = { marker, resolve, reject, timer, lines: [] };
      this.child.stdin.write(sql + "\nSELECT " + quote(marker) + ";\n");
    });
    // A deliberately blocked request is awaited after lock inspection.
    promise.catch(() => {});
    return promise;
  }
  async close() {
    if (this.exited) return;
    this.child.kill("SIGTERM");
    const timer = setTimeout(() => this.child.kill("SIGKILL"), 1500);
    timer.unref();
    await this.exitPromise;
    clearTimeout(timer);
  }
}

const scenarios = ["same", "revoke", "expire", "quota"];
const hashes = Object.fromEntries(scenarios.map(name => [name,
  createHash("sha256").update("studio-onboarding-concurrency-" + name).digest("hex")]));
const command = n => "a9100000-0000-4000-8000-" + String(n).padStart(12, "0");
function requestSQL(scenario, id) {
  return "SELECT coalesce(public.autospy_studio_onboarding_request_candidate(" +
    quote(hashes[scenario]) + "," + quote(id) +
    ",'Concurrent Dealer','concurrency@example.com','Manager',true),'null'::jsonb)::text;";
}
const parse = value => JSON.parse(value);
async function waitUntil(observer, sql, label, timeout = 6000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if ((await observer.run(sql)).trim() === "t") return;
    await pause(25);
  }
  throw new Error("Timed out: " + label);
}
const waitForLock = (observer, target, label) => waitUntil(observer,
  "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name=" + quote(target.name) +
  " AND state='active' AND wait_event_type='Lock');", label);

try {
  const owner = new Session("owner");
  const first = new Session("first");
  const second = new Session("second");
  const observer = new Session("observer");
  await owner.run("DO $guard$ BEGIN IF current_database()<>'autospy_studio_onboarding_test' OR current_user<>'postgres' " +
    "THEN RAISE EXCEPTION 'Disposable fixture database and postgres owner required'; END IF; END $guard$;");
  await Promise.all([first.run("SET ROLE service_role; SELECT current_user;"), second.run("SET ROLE service_role; SELECT current_user;")])
    .then(values => check(values.every(value => value === "service_role"), "both concurrent callers use the actual service role"));
  await observer.run("SELECT current_database();");
  await owner.run("INSERT INTO public.autospy_studio_snapshots(id,fingerprint,body) VALUES(" +
    "'concurrency-snapshot','synthetic-concurrency'," +
    quote(JSON.stringify({ schema: "autospy-studio/1", id: "concurrency-snapshot", sample: true,
      dealer: { id: "concurrency-chevrolet", name: "Concurrency Chevrolet", oem: "CHEVROLET" },
      competitors: [{ id: "concurrency-rival" }] })) + "::jsonb);\n" +
    scenarios.map(scenario => "INSERT INTO public.autospy_studio_links(snapshot_id,demo_id,token_hash,created_at,expires_at)" +
      " VALUES('concurrency-snapshot'," + quote("concurrency-" + scenario) + "," + quote(hashes[scenario]) +
      ",clock_timestamp(),clock_timestamp()+interval '1 day');").join("\n"));

  // The first caller holds the command lock while waiting on a real link lock.
  await owner.run("BEGIN; SELECT id FROM public.autospy_studio_links WHERE token_hash=" + quote(hashes.same) + " FOR UPDATE;");
  const sameFirst = first.run(requestSQL("same", command(1)));
  await waitForLock(observer, first, "first same-command request blocks on link row");
  const sameSecond = second.run(requestSQL("same", command(1)));
  await waitForLock(observer, second, "second same-command request blocks on command lock");
  check((await observer.run("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name=" +
    quote(second.name) + " AND wait_event_type='Lock' AND wait_event='advisory');")) === "t",
    "competing identical command waits on the transaction advisory lock");
  await owner.run("COMMIT;");
  const [one, replay] = (await Promise.all([sameFirst, sameSecond])).map(parse);
  check(one.state === "verification_pending" && one.replayed === false && replay.replayed === true &&
    one.requestId === replay.requestId, "two concurrent identical commands create one receipt and one exact replay");
  check((await owner.run("SELECT count(*) FROM public.autospy_studio_onboarding_requests_candidate WHERE command_id=" +
    quote(command(1)) + ";")) === "1", "same-command race persists exactly one request");

  // Commit a revocation while a real service-role request waits for the row.
  await owner.run("BEGIN; UPDATE public.autospy_studio_links SET revoked_at=clock_timestamp() WHERE token_hash=" +
    quote(hashes.revoke) + ";");
  const revokedRequest = first.run(requestSQL("revoke", command(2)));
  await waitForLock(observer, first, "request waits for the revoking transaction");
  check(true, "revocation race exercised a real blocked request");
  await owner.run("COMMIT;");
  check(parse(await revokedRequest) === null, "revocation committed during lock wait denies the request");
  check((await owner.run("SELECT count(*) FROM public.autospy_studio_onboarding_requests_candidate WHERE command_id=" +
    quote(command(2)) + ";")) === "0", "revocation race leaves no contact row");

  // Expiry is observed from the database clock after waiting, not statement start.
  await owner.run("UPDATE public.autospy_studio_links SET expires_at=clock_timestamp()+interval '2 seconds' " +
    "WHERE token_hash=" + quote(hashes.expire) + ";\nBEGIN; SELECT id FROM public.autospy_studio_links " +
    "WHERE token_hash=" + quote(hashes.expire) + " FOR UPDATE;");
  const expiringRequest = first.run(requestSQL("expire", command(3)));
  await waitForLock(observer, first, "request waits across the real expiry");
  check(true, "expiry race exercised a real blocked request");
  await waitUntil(observer, "SELECT expires_at<=clock_timestamp() FROM public.autospy_studio_links WHERE token_hash=" +
    quote(hashes.expire) + ";", "real database expiry passes while the request is blocked");
  await owner.run("COMMIT;");
  check(parse(await expiringRequest) === null, "expiry passing during lock wait denies the request");
  check((await owner.run("SELECT count(*) FROM public.autospy_studio_onboarding_requests_candidate WHERE command_id=" +
    quote(command(3)) + ";")) === "0", "expiry race leaves no contact row");

  // Seed nineteen through the actual admitted RPC, then race the twentieth slot.
  await first.run("DO $seed$ DECLARE n integer; r jsonb; BEGIN FOR n IN 101..119 LOOP " +
    "r:=public.autospy_studio_onboarding_request_candidate(" + quote(hashes.quota) + "," +
    "('a9100000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid," +
    "'Concurrent Dealer','concurrency@example.com','Manager',true);" +
    "IF r->>'replayed' IS DISTINCT FROM 'false' THEN RAISE EXCEPTION 'Quota fixture intake failed'; END IF;" +
    "END LOOP; END $seed$;");
  check((await owner.run("SELECT count(*) FROM public.autospy_studio_onboarding_requests_candidate WHERE demo_id='concurrency-quota';")) === "19",
    "quota race begins with nineteen actual service-role submissions");
  await owner.run("BEGIN; SELECT id FROM public.autospy_studio_links WHERE token_hash=" + quote(hashes.quota) + " FOR UPDATE;");
  const quotaFirst = first.run(requestSQL("quota", command(120)));
  const quotaSecond = second.run(requestSQL("quota", command(121)));
  await waitForLock(observer, first, "first quota contender waits");
  await waitForLock(observer, second, "second quota contender waits");
  check(true, "both distinct commands contend for the same real link lock");
  await owner.run("COMMIT;");
  const quotaResults = (await Promise.all([quotaFirst, quotaSecond])).map(parse);
  check(quotaResults.filter(r => r?.state === "verification_pending" && r.replayed === false).length === 1 &&
    quotaResults.filter(r => r?.error === "request_limit").length === 1,
    "only one concurrent request receives the final quota slot");
  check((await owner.run("SELECT count(*) FROM public.autospy_studio_onboarding_requests_candidate WHERE demo_id='concurrency-quota';")) === "20",
    "per-link quota remains twenty after concurrent submissions");

  await owner.run("DELETE FROM public.autospy_studio_onboarding_requests_candidate WHERE snapshot_id='concurrency-snapshot';" +
    "DELETE FROM public.autospy_studio_links WHERE snapshot_id='concurrency-snapshot';" +
    "DELETE FROM public.autospy_studio_snapshots WHERE id='concurrency-snapshot';");
  console.log("Studio onboarding concurrency: " + assertions + " assertions passed.");
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await Promise.all(sessions.map(session => session.close()));
}
