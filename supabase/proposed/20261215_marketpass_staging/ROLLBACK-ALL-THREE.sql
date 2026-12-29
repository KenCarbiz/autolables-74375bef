-- HOSTED STAGING: destructive schema reversal is intentionally prohibited.
-- This file is a single refusing statement, including on an apparently empty
-- database. Job counts alone cannot establish that evidence is absent.
-- Keep the schema, configuration, authorizations, evidence, exclusions, audit
-- chain and storage references intact. For an uncommitted migration use the
-- transaction's native rollback; for a committed migration keep all dispatch
-- and delivery disabled and obtain an independently reviewed forward repair.
-- A disposable scratch database can be recreated by its isolated test harness.
-- No hosted schema reversal is authorized by this package.
DO $marketpass_rollback_hold$
BEGIN
  RAISE EXCEPTION USING
    ERRCODE = '55000',
    MESSAGE = 'rollback refused: MarketPASS hosted evidence preservation hold',
    HINT = 'Preserve all records; use separately authorized forward recovery.';
END
$marketpass_rollback_hold$;
