# Combined development acceptance candidate — 2026-12-14

This tree combines #199 25ddd7d064cfd5cbba9985886cd6ad93be1b466d, #200 52bdd1f748417e61514426236a328a754c7148d6 and #201 761cffbdf46fe4afe703fd4a92290bbf8a2fe5b9 for isolated certification. This is NOT independent acceptance of either backend or edge host, NOT a production merge, and NOT authorization to deploy, generate, apply hosted migrations, or publish. Preserve generation-disabled and publication-closed controls. No actual provider calls.

The three overlapping workflow files retain consolidated triggers and the staging host's scratch driver/runtime tests. Archive CI retains both OEM and historical manifest checks. The integrated historical lifecycle pin check is mandatory; only actual private manifest mounting remains optional in CI (actual bytes independently verified in the prior checkpoint). 

Blocking acceptance findings:
- #201 API origin is pinned to staging but the connection factory accepts the database host and project suffix independently. Prove a staging-only database identity before any database/network operation and reject a wrong-project configuration; verify TLS policy and least-privilege login in the actual hosted environment. Separate read-only probes and a synthetic rehearsal require explicit staging authorization. Do not use a production credential or bypass the hold.
- #200 generation slots need OEM-specific background authority, calibration revision/fingerprint linked to the Super Admin source, full image decode (implemented for generation output in image-decoder.mjs: required decoder port, sharp reference adapter, readback re-decode; live provider output still unproven), and an authorized non-spending historical import path. Existing mock tests do not certify live use.
- Final dealer preference SQL guard and independent Customer Room configuration are still open. Measured camera calibration and OEM evidence remain missing.
- AutoFilm iOS certification remains canceled. Actual provider, private storage, billing, entitlement and cross-platform delivery acceptance remain held.

No PR is closed or marked accepted by this commit. Exact combined revision must pass all CI, then independent review and a separately authorized staging rehearsal. See FINAL-CLOSEOUT-EVIDENCE-20261214.md.
