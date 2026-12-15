# Combined development acceptance candidate — 2026-12-14

This tree combines #199 25ddd7d064cfd5cbba9985886cd6ad93be1b466d, #200 52bdd1f748417e61514426236a328a754c7148d6 and #201 761cffbdf46fe4afe703fd4a92290bbf8a2fe5b9 for isolated certification. This is NOT independent acceptance of either backend or edge host, NOT a production merge, and NOT authorization to deploy, generate, apply hosted migrations, or publish. Preserve generation-disabled and publication-closed controls. No actual provider calls.

The three overlapping workflow files retain consolidated triggers and the staging host's scratch driver/runtime tests. Archive CI retains both OEM and historical manifest checks. The integrated historical lifecycle pin check is mandatory; only actual private manifest mounting remains optional in CI (actual bytes independently verified in the prior checkpoint). 

Blocking acceptance findings:
- #201 API origin is pinned to staging but the connection factory accepts the database host and project suffix independently. Prove a staging-only database identity before any database/network operation and reject a wrong-project configuration; verify TLS policy and least-privilege login in the actual hosted environment. Separate read-only probes and a synthetic rehearsal require explicit staging authorization. Do not use a production credential or bypass the hold.
- #200 generation slots need OEM-specific background authority, calibration revision/fingerprint linked to the Super Admin source, full image decode (implemented for generation output in image-decoder.mjs: required decoder port, sharp reference adapter, readback re-decode; live provider output still unproven), and an authorized non-spending historical import path. Existing mock tests do not certify live use.
- Final dealer preference SQL guard and independent Customer Room configuration are still open. Measured camera calibration and OEM evidence remain missing.
- AutoFilm iOS certification remains canceled. Actual provider, private storage, billing, entitlement and cross-platform delivery acceptance remain held.

No PR is closed or marked accepted by this commit. Exact combined revision must pass all CI, then independent review and a separately authorized staging rehearsal. See FINAL-CLOSEOUT-EVIDENCE-20261214.md.

## Independent closeout review — #202 at 025523107a59835361fc30f94e6648b2b373be8f

Eight retrieved workflows green; exact head full application 11,718 pass / 34 skip; isolated 8 jobs, 36 media files, 69 new authority assertions per PG16/17. Included in consolidated development only, not release approval.

Remaining blocking acceptance items verified from source:
- OEM plate registration, slot identity and admission in 20261215100000 apply OEM scope only when destination=inventory. MarketPASS explicitly rejects a non-null OEM and still shares its slot across manufacturers. Extend authoritative manufacturer-specific plates and exact slot identity to MarketPASS as well, preserving all four brands, day/dusk, placement and native IDs. No seasonal plate may be selected without a verified rooftop-region authority.
- Customer Room settings currently persist only imagery and composition. AutoFilm's separate appearance UI, exact native CR profiles, seasonal/condition choices and signed consumer contract remain unconnected. All CR artwork remains held. No migration or consumer change is implied by database tests.
- Measured geometry remains absent; prove exact reviewed calibration revision is pinned in slot/job/output lineage, not merely checked for current approval. No synthetic calibration is live evidence.
- Full sharp pixel decode passes scratch tests; actual deployed provider/decoder and storage readback still require acceptance.
- Staging rollback package drops evidence, catalogs, controls and audit tables. Its three preconditions (jobs, outputs, room settings) do not cover every evidence/authorization/audit mutation. Restrict rollback to a proven empty pre-apply rehearsal, or preserve all admitted evidence and audit history; do not run destructive rollback on an operational database. Verify full hosted schema/drift and identity before any migration. The staged SQL variants and readback are not hosted execution evidence.
- AutoFilm iOS remains canceled. Actual staging rehearsal, historical exclusion import while no dispatch, billing/entitlement/provider wiring, owner design approval and final release acceptance remain outstanding.

No production merge, publication, hosted migration, paid dispatch or image generation authorized.
