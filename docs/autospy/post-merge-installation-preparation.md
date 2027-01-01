# Hartford post-merge installation preparation

Merged source: b0a71cdec860b32ae1c6d0137b0b34d02994e0ae (PR #281, 14/14 candidate checks). Hosted read-only audit after merge: PostgreSQL 17.6, cycle store and snapshot table present; approved reservation RPC absent, legacy service reservation callable; Vault header absent; no AutoSpy cron jobs matched; no rollout ledger, snapshot, VIN registry or license rows. MarketCheck launch not_ready; rollout release flag true. This is not proof of deployed edge revision or of all external scheduling controls.

Use supabase/manual/autospy_installation_readback.sql to distinguish installation, hold and activation checks. Readback (before this candidate): 
- activation: current contract license and positive page rate agree = false
- hold: MarketCheck launch still not ready = true
- hold: no active AutoSpy cron schedule = true
- hold: no open or uncertain rollout reservations = true
- install: all three cycle tables exist and use RLS = true
- install: approved financial gateway installed and service-only = false
- install: cycle claim installed and service-only = true
- install: dispatch service-only = true
- install: legacy service reservation revoked = false
- install: vault cron header installed = false

Hold collection throughout. Owner-approved installation: verify quiescence and current backups; apply approved aggregate SQL via versioned migration process; verify new RPC and old ACL; confirm cycle store effective privileges; verify edge revision and disabled architecture flags; migrate and rotate cron secret per runbook. No paid request, live delivery or schedule until current contract and retention rights, authenticated sandbox, freshness, physical rooftop identities, recovery and final acceptance are verified. A passing readback alone does not prove installed function bodies or deployed revision; verify against exact source hashes. A clock floor is not provider freshness proof. Separate 04:30 no-spend preflight and authorized retention/purge remain outstanding. Do not restore legacy spending bypass on rollback.

Management #190/#195 remain separate candidates, not authorization to install. Customer sharing remains withheld until rights are verified.
