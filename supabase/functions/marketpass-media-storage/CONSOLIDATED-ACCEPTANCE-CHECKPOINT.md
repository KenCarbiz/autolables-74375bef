# Consolidated MarketPASS acceptance checkpoint
Release status: HOLD. Isolated development only. No main merge, hosted database migration, deployment, paid artwork generation or activation authorized.

## Pinned source evidence
- National artwork coverage: 32873d66c341ea15d3af77687b672b08ce7f7697, GitHub run 48692376856 passed.
- AutoLabels draft PR #118: 8714d49eed0a59fa14da6c5a909c6a08dd3620e0. Isolated integration run 48674355610 passed. General CI run 48674355568 had a failed test job. PR reports R1-R7 open.
- AutoLabels draft PR #119: 083ad70f4e719d9a99011c08e1b9409ba4b8cd02. All nine observed GitHub checks passed; PR reports 11,512 application tests passed and 34 skipped in its own local run. Admin saving and hosted routes remain disconnected.
- AutoFilm signed exchange: 9d4a3b0bc40ac9ae6b8228ff1921706950a01893, run 48666276250 passed.
- AutoFilm draft PR #1005: bf527695e621f5ab13714e6d5914ec6a987908e6. Fast edge, frontend, analytics, regression and iOS checks passed; full edge regression skipped. PR reports seven pre-existing national UI failures.
- Consolidated AutoLabels commit: 7ecff567028c2075ebc30977522a3e46d92ec5e3, run 48692869384 started. Both draft heads and national coverage history preserved as parents. No source PR or main branch changed.

## Reconciliation
The combined tree retains 25 standalone Node media test files. Database-backed exchange tests retain their dedicated runner. CI combines both prior workflows. The test-only membership fields and entitlement stub reconcile disposable PostgreSQL fixture dependencies; they are not evidence of production authorization. The edge bundle size guard correction from PR #119 is preserved and requires fresh combined application validation.

## Required release evidence
1. Exact combined commit: all 25 standalone media test files; Python codec and archive tests; full application typecheck, regression and build; PostgreSQL 16 and 17 migrations, concurrency, integration repair and exchange tests; browser fixtures.
2. Close independently reported R1 high-severity migration replay/quarantine regression, R2 gateway deadlines, R3 lookup latency, R4 assignment control fence, R5 authoritative ports, R6 request audience/environment, R7 private read adapter compatibility. Full supported migration/recovery sequences must preserve quarantine, not just the most recent repair migrations.
3. Implement authoritative climate and sign lineage. The exchange climate lookup intentionally returns NULL and cannot serve a real reference; no synthetic default or browser claim may substitute. Verify billing writer, app/rooftop grants, inventory custody, subscription revocation, administrator authority and persistent replay protection.
4. Consolidate AutoFilm consumer changes on a separate pinned candidate. Run full edge regression, national UI, iOS and actual cross-platform signed reference/private byte delivery tests. Preserve hero-null gate until approved.
5. Physically verify original ZIP bytes, licensing and exact appearance; report eligible pilot demand coverage. The 716 expected metadata records do not prove actual coverage.
6. With separate staging approval only: actual private storage ACLs and no-store/revocation, hosted role/schema drift and migration recovery, live adapter routes, zero-cost operation with paid dispatch off, provider disposition and reconciliation, real visual/accessibility checks, measured SLOs and rollback rehearsal.
7. Explicit owner approval for named production environment, exact commits and rollout scope required independently of every test.

No production date, coverage percentage or operational certification is inferred from fixture results.
