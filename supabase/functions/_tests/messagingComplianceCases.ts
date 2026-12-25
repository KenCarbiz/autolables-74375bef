// Test cases shared by the vitest suite (messagingCompliance.test.ts) and the
// Deno runner (messagingCompliance_test.ts). Only local imports, so Deno needs
// no network and no remote assert library.

import { classifyInboundSms, toE164 } from "../_shared/smsKeywords.ts";
import { checkSuppression, type GateDb } from "../_shared/messaging_gate.ts";
import { recordInboundOptOut } from "../_shared/smsOptOut.ts";
import {
  prepareCommercialEmail,
  signUnsubscribeToken,
  verifyUnsubscribeToken,
} from "../_shared/commercialEmail.ts";
import { handleUnsubscribe } from "../_shared/unsubscribePage.ts";
import {
  decideFromEvents,
  decideGrant,
  lastForwardedHop,
  matchSmsDisclosure,
  planGrant,
  SMS_PROGRAM_NAME,
  type ConsentEventRow,
} from "../_shared/consentGrant.ts";

export interface Asserts {
  equal: (actual: unknown, expected: unknown, msg?: string) => void;
  ok: (value: unknown, msg?: string) => void;
}
export type RegisterTest = (name: string, fn: () => void | Promise<void>) => void;

type Row = Record<string, unknown>;

// Minimal in-memory stand-in for the supabase-js builder used by the gate.
const fakeDb = (tables: Record<string, Row[]>, opts: { error?: boolean; throws?: boolean; nonArray?: boolean } = {}) => {
  const inserted: Array<{ table: string; row: Row }> = [];
  const db = {
    from(table: string) {
      const filters: Array<(r: Row) => boolean> = [];
      let orderKeys: Array<{ col: string; asc: boolean }> = [];
      let max = Infinity;
      const run = () => {
        if (opts.throws) throw new Error("boom");
        if (opts.error) return { data: null, error: { message: "relation does not exist" } };
        if (opts.nonArray) return { data: null, error: null };
        let rows = (tables[table] ?? []).filter((r) => filters.every((f) => f(r)));
        for (const k of [...orderKeys].reverse()) {
          rows = [...rows].sort((a, b) => {
            const av = a[k.col] as number | string, bv = b[k.col] as number | string;
            return (av < bv ? -1 : av > bv ? 1 : 0) * (k.asc ? 1 : -1);
          });
        }
        return { data: rows.slice(0, max), error: null };
      };
      const q = {
        select: () => q,
        eq: (col: string, v: unknown) => { filters.push((r) => r[col] === v); return q; },
        in: (col: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[col])); return q; },
        order: (col: string, o?: { ascending?: boolean }) => { orderKeys.push({ col, asc: o?.ascending !== false }); return q; },
        limit: (n: number) => { max = n; return q; },
        insert: (row: Row) => {
          inserted.push({ table, row });
          const dup = table === "sms_opt_out_events" && row.message_id &&
            (tables[table] ?? []).some((r) => r.message_id === row.message_id && r.phone === row.phone && r.event === row.event);
          return Promise.resolve({ error: dup ? { code: "23505" } : null });
        },
        then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => {
          try { return Promise.resolve(run()).then(res, rej); } catch (e) { return Promise.reject(e).then(res, rej); }
        },
      };
      return q;
    },
  };
  return { db: db as unknown as GateDb, inserted };
};

const SECRET = "test-unsubscribe-secret";
const PHONE = "+12035550100";

export const registerMessagingComplianceCases = (test: RegisterTest, a: Asserts) => {
  const kind = (s: string | null) => classifyInboundSms(s).kind;
  const event = (s: string) => classifyInboundSms(s).event;

  test("STOP-class keywords match the whole message, case and punctuation insensitive", () => {
    for (const s of ["STOP", "stop", " Stop. ", "STOPALL", "STOP ALL", "stop  all!", "UNSUBSCRIBE", "Cancel", "END", "quit", "REVOKE", "OPT OUT", "opt-out"]) {
      a.equal(event(s), "stop", `expected stop for "${s}"`);
    }
  });

  test("STOP keywords inside a longer sentence do not opt out", () => {
    for (const s of ["please don't stop the sale", "when does the sale end", "I want to cancel my appointment tomorrow", "quit playing"]) {
      a.equal(kind(s), "none", `expected none for "${s}"`);
    }
  });

  test("natural-language withdrawals are stop events; wrong number is its own event", () => {
    for (const s of ["Stop texting me", "please do not text me again", "Don't text this number", "remove me from your list", "Unsubscribe me", "dont message me"]) {
      a.equal(event(s), "stop", `expected stop for "${s}"`);
    }
    a.equal(event("wrong number"), "wrong_number");
    a.equal(event("Sorry, you have the wrong number."), "wrong_number");
  });

  test("HELP never suppresses; START and UNSTOP only produce a start event", () => {
    a.equal(kind("HELP"), "help");
    a.equal(event("help"), null);
    a.equal(event("START"), "start");
    a.equal(event("unstop"), "start");
    a.equal(kind("I want to start the paperwork"), "none");
    a.equal(kind(""), "none");
    a.equal(kind(null), "none");
  });

  test("toE164 normalises and rejects short numbers", () => {
    a.equal(toE164("(203) 555-0100"), PHONE);
    a.equal(toE164("12035550100"), PHONE);
    a.equal(toE164("+12035550100"), PHONE);
    a.equal(toE164("5550100"), null);
    a.equal(toE164(null), null);
  });

  test("gate blocks a phone whose newest event is a stop", async () => {
    const { db } = fakeDb({ sms_opt_out_events: [{ id: 1, phone: PHONE, event: "stop", recorded_at: "2026-01-01" }] });
    const d = await checkSuppression(db, { phone: "2035550100" });
    a.equal(d.allow, false);
    a.equal(d.reason, "opted_out");
  });

  test("a start only clears a stop when it is newer", async () => {
    const stopThenStart = fakeDb({ sms_opt_out_events: [
      { id: 1, phone: PHONE, event: "stop", recorded_at: "2026-01-01" },
      { id: 2, phone: PHONE, event: "start", recorded_at: "2026-02-01" },
    ] });
    a.equal((await checkSuppression(stopThenStart.db, { phone: PHONE })).allow, true);
    const startThenStop = fakeDb({ sms_opt_out_events: [
      { id: 1, phone: PHONE, event: "start", recorded_at: "2026-01-01" },
      { id: 2, phone: PHONE, event: "stop", recorded_at: "2026-02-01" },
    ] });
    const d = await checkSuppression(startThenStop.db, { phone: PHONE });
    a.equal(d.allow, false);
    a.equal(d.reason, "opted_out");
  });

  test("a start older by the provider's own time cannot beat a newer stop, however late it arrives", async () => {
    const { db } = fakeDb({ sms_opt_out_events: [
      { id: 1, phone: PHONE, event: "stop", provider_received_at: "2026-01-02T10:00:00Z", recorded_at: "2026-01-02T10:00:01Z" },
      { id: 2, phone: PHONE, event: "start", provider_received_at: "2026-01-01T10:00:00Z", recorded_at: "2026-01-05T10:00:00Z" },
    ] });
    a.equal((await checkSuppression(db, { phone: PHONE })).allow, false);
    const newer = fakeDb({ sms_opt_out_events: [
      { id: 1, phone: PHONE, event: "stop", provider_received_at: "2026-01-02T10:00:00Z", recorded_at: "2026-01-05T10:00:00Z" },
      { id: 2, phone: PHONE, event: "start", provider_received_at: "2026-01-03T10:00:00Z", recorded_at: "2026-01-03T10:00:01Z" },
    ] });
    a.equal((await checkSuppression(newer.db, { phone: PHONE })).allow, true);
  });

  test("a start at the same instant as a stop does not reopen the number", async () => {
    const { db } = fakeDb({ sms_opt_out_events: [
      { id: 1, phone: PHONE, event: "stop", recorded_at: "2026-01-01T10:00:00Z" },
      { id: 2, phone: PHONE, event: "start", recorded_at: "2026-01-01T10:00:00Z" },
    ] });
    a.equal((await checkSuppression(db, { phone: PHONE })).allow, false);
  });

  test("a later start never clears wrong_number, rep_reported or carrier_refused", async () => {
    for (const ev of ["wrong_number", "rep_reported", "carrier_refused"]) {
      const { db } = fakeDb({ sms_opt_out_events: [
        { id: 1, phone: PHONE, event: ev, recorded_at: "2026-01-01T10:00:00Z" },
        { id: 2, phone: PHONE, event: "start", recorded_at: "2026-02-01T10:00:00Z" },
      ] });
      a.equal((await checkSuppression(db, { phone: PHONE })).allow, false, ev);
    }
  });

  test("wrong_number, carrier_refused and rep_reported all block", async () => {
    for (const [ev, reason] of [["wrong_number", "wrong_number"], ["carrier_refused", "opted_out"], ["rep_reported", "opted_out"]]) {
      const { db } = fakeDb({ sms_opt_out_events: [{ id: 1, phone: PHONE, event: ev, recorded_at: "2026-01-01" }] });
      const d = await checkSuppression(db, { phone: PHONE });
      a.equal(d.allow, false, ev);
      a.equal(d.reason, reason, ev);
    }
  });

  test("a clean phone and a clean email are allowed", async () => {
    const { db } = fakeDb({ sms_opt_out_events: [], email_suppressions: [] });
    a.equal((await checkSuppression(db, { phone: PHONE, email: "a@b.com" })).allow, true);
  });

  test("a suppressed email is blocked regardless of case", async () => {
    const { db } = fakeDb({ email_suppressions: [{ id: 1, email: "shopper@example.com" }] });
    const d = await checkSuppression(db, { email: " Shopper@Example.com " });
    a.equal(d.allow, false);
    a.equal(d.reason, "opted_out");
  });

  test("gate fails closed on query error, thrown error, malformed result and empty target", async () => {
    for (const opts of [{ error: true }, { throws: true }, { nonArray: true }]) {
      const { db } = fakeDb({}, opts);
      const d = await checkSuppression(db, { phone: PHONE });
      a.equal(d.allow, false, JSON.stringify(opts));
      a.equal(d.reason, "lookup_unavailable", JSON.stringify(opts));
      const e = await checkSuppression(db, { email: "a@b.com" });
      a.equal(e.allow, false, JSON.stringify(opts));
    }
    const { db } = fakeDb({});
    a.equal((await checkSuppression(db, {})).allow, false);
    a.equal((await checkSuppression(db, { phone: "123" })).allow, false);
  });

  test("inbound STOP records a stop event attributed to the single matching tenant", async () => {
    const { db, inserted } = fakeDb({ leads: [{ phone: "(203) 555-0100", tenant_id: "t1" }] });
    const out = await recordInboundOptOut(db, { fromNumber: "12035550100", body: "STOP", messageId: "m1", receivedAt: "2026-12-01T10:00:00Z" });
    a.equal(out.recorded, true);
    const row = inserted.find((i) => i.table === "sms_opt_out_events")?.row;
    a.ok(row, "event inserted");
    a.equal(row?.phone, PHONE);
    a.equal(row?.event, "stop");
    a.equal(row?.keyword, "STOP");
    a.equal(row?.tenant_id, "t1");
    a.equal(row?.message_id, "m1");
    a.equal(row?.source_product, "autolabels");
  });

  test("a number matching leads in two tenants is recorded tenant-null", async () => {
    const { db, inserted } = fakeDb({ leads: [{ phone: "2035550100", tenant_id: "t1" }, { phone: "2035550100", tenant_id: "t2" }] });
    await recordInboundOptOut(db, { fromNumber: PHONE, body: "stop", messageId: "m2", receivedAt: null });
    a.equal(inserted[0].row.tenant_id, null);
  });

  test("inbound HELP and ordinary replies record nothing; START records a start", async () => {
    const help = fakeDb({});
    const h = await recordInboundOptOut(help.db, { fromNumber: PHONE, body: "HELP", messageId: "m3", receivedAt: null });
    a.equal(h.recorded, false);
    a.equal(help.inserted.length, 0);
    const chat = fakeDb({});
    await recordInboundOptOut(chat.db, { fromNumber: PHONE, body: "What time do you close?", messageId: "m4", receivedAt: null });
    a.equal(chat.inserted.length, 0);
    const start = fakeDb({});
    const s = await recordInboundOptOut(start.db, { fromNumber: PHONE, body: "START", messageId: "m5", receivedAt: null });
    a.equal(s.recorded, true);
    a.equal(start.inserted[0].row.event, "start");
  });

  test("a redelivered message id is a duplicate, not a second event", async () => {
    const { db } = fakeDb({ sms_opt_out_events: [{ id: 1, phone: PHONE, event: "stop", message_id: "m1" }] });
    const out = await recordInboundOptOut(db, { fromNumber: PHONE, body: "STOP", messageId: "m1", receivedAt: null });
    a.equal(out.recorded, false);
    a.equal((out as { reason?: string }).reason, "duplicate");
  });

  test("the same message id from a different phone is not a duplicate", async () => {
    const { db } = fakeDb({ sms_opt_out_events: [{ id: 1, phone: PHONE, event: "stop", message_id: "m1" }] });
    const out = await recordInboundOptOut(db, { fromNumber: "+12035550199", body: "STOP", messageId: "m1", receivedAt: null });
    a.equal(out.recorded, true);
  });

  test("a failed ledger write throws so the webhook can refuse the delivery", async () => {
    const { db } = fakeDb({});
    // deno-lint-ignore no-explicit-any
    (db as any).from = () => ({ select: () => ({ in: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }), insert: () => Promise.resolve({ error: { code: "XX000" } }) });
    let threw = false;
    try { await recordInboundOptOut(db, { fromNumber: PHONE, body: "STOP", messageId: "m7", receivedAt: null }); } catch { threw = true; }
    a.ok(threw, "write error propagates");
  });

  test("unsubscribe token round-trips and lowercases the address", async () => {
    const t = await signUnsubscribeToken({ email: "Shopper@Example.com", tenantId: "t1" }, SECRET);
    const claims = await verifyUnsubscribeToken(t, SECRET);
    a.equal(claims?.email, "shopper@example.com");
    a.equal(claims?.tenantId, "t1");
  });

  test("tampered, forged or unkeyed unsubscribe tokens are rejected", async () => {
    const t = await signUnsubscribeToken({ email: "a@b.com", tenantId: null }, SECRET);
    const [payload, sig] = t.split(".");
    const forgedPayload = btoa(JSON.stringify({ v: 1, e: "victim@b.com", t: null })).replace(/=+$/, "");
    a.equal(await verifyUnsubscribeToken(`${forgedPayload}.${sig}`, SECRET), null, "payload swap");
    a.equal(await verifyUnsubscribeToken(`${payload}.${sig.slice(0, -2)}AA`, SECRET), null, "signature edit");
    a.equal(await verifyUnsubscribeToken(t, "other-secret"), null, "wrong secret");
    a.equal(await verifyUnsubscribeToken(t, ""), null, "no secret");
    a.equal(await verifyUnsubscribeToken("garbage", SECRET), null, "garbage");
    a.equal(await verifyUnsubscribeToken(null, SECRET), null, "null");
  });

  const settings = { dealer_name: "Harte Infiniti", dealer_address: "1 Main St, Hartford, CT 06103" };
  const base = { html: "<p>Hello</p>", recipient: "a@b.com", tenantId: "t1", functionsBaseUrl: "https://x.supabase.co/functions/v1", secret: SECRET };

  test("commercial email carries footer, postal address, unsubscribe link and one-click headers", async () => {
    const r = await prepareCommercialEmail({ ...base, settings });
    a.ok(r.ok, "prepared");
    if (!r.ok) return;
    a.ok(r.html.includes("Harte Infiniti"), "dealer name");
    a.ok(r.html.includes("1 Main St, Hartford, CT 06103"), "postal address");
    a.ok(r.html.includes("Unsubscribe"), "unsubscribe text");
    a.ok(r.html.includes(r.unsubscribeUrl.replace(/&/g, "&amp;")), "unsubscribe url in body");
    a.equal(r.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
    a.ok(r.headers["List-Unsubscribe"].startsWith("<https://x.supabase.co/functions/v1/email-unsubscribe?t="), "List-Unsubscribe");
    const token = new URL(r.unsubscribeUrl).searchParams.get("t");
    a.equal((await verifyUnsubscribeToken(token, SECRET))?.email, "a@b.com");
  });

  test("commercial email is held without a mapped sender or without a working unsubscribe secret", async () => {
    const noAddr = await prepareCommercialEmail({ ...base, settings: { dealer_name: "Harte Infiniti", dealer_address: "" } });
    a.equal(noAddr.ok, false);
    a.equal(noAddr.ok ? "" : noAddr.hold, "sender_unmapped");
    const placeholder = await prepareCommercialEmail({ ...base, settings: { dealer_name: "Your Dealership", dealer_address: "1 Main St" } });
    a.equal(placeholder.ok ? "" : placeholder.hold, "sender_unmapped");
    for (const [name, address] of [["Dealership", "1 Main St, Hartford, CT"], ["dealership", "1 Main St, Hartford, CT"], ["Harte Infiniti", "x"], ["Harte Infiniti", "."], ["Harte Infiniti", "N/A"], ["Harte Infiniti", "TBD"]]) {
      const r = await prepareCommercialEmail({ ...base, settings: { dealer_name: name, dealer_address: address } });
      a.equal(r.ok ? "" : r.hold, "sender_unmapped", `${name} / ${address}`);
    }
    const noProfile = await prepareCommercialEmail({ ...base, settings: null });
    a.equal(noProfile.ok ? "" : noProfile.hold, "sender_unmapped");
    const noSecret = await prepareCommercialEmail({ ...base, settings, secret: undefined });
    a.equal(noSecret.ok ? "" : noSecret.hold, "unsubscribe_unconfigured");
  });
  test("opening an unsubscribe link (GET, as a link scanner does) records nothing", async () => {
    const token = await signUnsubscribeToken({ email: "a@b.com", tenantId: "t1" }, SECRET);
    const calls: Array<string | null> = [];
    const record = async (t: string | null) => { calls.push(t); return { ok: true, status: 200 }; };
    const url = `https://x.supabase.co/functions/v1/email-unsubscribe?t=${encodeURIComponent(token)}`;
    const get = await handleUnsubscribe(new Request(url), { secret: SECRET, record });
    a.equal(get.status, 200);
    a.equal(calls.length, 0, "GET must not record");
    const html = await get.text();
    a.ok(html.includes('<form method="post"'), "GET page posts to unsubscribe");
    const bad = await handleUnsubscribe(new Request(url.replace("?t=", "?t=x")), { secret: SECRET, record });
    a.equal(bad.status, 400);
    const unset = await handleUnsubscribe(new Request(url), { secret: undefined, record });
    a.equal(unset.status, 503);
    a.equal(calls.length, 0, "no GET ever records");
  });

  test("POST records: one-click from the mailbox provider gets JSON, the page button gets HTML", async () => {
    const token = await signUnsubscribeToken({ email: "a@b.com", tenantId: "t1" }, SECRET);
    const calls: Array<string | null> = [];
    const record = async (t: string | null) => { calls.push(t); return { ok: true, status: 200 }; };
    const url = `https://x.supabase.co/functions/v1/email-unsubscribe?t=${encodeURIComponent(token)}`;
    const oneClick = await handleUnsubscribe(new Request(url, { method: "POST", body: "List-Unsubscribe=One-Click", headers: { "content-type": "application/x-www-form-urlencoded" } }), { secret: SECRET, record });
    a.equal(oneClick.status, 200);
    a.equal(oneClick.headers.get("content-type"), "application/json");
    const button = await handleUnsubscribe(new Request(url, { method: "POST", headers: { accept: "text/html" } }), { secret: SECRET, record });
    a.ok((await button.text()).includes("You are unsubscribed"));
    a.equal(calls.length, 2);
    a.equal(calls[0], token);
  });
  const sms = (name: string) =>
    `By selecting Text and submitting, you agree to receive text messages from ${name} about this vehicle at the number provided, sent through the ${SMS_PROGRAM_NAME} program. Message frequency varies. Message and data rates may apply. Reply STOP to opt out, HELP for help. Consent is not a condition of purchase. The SMS Terms and Privacy Policy are linked below.`;
  const ev = (o: Partial<ConsentEventRow>): ConsentEventRow => ({
    event_id: "e", event_type: "grant", channel: "sms", purpose: "inquiry",
    disclosure_verified: true, created_at: "2026-12-01T00:00:00Z", ...o,
  });

  test("consent template matches for any dealer name and captures it", () => {
    a.equal(matchSmsDisclosure(sms("Harte Infiniti"))?.dealerName, "Harte Infiniti");
    a.equal(matchSmsDisclosure(sms("the dealership"))?.dealerName, "the dealership");
  });

  test("a tampered consent text is not verified and grants nothing", () => {
    a.equal(matchSmsDisclosure(sms("Harte Infiniti").replace("Consent is not a condition", "Consent is a condition")), null);
    a.equal(matchSmsDisclosure(sms("Harte Infiniti") + " Also marketing."), null);
    a.equal(matchSmsDisclosure(sms("Harte Infiniti").replace("Reply STOP to opt out, ", "")), null);
    const plan = planGrant("passport_test_drive", sms("A").replace("Message frequency varies. ", ""), true);
    a.equal(plan.verified, false);
    a.equal(plan.grants.length, 0);
  });

  test("an unchecked or declined box records the selection and grants nothing", () => {
    const plan = planGrant("passport_test_drive", sms("Harte Infiniti"), false);
    a.equal(plan.verified, true);
    a.equal(plan.grants.length, 0);
    a.equal(plan.selection, [{ part: "sms", selected: false }]);
  });

  test("a selected box grants sms for the surface purposes only, never marketing or voice_ai", () => {
    const td = planGrant("passport_test_drive", sms("Harte Infiniti"), true);
    a.equal(td.grants, [{ channel: "sms", purpose: "inquiry" }, { channel: "sms", purpose: "appointment" }]);
    const tp = planGrant("passport_todays_price", sms("Harte Infiniti"), true);
    a.equal(tp.grants, [{ channel: "sms", purpose: "inquiry" }]);
  });

  test("newest event wins: a later withdrawal blocks, a later grant restores", () => {
    const grant = ev({ event_id: "g1", created_at: "2026-12-01T00:00:00Z" });
    const out = ev({ event_id: "w1", event_type: "withdrawal", purpose: null, created_at: "2026-12-02T00:00:00Z" });
    const again = ev({ event_id: "g2", created_at: "2026-12-03T00:00:00Z" });
    a.equal(decideFromEvents([grant], "sms", "inquiry"), { ok: true, reason: "authorized_grant", eventId: "g1" });
    a.equal(decideFromEvents([grant, out], "sms", "inquiry"), { ok: false, reason: "opted_out" });
    a.equal(decideFromEvents([out, grant, again], "sms", "inquiry"), { ok: true, reason: "authorized_grant", eventId: "g2" });
  });

  test("an unverified grant, another purpose or another channel does not authorize", () => {
    a.equal(decideFromEvents([], "sms", "inquiry"), { ok: false, reason: "consent_missing" });
    a.equal(decideFromEvents([ev({ disclosure_verified: false })], "sms", "inquiry").ok, false);
    a.equal(decideFromEvents([ev({ purpose: "appointment" })], "sms", "inquiry"), { ok: false, reason: "consent_scope_mismatch" });
    a.equal(decideFromEvents([ev({ channel: "email" })], "sms", "inquiry").ok, false);
  });

  test("grant lookup is scoped to the tenant and fails closed on a read error", async () => {
    const rows = [{ event_id: "g1", event_type: "grant", channel: "sms", purpose: "inquiry", disclosure_verified: true, created_at: "2026-12-01T00:00:00Z", phone: PHONE, legal_sender_id: "t1" }];
    const ok = await decideGrant(fakeDb({ consent_events: rows }).db, { phone: PHONE, tenantId: "t1", channel: "sms", purpose: "inquiry" });
    a.equal(ok.ok, true);
    const other = await decideGrant(fakeDb({ consent_events: rows }).db, { phone: PHONE, tenantId: "t2", channel: "sms", purpose: "inquiry" });
    a.equal(other, { ok: false, reason: "consent_missing" });
    const unmapped = await decideGrant(fakeDb({ consent_events: rows }).db, { phone: PHONE, tenantId: null, channel: "sms", purpose: "inquiry" });
    a.equal(unmapped, { ok: false, reason: "sender_unmapped" });
    const broken = await decideGrant(fakeDb({}, { error: true }).db, { phone: PHONE, tenantId: "t1", channel: "sms", purpose: "inquiry" });
    a.equal(broken, { ok: false, reason: "lookup_unavailable" });
  });

  test("the recorded IP is the proxy-appended last hop, not a client-supplied first hop", () => {
    const h = (v: string | null) => ({ get: () => v });
    a.equal(lastForwardedHop(h("6.6.6.6, 203.0.113.9")), "203.0.113.9");
    a.equal(lastForwardedHop(h("203.0.113.9")), "203.0.113.9");
    a.equal(lastForwardedHop(h(null)), "");
  });
};
