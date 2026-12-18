# MarketPASS generation accounts

Three registered accounts, identified by their immutable `auth.users` id. No account exists yet; nothing here creates one.
The machine-readable spec is `account-requirements-v1.json`; `account_requirements.py` validates the registry mirror
(`photographic/reviewer-registry-v1.json`) against it, and the readiness report (S2, C11) and the commissioning dry run
use that check.

| Role | Must | Must not |
| --- | --- | --- |
| Owner (Ken) | active; Super Admin; designated platform owner; in `mp_generation_owners`; single-owner approval mode | hold a reviewer grant; be the generator |
| Independent reviewer | active; in `mp_generation_reviewers`; an unrevoked grant from the owner of at most 90 days. First image: `camera-calibration-certification`, `qc-control-certification`. Full catalog: all four scopes | be a Super Admin, the platform owner, an authorizing owner or the generator |
| Generator | active; the actor of runner `next` and `send` entries (the worker itself runs as `service_role`) | be the owner or a reviewer; hold Super Admin |

Provisioning on the proposed SQL (scratch-tested only; hosted only with Ken's authorization):

1. Out of band: `user_roles` admin row for the owner, `mp_platform_designate_owner`, `mp_generation_owners` row.
2. The owner, signed in: `mp_provision_reviewer(<reviewer id>, <purpose>, <scopes>, <expiry within 90 days>)`.
3. Mirror the three accounts in `reviewer-registry-v1.json` (status, role, the reviewer's grant) in a reviewed change.
4. Before any step runs, the server confirms each account with the confirmation queries in the JSON spec.
