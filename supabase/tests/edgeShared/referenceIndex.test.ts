// @vitest-environment node
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import {
  bundledSource, configureReference, epaUrlFromEnv, referenceDiagnostics, referenceEpa, referenceHealth, referenceNhtsa, referenceRevision, urlSource,
  type ReferenceEpaRecord, type ReferenceNhtsaRecord, type ShardSource,
} from "../../functions/instant-vin/reference/index.ts";
import { API_DATASET, FLAT_FILE_DATASET, matchNhtsa, type NhtsaShard } from "../../functions/instant-vin/reference/nhtsa.ts";
import { BUNDLED_PACK } from "../../functions/instant-vin/reference/bundled.ts";
import { loadShard } from "../../functions/instant-vin/reference/store.ts";
import { epaDrive, epaFromShard, localEpaClient, optionText, type EpaShard } from "../../functions/instant-vin/reference/epa.ts";
import type { ActiveReferenceDataset } from "../../functions/instant-vin/reference/store.ts";
import { ACTIVE_REFERENCE } from "../../functions/instant-vin/reference/active.ts";
import { lookupNhtsaSafety, stickerSafety, NHTSA_SAFETY_VERSION, type NhtsaClient } from "../../functions/_shared/nhtsaSafety.ts";
import { lookupEpa } from "../../functions/_shared/epaLookup.ts";
import type { EpaClient } from "../../functions/_shared/epaMatch.ts";
import { decodedFactsFrom } from "../../functions/_shared/neovinRecovery.ts";
import { buildEpaRevision } from "../../../scripts/reference/build.mjs";
import { activeEntry, loadManifest } from "../../../scripts/reference/lib/manifest.mjs";

const REPO = resolve(__dirname, "../../..");
const NHTSA_PINNED = ACTIVE_REFERENCE.nhtsa_ncap as ActiveReferenceDataset;
const REV = NHTSA_PINNED.revision;
const EPA_REV = "epa-20261223-5aedc6ba";
const NHTSA_DIR = join(REPO, "data/reference/nhtsa_ncap", REV);
const shardOf = (make: string) => JSON.parse(gunzipSync(readFileSync(join(NHTSA_DIR, `${make.replace(/[^A-Za-z0-9-]/g, "_")}.json.gz`))).toString("utf8")) as NhtsaShard;
const CAPTURE_FILE = join(REPO, "data/reference/nhtsa_api/api-2027-20261223-348e1259.json.gz");
const CAPTURE = JSON.parse(gunzipSync(readFileSync(CAPTURE_FILE)).toString("utf8")) as { responses: Record<string, { Results?: Record<string, unknown>[] }>; finished_at: string; content_sha256: string };

afterEach(() => configureReference());

describe("NHTSA from the committed 5-Star index", () => {
  it("pins the flat file plus the 2027 capture, with the flat-file-only revision kept for rollback", () => {
    const m = loadManifest(join(REPO, "data/reference"));
    expect(m.datasets.nhtsa_ncap).toMatchObject({ active: REV, previous: "ncap-20261222-db62cffd" });
    expect(NHTSA_PINNED).toMatchObject({ schema: 2, shardKey: "make", modelYears: [2011, 2027], sourceSha256: "db62cffdad8cf8007c51448700802132ec4ecab7724f6f16e0bc54cf8238a89d" });
    expect(NHTSA_PINNED.supplements).toEqual([{ sourceUrl: "https://api.nhtsa.gov/SafetyRatings", sourceSha256: CAPTURE.content_sha256, retrievedAt: CAPTURE.finished_at, modelYears: [2027], variants: 386 }]);
  });

  it("rates a tested configuration exactly as published, as a record the sticker prints", async () => {
    const r = await referenceNhtsa({ year: "2024", make: "INFINITI", model: "QX60", drive: "AWD" }) as ReferenceNhtsaRecord;
    expect(r).toMatchObject({
      status: "verified", source: "api.nhtsa.gov", version: NHTSA_SAFETY_VERSION, matchEvidence: "single_variant",
      ratings: { overall: 5, frontalDriver: 4, frontalPassenger: 4, sideFront: 5, sideRear: 5, rollover: 4 },
      vehicleDescriptions: ["2024 INFINITI QX60 SUV AWD"], vehicleIds: [], checkedAt: NHTSA_PINNED.retrievedAt,
    });
    expect(r.reference).toMatchObject({ dataset: FLAT_FILE_DATASET, revision: REV, tieBreak: null, sourceSha256: NHTSA_PINNED.sourceSha256 });
    expect(r.reference.variants[0]).toMatchObject({ source: "flat_file", vehicleId: null, body: "SUV", drive: "AWD", rolloverRisk: 0.155, frontalOverall: 4, sideOverall: 5 });
    expect(stickerSafety(r)).toEqual({ safety: { overall: 5, frontalDriver: 4, frontalPassenger: 4, sideFront: 5, sideRear: 5, rollover: 4 } });
  });

  it("rates a 2027 configuration from the stored api.nhtsa.gov capture, with NHTSA's VehicleId and capture time", async () => {
    const r = await referenceNhtsa({ year: "2027", make: "INFINITI", model: "QX60", drive: "AWD", body: "SUV", doors: "5" }) as ReferenceNhtsaRecord;
    expect(r).toMatchObject({
      status: "verified", matchEvidence: "single_variant", vehicleIds: [22602], vehicleDescriptions: ["2027 INFINITI QX60 SUV ICE AWD"],
      ratings: { overall: "not_rated", frontalDriver: 4, frontalPassenger: 4, sideFront: "not_rated", sideRear: "not_rated", rollover: 4 },
      checkedAt: CAPTURE.finished_at,
    });
    expect(r.reference).toMatchObject({ dataset: API_DATASET, sourceUrl: "https://api.nhtsa.gov/SafetyRatings", sourceSha256: CAPTURE.content_sha256, retrievedAt: CAPTURE.finished_at });
    expect(r.reference.variants).toEqual([expect.objectContaining({ source: "api", vehicleId: 22602, body: null, drive: null, rolloverRisk: 0.155, sidePole: 5, tests: { frontal: null, side: null, pole: null } })]);
    expect(stickerSafety(r)).toEqual({ safety: { overall: null, frontalDriver: 4, frontalPassenger: 4, sideFront: null, sideRear: null, rollover: 4 } });
    expect(await referenceNhtsa({ year: "2027", make: "INFINITI", model: "QX80", drive: "4WD" })).toMatchObject({ status: "not_rated", vehicleIds: [22605] });
  });

  it("returns Not Rated for a listed but untested configuration", async () => {
    const r = await referenceNhtsa({ year: "2026", make: "INFINITI", model: "QX80", drive: "4WD" });
    expect(r).toMatchObject({ status: "not_rated", matchEvidence: "single_variant", vehicleDescriptions: ["2026 INFINITI QX80 SUV AWD"] });
    expect(stickerSafety(r)).toEqual({ nhtsaNotRated: true });
  });

  it("holds candidates that disagree (early and later production releases)", async () => {
    const r = await referenceNhtsa({ year: "2026", make: "BUICK", model: "ENCORE GX", drive: "AWD" });
    expect(r).toMatchObject({ status: "manual_review", ratings: null, matchEvidence: "candidates_disagree" });
    expect(stickerSafety(r)).toEqual({});
  });

  it("never rates a drive NHTSA did not test", async () => {
    const r = await referenceNhtsa({ year: "2024", make: "INFINITI", model: "QX80", drive: "FWD" });
    expect(r).toMatchObject({ status: "unmatched", matchEvidence: "no_drive_match", vehicleDescriptions: ["2024 INFINITI QX80 SUV 4WD", "2024 INFINITI QX80 SUV RWD"] });
  });

  it("without a decoded drive, prints only when every listed variant agrees", async () => {
    expect(await referenceNhtsa({ year: "2024", make: "INFINITI", model: "QX50", drive: null })).toMatchObject({ status: "verified", matchEvidence: "all_candidates_agree" });
    expect(await referenceNhtsa({ year: "2026", make: "MAZDA", model: "CX-70", drive: null })).toMatchObject({ status: "manual_review" });
  });

  it("narrows by the decoded body style the way the live matcher does, and only by a stated conflict", async () => {
    const mustang = { year: "2026", make: "FORD", model: "MUSTANG", drive: "RWD" };
    expect(await referenceNhtsa(mustang)).toMatchObject({ status: "manual_review" });
    const coupe = await referenceNhtsa({ ...mustang, body: "Coupe" }) as ReferenceNhtsaRecord;
    expect(coupe).toMatchObject({ status: "verified", ratings: { overall: 5, frontalDriver: 5, frontalPassenger: 5, sideFront: 5, sideRear: 4, rollover: 5 } });
    expect(coupe.reference.tieBreak).toBe("body");
    expect(coupe.vehicleDescriptions).toEqual(["2026 FORD MUSTANG 2 DR RWD"]);
    const convertible = await referenceNhtsa({ ...mustang, body: "Convertible" });
    expect(convertible).toMatchObject({ status: "verified", ratings: { overall: "not_rated", rollover: 5 }, vehicleDescriptions: ["2026 FORD MUSTANG C RWD"] });
    // Crew, extended and regular cabs are rated apart; "Pickup" names none of them.
    expect(await referenceNhtsa({ year: "2026", make: "CHEVROLET", model: "SILVERADO 1500", drive: "4WD", body: "Pickup" })).toMatchObject({ status: "manual_review" });
    // A body that the variant description does not contradict sets nothing aside.
    const qx60 = await referenceNhtsa({ year: "2024", make: "INFINITI", model: "QX60", drive: "AWD", body: "Sedan" }) as ReferenceNhtsaRecord;
    expect(qx60).toMatchObject({ status: "verified" });
    expect(qx60.reference.tieBreak).toBeNull();
  });

  it("answers null (ask the live service) for anything the revision does not list", async () => {
    const miss = [
      // Listed by NHTSA for 2027, but the capture's request budget ran out before its variants were read.
      { year: "2027", make: "TOYOTA", model: "CAMRY", drive: "FWD" },
      { year: "2027", make: "MAZDA", model: "MAZDA CX-90", drive: "AWD" },
      // The one model list NHTSA refused (HTTP 400) and a model with no tested variant.
      { year: "2027", make: "TOYOTA", model: "TUNDRA HYBRID W/ ISODYNAMIC PERFORMANCE SEAT", drive: "4WD" },
      { year: "2027", make: "FORD", model: "TRANSIT WAGON - LOW ROOF 12 PASS", drive: "RWD" },
      { year: "2028", make: "INFINITI", model: "QX60", drive: "AWD" },
      { year: "2010", make: "INFINITI", model: "QX56", drive: "4WD" },
      { year: "2024", make: "NOSUCHMAKE", model: "QX60", drive: "AWD" },
      { year: "2024", make: "INFINITI", model: "QX99", drive: "AWD" },
      { year: "24", make: "INFINITI", model: "QX60", drive: "AWD" },
      { year: "2024", make: "", model: "QX60", drive: "AWD" },
    ];
    for (const car of miss) expect(await referenceNhtsa(car), JSON.stringify(car)).toBeNull();
  });

  it("matches make and model regardless of case and spacing", async () => {
    expect(await referenceNhtsa({ year: "2024", make: "Infiniti", model: " qx60 ", drive: "All-Wheel Drive" })).toMatchObject({ status: "verified" });
    expect(await referenceNhtsa({ year: "2027", make: "infiniti", model: "qx65", drive: "AWD" })).toMatchObject({ status: "verified", vehicleIds: [22604] });
  });
});

const DRIVE_BODY = [["AWD", null], ["FWD", null], ["RWD", null], ["4WD", null], ["2WD", null], [null, null],
  ["RWD", "Coupe"], ["RWD", "Convertible"], ["FWD", "Hatchback"], ["FWD", "Sedan"], ["4WD", "Crew Cab Pickup"], ["4WD", "Regular Cab Pickup"]] as const;
const view = (r: { status: string; ratings: unknown; matchEvidence: string; vehicleDescriptions: string[]; safetyConcerns: string[] }) =>
  ({ status: r.status, ratings: r.ratings, matchEvidence: r.matchEvidence, d: [...r.vehicleDescriptions].sort(), c: [...r.safetyConcerns].sort() });

// The live path's own decision code (lookupNhtsaSafety) run over an API that
// serves the very same flat-file rows, against the local matcher, for every
// year, make and model in the revision and every decoded drive.
describe("local NHTSA decisions equal lookupNhtsaSafety's on the same rows", () => {
  const apiOver = (shard: NhtsaShard): NhtsaClient => {
    const at = (f: string) => shard.fields.indexOf(f);
    const byId = new Map<number, unknown[]>();
    let next = 1;
    const ids = new Map<unknown[], number>();
    for (const models of Object.values(shard.years)) for (const rows of Object.values(models)) for (const r of rows) { ids.set(r, next); byId.set(next++, r); }
    const live = (v: unknown) => (typeof v === "number" && v >= 1 ? String(v) : "Not Rated");
    return {
      variants: async (year, make, model) => ((shard.years[year] ?? {})[model.toUpperCase()] ?? []).map((r) =>
        ({ VehicleId: ids.get(r), VehicleDescription: `${year} ${make} ${model} ${r[at("body")]} ${r[at("drive")]}`.replace(/\s+/g, " ").trim() })),
      vehicle: async (id) => {
        const r = byId.get(id)!;
        const row: Record<string, unknown> = {
          OverallRating: live(r[at("overall")]), FrontCrashDriversideRating: live(r[at("frontDriver")]), FrontCrashPassengersideRating: live(r[at("frontPassenger")]),
          "combinedSideBarrierAndPoleRating-Front": live(r[at("sideFront")]), "combinedSideBarrierAndPoleRating-Rear": live(r[at("sideRear")]),
          RolloverRating: live(r[at("rollover")]),
        };
        for (const [kind, text] of (r[at("concerns")] as [string, string][])) row[`${kind}SafetyConcern`] = text;
        return row;
      },
    };
  };

  it("agrees on every flat-file configuration in MY2011-2026, with and without a decoded body", async () => {
    let compared = 0;
    const differ: string[] = [];
    for (const make of Object.keys(NHTSA_PINNED.shards)) {
      const shard = shardOf(make);
      const api = apiOver(shard);
      for (const [year, models] of Object.entries(shard.years)) {
        if (year === "2027") continue;
        for (const model of Object.keys(models)) {
          for (const [drive, body] of DRIVE_BODY) {
            const car = { year, make, model, drive, body };
            const local = matchNhtsa(shard, car, NHTSA_PINNED)!;
            const live = await lookupNhtsaSafety(car, api, () => "t");
            compared++;
            if (JSON.stringify(view(local)) !== JSON.stringify(view(live))) differ.push(`${year} ${make} ${model} ${drive}`);
          }
        }
      }
    }
    expect(differ).toEqual([]);
    expect(compared).toBeGreaterThan(80000);
  }, 120_000);

  // For 2027 the "live" side is NHTSA's own answers as captured: the local
  // record must be what lookupNhtsaSafety makes of the real responses.
  it("agrees with lookupNhtsaSafety over NHTSA's captured 2027 answers, VehicleIds included", async () => {
    const enc = encodeURIComponent;
    const captured: NhtsaClient = {
      variants: async (year, make, model) => CAPTURE.responses[`/modelyear/${enc(year)}/make/${enc(make)}/model/${enc(model)}`]?.Results ?? [],
      vehicle: async (id) => CAPTURE.responses[`/VehicleId/${enc(String(id))}`]?.Results?.[0] ?? null,
    };
    let compared = 0, verified = 0;
    const differ: string[] = [];
    for (const make of Object.keys(NHTSA_PINNED.shards)) {
      const shard = shardOf(make);
      for (const model of Object.keys(shard.years["2027"] ?? {})) {
        for (const [drive, body] of DRIVE_BODY) {
          const car = { year: "2027", make, model, drive, body };
          const local = matchNhtsa(shard, car, NHTSA_PINNED)!;
          const live = await lookupNhtsaSafety(car, captured, () => CAPTURE.finished_at);
          compared++;
          if (local.status === "verified") verified++;
          if (JSON.stringify({ ...view(local), ids: local.vehicleIds, at: local.checkedAt }) !== JSON.stringify({ ...view(live), ids: live.vehicleIds, at: live.checkedAt })) differ.push(`${make} ${model} ${drive} ${body}`);
        }
      }
    }
    expect(differ).toEqual([]);
    expect(compared).toBe(260 * DRIVE_BODY.length);
    expect(verified).toBeGreaterThan(100);
  }, 60_000);
});

describe("shard loading", () => {
  const counting = (inner: ShardSource) => {
    const reads: string[] = [];
    return { reads, source: { read: async (p: string) => { reads.push(p); return inner.read(p); } } };
  };
  const repoSource = urlSource(pathToFileURL(join(REPO, "data/reference/")));

  it("reads one make's shard once per isolate, whatever the model year", async () => {
    const c = counting(repoSource);
    configureReference({ source: c.source });
    await referenceNhtsa({ year: "2024", make: "INFINITI", model: "QX60", drive: "AWD" });
    await referenceNhtsa({ year: "2027", make: "INFINITI", model: "QX50", drive: "AWD" });
    await Promise.all([referenceNhtsa({ year: "2025", make: "MAZDA", model: "CX-5", drive: "AWD" }), referenceNhtsa({ year: "2026", make: "MAZDA", model: "CX-50", drive: "AWD" })]);
    expect(c.reads).toEqual([`nhtsa_ncap/${REV}/INFINITI.json.gz`, `nhtsa_ncap/${REV}/MAZDA.json.gz`]);
    expect(referenceDiagnostics().loaded).toHaveLength(2);
  });

  it("keeps at most 24 NHTSA shards and reloads an evicted one", async () => {
    const c = counting(repoSource);
    configureReference({ source: c.source });
    const makes = Object.keys(NHTSA_PINNED.shards).slice(0, 26);
    for (const make of makes) await referenceNhtsa({ year: "2024", make, model: "NO SUCH MODEL", drive: null });
    expect(referenceDiagnostics().loaded).toHaveLength(24);
    await referenceNhtsa({ year: "2024", make: makes[0], model: "NO SUCH MODEL", drive: null });
    expect(c.reads.filter((p) => p.endsWith(`/${makes[0]}.json.gz`))).toHaveLength(2);
  });

  it("refuses a shard whose bytes are not the pinned ones, and does not retry at once", async () => {
    const c = counting({ read: async (p) => { const b = await repoSource.read(p); if (b) b[b.length - 5] ^= 0xff; return b; } });
    configureReference({ source: c.source });
    const car = { year: "2024", make: "INFINITI", model: "QX60", drive: "AWD" };
    expect(await referenceNhtsa(car)).toBeNull();
    expect(await referenceNhtsa(car)).toBeNull();
    expect(c.reads).toHaveLength(1);
    expect(referenceDiagnostics().failed).toEqual({ [`nhtsa_ncap/${REV}/INFINITI`]: "shard_integrity" });
    expect(referenceHealth().nhtsa.failed_shards).toEqual({ INFINITI: "shard_integrity" });
  });

  it("answers null when the shard is absent or the source fails", async () => {
    configureReference({ source: urlSource(pathToFileURL(join(tmpdir(), "no-reference-here/"))) });
    expect(await referenceNhtsa({ year: "2024", make: "INFINITI", model: "QX60", drive: "AWD" })).toBeNull();
    expect(referenceDiagnostics().failed[`nhtsa_ncap/${REV}/INFINITI`]).toBe("shard_missing");
    configureReference({ source: { read: async () => { throw new Error("reference_http_503"); } } });
    expect(await referenceNhtsa({ year: "2024", make: "INFINITI", model: "QX60", drive: "AWD" })).toBeNull();
    expect(referenceDiagnostics().failed[`nhtsa_ncap/${REV}/INFINITI`]).toBe("reference_http_503");
  });

  const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");
  const flipHex = (h: string) => (h[0] === "0" ? "1" : "0") + h.slice(1);
  const pathOf = (make: string) => `nhtsa_ncap/${REV}/${make.replace(/[^A-Za-z0-9-]/g, "_")}.json.gz`;

  it("by default reads NHTSA from the pack bundled in the function: each shard is the pinned file's JSON, parsed to the same record", async () => {
    configureReference();
    const packed = Buffer.from(BUNDLED_PACK.base64, "base64");
    expect([packed.length, sha(packed)]).toEqual([BUNDLED_PACK.bytes, BUNDLED_PACK.sha256]);
    const doc = JSON.parse(gunzipSync(packed).toString("utf8")) as { schema: number; shards: Record<string, string> };
    expect(doc.schema).toBe(1);
    expect(Object.keys(doc.shards)).toEqual(Object.keys(NHTSA_PINNED.shards).map(pathOf).sort());
    const bundled = bundledSource();
    expect(bundled).toMatchObject({ kind: "bundled", encoding: "identity" });
    for (const [make, [gzipSha, gzipBytes, rawSha, rawBytes]] of Object.entries(NHTSA_PINNED.shards)) {
      const file = readFileSync(join(REPO, "data/reference", pathOf(make)));
      expect([file.length, sha(file)], make).toEqual([gzipBytes, gzipSha]);
      const raw = Buffer.from((await bundled.read(pathOf(make)))!);
      expect(raw.equals(gunzipSync(file)), make).toBe(true);
      expect([raw.length, sha(raw)], make).toEqual([rawBytes, rawSha]);
      const loaded = await loadShard<NhtsaShard>("nhtsa_ncap", make);
      expect(JSON.stringify(loaded?.shard), make).toBe(JSON.stringify(shardOf(make)));
    }
    expect(await bundled.read(`nhtsa_ncap/${REV}/NO_SUCH_MAKE.json.gz`)).toBeNull();
    expect(referenceDiagnostics().failed).toEqual({});
    expect(await referenceNhtsa({ year: "2027", make: "INFINITI", model: "QX65", drive: "AWD" })).toMatchObject({ status: "verified" });
    expect(referenceHealth().nhtsa).toMatchObject({ revision: REV, status: "active", source: "bundled", rows: 12825, model_years: [2011, 2027], supplements: [{ model_years: [2027], variants: 386 }] });
  });

  it("answers every lookup from the bundled pack exactly as from the committed gzip files", async () => {
    const cars: { year: string; make: string; model: string; drive: string | null; body: string | null }[] = [];
    for (const make of Object.keys(NHTSA_PINNED.shards)) {
      for (const [year, models] of Object.entries(shardOf(make).years)) {
        for (const model of Object.keys(models)) for (const [drive, body] of DRIVE_BODY) cars.push({ year, make, model, drive, body });
      }
    }
    const answers = async () => { const out: string[] = []; for (const car of cars) out.push(JSON.stringify(await referenceNhtsa(car))); return out; };
    configureReference();
    const fromPack = await answers();
    configureReference({ source: repoSource });
    const fromFiles = await answers();
    expect(cars.length).toBeGreaterThan(80000);
    expect(fromPack.filter((a, i) => a !== fromFiles[i])).toEqual([]);
    expect(fromPack.filter((a) => a !== "null").length).toBeGreaterThan(80000);
  }, 120_000);

  it("inflates the pack once per isolate, on the first bundled read", async () => {
    const pack = { ...BUNDLED_PACK };
    const atob = vi.spyOn(globalThis, "atob");
    try {
      const a = bundledSource(pack), b = bundledSource(pack);
      expect(atob).not.toHaveBeenCalled();
      configureReference({ sources: { nhtsa_ncap: a } });
      await referenceNhtsa({ year: "2024", make: "INFINITI", model: "QX60", drive: "AWD" });
      await Promise.all([b.read(pathOf("MAZDA")), a.read(pathOf("TOYOTA")), b.read(pathOf("NISSAN"))]);
      expect(atob).toHaveBeenCalledTimes(1);
    } finally {
      atob.mockRestore();
    }
  });

  it("refuses a pack that is not the one bundled.ts pins, shard by shard, and leaves those makes to the live lookup", async () => {
    const flip = (s: string, at: number) => s.slice(0, at) + (s[at] === "A" ? "B" : "A") + s.slice(at + 1);
    const bad = [
      { ...BUNDLED_PACK, base64: flip(BUNDLED_PACK.base64, 4000) },
      { ...BUNDLED_PACK, sha256: "0".repeat(64) },
      { ...BUNDLED_PACK, bytes: BUNDLED_PACK.bytes - 1 },
      { ...BUNDLED_PACK, base64: `${BUNDLED_PACK.base64.slice(0, 100)}*${BUNDLED_PACK.base64.slice(101)}` },
    ];
    for (const pack of bad) {
      configureReference({ sources: { nhtsa_ncap: bundledSource(pack) } });
      expect(await referenceNhtsa({ year: "2024", make: "INFINITI", model: "QX60", drive: "AWD" })).toBeNull();
      expect(await referenceNhtsa({ year: "2024", make: "MAZDA", model: "CX-5", drive: "AWD" })).toBeNull();
      expect(referenceDiagnostics().failed).toEqual({ [`nhtsa_ncap/${REV}/INFINITI`]: "shard_integrity", [`nhtsa_ncap/${REV}/MAZDA`]: "shard_integrity" });
      expect(referenceHealth().nhtsa).toMatchObject({ source: "bundled", failed_shards: { INFINITI: "shard_integrity", MAZDA: "shard_integrity" } });
    }
  });

  it("refuses one bundled shard whose JSON is not the one active.ts pins, and still answers the others", async () => {
    const [gzipSha, gzipBytes, rawSha, rawBytes] = NHTSA_PINNED.shards.INFINITI;
    const wrongHash = { ...NHTSA_PINNED, shards: { ...NHTSA_PINNED.shards, INFINITI: [gzipSha, gzipBytes, flipHex(rawSha!), rawBytes] as typeof NHTSA_PINNED.shards.INFINITI } };
    const wrongSize = { ...NHTSA_PINNED, shards: { ...NHTSA_PINNED.shards, INFINITI: [gzipSha, gzipBytes, rawSha, rawBytes! + 1] as typeof NHTSA_PINNED.shards.INFINITI } };
    const unpinned = { ...NHTSA_PINNED, shards: { ...NHTSA_PINNED.shards, INFINITI: [gzipSha, gzipBytes] as typeof NHTSA_PINNED.shards.INFINITI } };
    for (const active of [wrongHash, wrongSize, unpinned]) {
      configureReference({ active: { nhtsa_ncap: active } });
      expect(await referenceNhtsa({ year: "2024", make: "INFINITI", model: "QX60", drive: "AWD" })).toBeNull();
      expect(await referenceNhtsa({ year: "2024", make: "MAZDA", model: "CX-5", drive: "AWD" })).toMatchObject({ status: "verified" });
      expect(referenceDiagnostics().failed).toEqual({ [`nhtsa_ncap/${REV}/INFINITI`]: "shard_integrity" });
    }
    configureReference({ source: repoSource, active: { nhtsa_ncap: unpinned } });
    expect(await referenceNhtsa({ year: "2024", make: "INFINITI", model: "QX60", drive: "AWD" })).toMatchObject({ status: "verified" });
  });

  it("names the active revisions, and that EPA has nothing to read from until its URL is set", () => {
    expect(referenceRevision()).toEqual({ epa: EPA_REV, nhtsa: REV });
    const epa = referenceHealth().epa;
    expect(epa).toMatchObject({ revision: EPA_REV, status: "source_not_configured", source: "none", rows: 16331, model_years: [2015, 2027] });
  });

  it("reads EPA only from an https INSTANT_VIN_REFERENCE_EPA_URL, checked against the same pins", async () => {
    const env = (v: string | undefined) => vi.stubGlobal("Deno", { env: { get: (k: string) => (k === "INSTANT_VIN_REFERENCE_EPA_URL" ? v : undefined) } });
    try {
      env(undefined);
      expect(epaUrlFromEnv()).toBeNull();
      env("http://insecure.example/ref/");
      expect(epaUrlFromEnv()).toBeNull();
      env("https://example.supabase.co/storage/v1/object/public/reference/");
      expect(epaUrlFromEnv()).toBe("https://example.supabase.co/storage/v1/object/public/reference/");
      configureReference({ active: { epa_vehicles: { ...NHTSA_PINNED, revision: "epa-x", schema: 1, shardKey: "model_year", shards: { "2026": ["0".repeat(64), 1] } } } });
      expect(referenceHealth().epa).toMatchObject({ revision: "epa-x", status: "active", source: "url" });
      env(undefined);
      expect(referenceHealth().epa).toMatchObject({ revision: "epa-x", status: "source_not_configured", source: "none" });
      expect(await referenceEpa({ ymm: "2026 Hyundai Tucson", trim: null, payload: {} })).toBeNull();
      expect(referenceDiagnostics().failed).toEqual({ "epa_vehicles/epa-x/2026": "source_not_configured" });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

// ---- EPA -------------------------------------------------------------------

const decode = (o: Record<string, unknown>) => ({ ymm: `${o.year} ${o.make} ${o.model}`, trim: (o.trim as string | null) ?? null, payload: o });

describe("EPA with the committed revision", () => {
  const tucson = decode({ year: "2026", make: "Hyundai", model: "Tucson", trim: "SE", drivetrain: "AWD", engine: "2.5L I4", transmission: "Automatic", fuel_type: "Regular Unleaded", powertrain_type: "Combustion" });

  it("answers null for every car while no EPA URL is configured, so the caller asks the live service", async () => {
    expect(await referenceEpa(tucson)).toBeNull();
    expect(referenceDiagnostics().failed).toEqual({ [`epa_vehicles/${EPA_REV}/2026`]: "source_not_configured" });
  });

  it("answers from the committed year shards: the figures the repository's stored fueleconomy.gov records carry", async () => {
    configureReference({ sources: { epa_vehicles: urlSource(pathToFileURL(join(REPO, "data/reference/"))) } });
    const r = await referenceEpa(tucson) as ReferenceEpaRecord;
    expect(r).toMatchObject({ vehicleId: 49500, city: 24, highway: 30, combined: 26 });
    expect(r.reference).toMatchObject({ revision: EPA_REV, sourceSha256: "5aedc6ba26b38ffbfa7c5995a3c686b51af7151b7becc63e350a4d94ca4e25b4" });
    const car = (o: Record<string, unknown>) => referenceEpa(decode({ transmission: "Automatic", powertrain_type: "Combustion", ...o }));
    expect(await car({ year: "2019", make: "INFINITI", model: "Q50", trim: "LUXE", drivetrain: "AWD", engine: "3.0L V6 Turbo" })).toMatchObject({ vehicleId: 40708, city: 19, highway: 27, combined: 22 });
    expect(await car({ year: "2025", make: "INFINITI", model: "QX60", trim: "LUXE", drivetrain: "AWD", engine: "2.0L I4 Turbo" })).toMatchObject({ vehicleId: 48290, combined: 24 });
    expect(await car({ year: "2025", make: "Mercedes-Benz", model: "AMG C63 S E Performance", trim: null, drivetrain: "AWD", engine: "2.0L I4 Turbo", powertrain_type: "PHEV" })).toMatchObject({ vehicleId: 49018, rangeMiles: 1 });
    expect(await car({ year: "2014", make: "Chrysler", model: "Town and Country", trim: null, drivetrain: "FWD" })).toBeNull();
    expect(referenceDiagnostics().failed).toEqual({});
  });
});

describe("EPA from a revision built out of the repository's stored fueleconomy.gov records", () => {
  let pinned: ActiveReferenceDataset;
  let root = "";
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "refidx-epa-"));
    const r = buildEpaRevision({
      root, vehicles: join(REPO, "data/reference/fixtures/epa/vehicles.csv"), emissions: join(REPO, "data/reference/fixtures/epa/emissions.csv"),
      retrievedAt: "2026-12-22T00:00:00.000Z", requireEveryYear: false,
    });
    const m = loadManifest(root);
    m.datasets.epa_vehicles.active = r.id;
    pinned = activeEntry(m, "epa_vehicles") as ActiveReferenceDataset;
  });
  const use = () => configureReference({ source: urlSource(pathToFileURL(`${root}/`)), active: { epa_vehicles: pinned } });

  it("gasoline: the 2026 Tucson AWD lands on its stored production record", async () => {
    use();
    const r = await referenceEpa(decode({ year: "2026", make: "Hyundai", model: "Tucson", trim: "SE", drivetrain: "AWD", engine: "2.5L I4", transmission: "Automatic", fuel_type: "Regular Unleaded", powertrain_type: "Combustion" })) as ReferenceEpaRecord;
    expect(r).toMatchObject({
      vehicleId: 49500, matchedOption: "2026 Hyundai Tucson AWD — Auto (S8), 4 cyl, 2.5 L", city: 24, highway: 30, combined: 26,
      annualFuelCost: 2450, co2TailpipeGpm: 337, ghgScore: 5, fuelType: "Regular", source: "fueleconomy.gov", matcherVersion: "epa-match-v8", referenceSource: "vehicles_csv",
      checkedAt: "2026-12-22T00:00:00.000Z", smogStatus: "unavailable", smogScore: null,
    });
    expect(r.reference.revision).toBe(pinned.revision);
  });

  it("electric: F-150 Lightning, Model Y and Solterra take their own MPGe and range", async () => {
    use();
    const ev = (o: Record<string, unknown>) => referenceEpa(decode({ engine: "Electric", fuel_type: "Electric", powertrain_type: "BEV", transmission: "Automatic", ...o }));
    expect(await ev({ year: "2024", make: "Ford", model: "F-150 Lightning", trim: "Lariat", drivetrain: "4WD" })).toMatchObject({ vehicleId: 47821, city: 76, highway: 61, combined: 68, rangeMiles: 240, matchBasis: { record_powertrain: "ev" } });
    expect(await ev({ year: "2026", make: "Tesla", model: "Model Y", trim: "Long Range", drivetrain: "AWD" })).toMatchObject({ vehicleId: 49744, combined: 123, rangeMiles: 327 });
    expect(await ev({ year: "2024", make: "Tesla", model: "Model Y", trim: "Long Range", drivetrain: "AWD" })).toMatchObject({ vehicleId: 47913, combined: 117, rangeMiles: 310 });
    expect(await ev({ year: "2023", make: "Subaru", model: "Solterra", trim: "Premium", drivetrain: "AWD" })).toMatchObject({ vehicleId: 46030, combined: 104, rangeMiles: 228 });
  });

  it("plug-in hybrid: the 2018 Volt takes the plug-in record", async () => {
    use();
    const r = await referenceEpa(decode({ year: "2018", make: "Chevrolet", model: "Volt", trim: "LT", drivetrain: "FWD", engine: "1.5L I4", powertrain_type: "PHEV" }));
    expect(r).toMatchObject({ vehicleId: 39190, combined: 42, rangeMiles: 53, fuelType: "Regular Gas or Electricity", matchBasis: { record_powertrain: "phev" } });
  });

  it("hybrid and diesel decodes are refused on a gasoline-only line instead of borrowing its figures", async () => {
    use();
    expect(await referenceEpa(decode({ year: "2026", make: "Hyundai", model: "Tucson", trim: "SEL", drivetrain: "AWD", powertrain_type: "HEV" }))).toEqual({ error: "powertrain_unverified" });
    expect(await referenceEpa(decode({ year: "2026", make: "Hyundai", model: "Tucson", trim: "SEL Hybrid", drivetrain: "AWD", engine: "1.6L I4 Turbo Hybrid", powertrain_type: "HEV" }))).toEqual({ error: "no_option_match" });
    expect(await referenceEpa(decode({ year: "2023", make: "Jeep", model: "Wrangler", trim: "Sport", drivetrain: "4WD", fuel_type: "Diesel" }))).toEqual({ error: "powertrain_unverified" });
    expect(await referenceEpa(decode({ year: "2023", make: "Jeep", model: "Wrangler", trim: "Sport", drivetrain: "4WD", engine: "3.0L V6 Turbo Diesel", fuel_type: "Diesel" }))).toEqual({ error: "no_option_match" });
    // A gasoline F-150 never lands on the Lightning.
    expect(await referenceEpa(decode({ year: "2024", make: "Ford", model: "F-150", trim: "XLT", drivetrain: "4WD", engine: "2.7L V6", powertrain_type: "Combustion" }))).toEqual({ error: "no_option_match" });
  });

  it("ambiguity is returned in lookupEpa's own form, and only a stated fact settles it", async () => {
    use();
    const q50 = (o: Record<string, unknown>) => referenceEpa(decode({ year: "2019", make: "INFINITI", model: "Q50", drivetrain: "AWD", engine: "3.0L V6", powertrain_type: "Combustion", ...o }));
    expect(await q50({ trim: null })).toEqual({ error: "ambiguous_option" });
    expect(await q50({ trim: "3.0t SPORT AWD" })).toMatchObject({ vehicleId: 40708, highway: 27 });
    expect(await q50({ trim: "RED SPORT 400 AWD" })).toMatchObject({ vehicleId: 40710, highway: 26 });
    expect(await q50({ trim: null, city_mpg: 19, highway_mpg: 27 })).toMatchObject({ vehicleId: 40708, matchBasis: { decode_mpg: true } });
  });

  it("answers null (ask the live service) for what the revision does not cover", async () => {
    use();
    const miss = [
      { year: "2027", make: "INFINITI", model: "QX60", trim: "LUXE", drivetrain: "AWD" },
      { year: "2008", make: "Lincoln", model: "MKZ", trim: null, drivetrain: "AWD" },
      { year: "2024", make: "Ford", model: "Mustang", trim: "GT", drivetrain: "RWD" },
      { year: "2024", make: "Rivian", model: "R1S", trim: null, drivetrain: "AWD" },
      { year: "20x4", make: "Ford", model: "Mustang", trim: null, drivetrain: "RWD" },
    ];
    for (const o of miss) expect(await referenceEpa(decode(o)), JSON.stringify(o)).toBeNull();
  });

  // lookupEpa over a client that serves the same rows the way the web service
  // menus do: the local answer must be the live answer for every stored car.
  it("equals lookupEpa through a live-shaped client over the same rows", async () => {
    use();
    let compared = 0;
    for (const f of readdirSync(join(root, "epa_vehicles", pinned.revision))) {
      const shard = JSON.parse(gunzipSync(readFileSync(join(root, "epa_vehicles", pinned.revision, f))).toString()) as EpaShard;
      const live = localEpaClient(shard, null);
      const at = (k: string) => shard.fields.indexOf(k);
      for (const [make, models] of Object.entries(shard.makes)) for (const [model, rows] of Object.entries(models)) for (const r of rows) {
        const ptype = r[at("fuelType1")] === "Electricity" ? "BEV" : / or /.test(r[at("fuelType")]) ? "PHEV" : "Combustion";
        const payload = { year: String(shard.year), make, model: model.split(/\s+/)[0], trim: null, drivetrain: /AWD|4WD|4matic/i.test(model) ? "AWD" : null, engine: r[at("displ")] ? `${r[at("displ")]}L` : "", powertrain_type: ptype };
        const facts = decode(payload);
        const mc = { ...decodedFactsFrom(payload, { snapshotId: null, decodedAt: null }), powertrain_type: ptype, trim: null } as unknown as Record<string, unknown>;
        const a = await referenceEpa(facts);
        const b = await lookupEpa({ ymm: facts.ymm, trim: null, mc }, live);
        const strip = (x: unknown) => { if (!x || typeof x !== "object") return x; const { checkedAt: _c, reference: _r, referenceSource: _s, ...rest } = x as Record<string, unknown>; return rest; };
        expect(strip(a), `${shard.year} ${make} ${model}`).toEqual(b.error === "no_model_match" ? null : strip(b));
        compared++;
      }
    }
    expect(compared).toBe(20);
  });
});

// Placeholder rows: no real hybrid or diesel fueleconomy.gov record exists in
// this repository and fueleconomy.gov was unreachable, so these exercise the
// matching logic only. TESTMAKE, the ids and every figure are invented test
// inputs; they are never written to data/reference.
describe("matching logic on placeholder rows (not EPA data)", () => {
  const F = ["id", "model", "trany", "drive", "displ", "cylinders", "eng_dscr", "tCharger", "sCharger", "fuelType", "fuelType1", "fuelType2", "atvType", "city08", "highway08", "comb08", "rangeA", "range"];
  const row = (o: Record<string, string>) => F.map((f) => o[f] ?? "");
  const shard: EpaShard = {
    schema: 1, dataset: "epa_vehicles", revision: "test", year: 2025, fields: F, emissions_fields: ["efid", "salesArea", "score", "standard"], rows: 6,
    makes: { TESTMAKE: {
      "Sedan FWD": [row({ id: "9000001", trany: "Automatic (S8)", drive: "Front-Wheel Drive", displ: "2.0", cylinders: "4", fuelType: "Regular", fuelType1: "Regular Gasoline", city08: "11", highway08: "12", comb08: "13" })],
      "Sedan Hybrid FWD": [row({ id: "9000002", trany: "Automatic (AV-S6)", drive: "Front-Wheel Drive", displ: "2.0", cylinders: "4", fuelType: "Regular", fuelType1: "Regular Gasoline", atvType: "Hybrid", city08: "21", highway08: "22", comb08: "23" })],
      "Pickup 4WD": [
        row({ id: "9000003", trany: "Automatic 10-spd", drive: "4-Wheel Drive", displ: "3.0", cylinders: "6", eng_dscr: "Turbo Diesel", tCharger: "T", fuelType: "Diesel", fuelType1: "Diesel", atvType: "Diesel", city08: "31", highway08: "32", comb08: "33" }),
        row({ id: "9000004", trany: "Automatic 10-spd", drive: "4-Wheel Drive", displ: "3.5", cylinders: "6", tCharger: "T", fuelType: "Regular", fuelType1: "Regular Gasoline", city08: "41", highway08: "42", comb08: "43" }),
      ],
      Wagon: [
        row({ id: "9000005", trany: "Automatic (S8)", drive: "Front-Wheel Drive", displ: "2.5", cylinders: "4", fuelType: "Regular", fuelType1: "Regular Gasoline", city08: "51", highway08: "52", comb08: "53" }),
        row({ id: "9000006", trany: "Automatic (S8)", drive: "All-Wheel Drive", displ: "2.5", cylinders: "4", fuelType: "Regular", fuelType1: "Regular Gasoline", city08: "61", highway08: "62", comb08: "63" }),
      ],
    } },
    emissions: { "9000001": [["PLACEHOLDER-A", "7", "6", "T3B70"], ["PLACEHOLDER-B", "3", "6", "T3B70"]], "9000004": [["PLACEHOLDER-C", "7", "5", "T3B70"], ["PLACEHOLDER-D", "3", "7", "T3B70"]] },
  };
  const pinnedTest: ActiveReferenceDataset = { revision: "test", retrievedAt: "2026-12-22T00:00:00.000Z", sourceUrl: "test", sourceSha256: "test", modelYears: [2025, 2025], shards: {} };
  const run = (o: Record<string, unknown>) => epaFromShard(shard, decode({ year: "2025", make: "TESTMAKE", ...o }), pinnedTest);

  it("a hybrid decode takes the hybrid record and a gasoline decode the gasoline one", async () => {
    expect(await run({ model: "Sedan", trim: "Hybrid", drivetrain: "FWD", engine: "2.0L I4", powertrain_type: "HEV" })).toMatchObject({ vehicleId: 9000002, matchBasis: { record_powertrain: "hybrid" } });
    expect(await run({ model: "Sedan", trim: "Base", drivetrain: "FWD", engine: "2.0L I4", powertrain_type: "Combustion" })).toMatchObject({ vehicleId: 9000001, matchBasis: { record_powertrain: "gas" } });
    expect(await run({ model: "Sedan", trim: "Base", drivetrain: "FWD", engine: "2.0L I4" })).toEqual({ error: "ambiguous_powertrain" });
  });

  it("a diesel decode takes the diesel record; an unstated powertrain with two engines is ambiguous", async () => {
    expect(await run({ model: "Pickup", trim: "XL", drivetrain: "4WD", engine: "3.0L V6 Turbo Diesel", fuel_type: "Diesel" })).toMatchObject({ vehicleId: 9000003, matchBasis: { record_powertrain: "diesel" } });
    expect(await run({ model: "Pickup", trim: "XL", drivetrain: "4WD", fuel_type: "Diesel" })).toMatchObject({ vehicleId: 9000003 });
    expect(await run({ model: "Pickup", trim: "XL", drivetrain: "4WD" })).toEqual({ error: "ambiguous_powertrain" });
  });

  it("EPA's own drive column removes the contradicting record that a model name cannot", async () => {
    expect(await run({ model: "Wagon", trim: null, drivetrain: "AWD", engine: "2.5L I4", powertrain_type: "Combustion" })).toMatchObject({ vehicleId: 9000006 });
    expect(await run({ model: "Wagon", trim: null, drivetrain: "FWD", engine: "2.5L I4", powertrain_type: "Combustion" })).toMatchObject({ vehicleId: 9000005 });
    expect(await run({ model: "Wagon", trim: null, drivetrain: null, engine: "2.5L I4", powertrain_type: "Combustion" })).toEqual({ error: "ambiguous_option" });
    // epa-match-v8 reads the record's own drive column too, so the web-service path agrees without the menu filter.
    const noColumn: EpaClient = localEpaClient(shard, null);
    const mc = { ...decodedFactsFrom({ drivetrain: "AWD", engine: "2.5L I4" }, { snapshotId: null, decodedAt: null }), powertrain_type: "Combustion" } as unknown as Record<string, unknown>;
    expect(await lookupEpa({ ymm: "2025 TESTMAKE Wagon", trim: null, mc }, noColumn)).toMatchObject({ vehicleId: 9000006 });
  });

  it("smog prints only when every certification agrees", async () => {
    expect(await run({ model: "Sedan", trim: "Base", drivetrain: "FWD", engine: "2.0L I4", powertrain_type: "Combustion" })).toMatchObject({ smogScore: 6, smogStatus: "verified" });
    expect(await run({ model: "Pickup", trim: "XL", drivetrain: "4WD", engine: "3.5L V6", powertrain_type: "Combustion" })).toMatchObject({ smogScore: null, smogStatus: "unresolved" });
  });

  it("builds the menu's option label and reads EPA's drive column", () => {
    const g = (o: Record<string, string>) => (f: string) => o[f] ?? "";
    expect(optionText(g({ trany: "Automatic (S8)", cylinders: "4", displ: "2.5" }))).toBe("Auto (S8), 4 cyl, 2.5 L");
    expect(optionText(g({ trany: "Manual 6-spd", cylinders: "4", displ: "2", tCharger: "T" }))).toBe("Man 6-spd, 4 cyl, 2.0 L, Turbo");
    expect(optionText(g({ trany: "Automatic 10-spd", cylinders: "8", displ: "6.2", eng_dscr: "SIDI; Stop-Start" }))).toBe("Auto 10-spd, 8 cyl, 6.2 L, SIDI; Stop-Start");
    expect(optionText(g({ trany: "Automatic (A1)" }))).toBe("Auto (A1)");
    expect(["4-Wheel or All-Wheel Drive", "Part-time 4-Wheel Drive", "All-Wheel Drive", "Front-Wheel Drive", "Rear-Wheel Drive", "2-Wheel Drive", ""].map(epaDrive))
      .toEqual(["4", "4", "4", "2", "2", "2", null]);
  });
});
