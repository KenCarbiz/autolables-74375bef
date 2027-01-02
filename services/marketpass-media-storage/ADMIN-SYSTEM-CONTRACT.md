# MarketPASS administration system: contract for the screens

Proposed SQL (`supabase/proposed/20270102110000_marketpass_admin_system.sql`) and unmounted server routes (`admin-command-routes.mjs`). Nothing is applied to a hosted database and no route is hosted, so a screen must show "not connected" until both are.

## Transport

- Base path `/api/marketpass/admin/`. Same origin, `Authorization: Bearer <session>`, no query string, `content-type: application/json` on POST. The body carries only the fields listed: an extra or missing field is 422.
- `src/lib/marketpass/adminTransport.ts` has its own path allow-list. The paths below are **not in it yet**.
- Success: `200 {"ok":true,"result":...}`. Refusal: `{"error":"<code>","message":"..."}`.

| HTTP | `error` | Meaning |
| --- | --- | --- |
| 404, no body | none | No or expired session, wrong origin, unknown path, or route host disabled |
| 403 | `forbidden` | The database refused this account or this choice. `message` says which |
| 409 | `stale` | `expectedRevision` is behind. Reload |
| 409 | `not-ready` | A prerequisite record is missing (no open stay, not a decode record, nothing pending) |
| 409 | `duplicate` | Already recorded |
| 422 | `invalid` | Bad shape or value |
| 502 | `unavailable` | Anything else |

`adminTransport.ts` maps every 409 to `stale`. Read `error` to tell the three apart.

Revisions are decimal strings. Reasons are 1 to 256 characters. Evidence, source and rights references are 3 to 256. Digests are 64 lower-case hex characters.

## Who may call what

| Account | Settings routes | `command-center/*` | `review/*` |
| --- | --- | --- | --- |
| Super Admin (`has_role` admin) | every store and group, read and save | yes | no |
| Tenant owner | every store of that tenant, and the group | no | no |
| Group assignee | every store of that tenant, and the group | no | no |
| Store assignee | the assigned stores only; no group | no | no |
| Accepted member with no assignment | nothing | no | no |
| Independent reviewer | nothing | no | yes |

Saving also needs the role `owner`, `admin`, `general_manager`, `gsm` or `manager`. Another role with an assignment reads only. A group is one tenant. The same scope now applies to the existing `image-studio/*` routes, Customer Room settings, the current-season read and the private artwork preview.

## Settings (dealership screens)

`GET settings/scope`
```
{superAdmin, groups:[{tenantId, groupId, name, canRead, canEdit,
  stores:[{storeId, name, status, subscriptionStatus, canEdit}]}]}
```
`canRead` and `canEdit` on a group refer to the group settings. A group with no visible store is omitted.

**Settings document.** Exactly these seven keys. `null` means inherit.

| Key | Values |
| --- | --- |
| `newMode` | `original`, `factory` |
| `usedMode`, `cpoMode` | `original`, `actual-enhanced` |
| `seasonMode` | `year-round`, `automatic` |
| `newEligible`, `usedEligible`, `cpoEligible` | `true`, `false` |

`representative` and `intelligent` are refused (403). Channels are not here: they stay in the Image Studio document.

`GET settings/stores/{storeId}`
```
{tenantId, storeId, storeName, canEdit, saved, revision,
 override: <settings document: this rooftop's own values>,
 settings: {newMode|usedMode|cpoMode|seasonMode:
   {value, source:"rooftop"|"group"|"platform", effective, limitedBy:[...]}},
 eligibility: {new|used|cpo: {eligible, source}},
 platform: {conditions:{new,used,cpo}, delivery},
 rooftopGrants: null | {enabled, usedEnhancement, cpo, preparation, geographic, seasonal},
 history: [{level:"rooftop"|"rooftop-studio", revision, actorId, reason, at, before, after}]}
```
Show `effective` as what happens and `value` as what was chosen. `limitedBy` is empty when they are equal, otherwise any of `platform-off`, `rooftop-off`, `store-not-subscribed`, `condition-not-eligible`, `delivery-closed`, `not-granted`, `representative-never`. `delivery-closed` is normal in this build: `newMode` `factory` is never effective while delivery is locked. `rooftopGrants:null` means Super Admin has not set up the rooftop. `actorId` is null for a change made by no signed-in account. History holds the last 50.

`POST settings/stores/{storeId}` `{expectedRevision, document, reason}` → `{changed, revision}`. `"0"` when `saved` is false. Refused (403) when the platform has closed the condition, or Super Admin has not granted the rooftop what the value needs (`usedMode`/`cpoMode` `actual-enhanced`, `cpoEligible:true`).

`GET settings/groups/{tenantId}`
```
{tenantId, saved, revision, canEdit, document,
 platform:{defaults:{newMode,usedMode,cpoMode,seasonMode}, conditions:{new,used,cpo}},
 history:[{level:"group", revision, actorId, reason, at, before, after}]}
```
`POST settings/groups/{tenantId}` `{expectedRevision, document, reason}` → `{changed, revision}`.

**Image Studio and overrides.** A save in the Image Studio that changes its document sets all four modes as the rooftop's own values, replacing inherited ones. The Image Studio document shows what was last saved there, which can differ from `settings.*.effective`. Eligibility is not touched by a studio save. `limits.newModes`, `usedModes` and `cpoModes` now list only what is eligible, and never `representative` or `intelligent`.

## Super Admin: platform controls

Defaults, channels and conditions: the existing `POST command-center/platform-policy`. A `representative` or `intelligent` default is now refused (403).

`GET command-center/artwork-controls`
```
{policy:{revision, emergencyShutdown, channels, conditions, defaults},
 controls:{revision, enabled, preparation, paidGeneration, delivery, locks:{paidGeneration, delivery}},
 layouts:{new|used|cpo: {recorded, revision, layouts, updatedBy?, updatedAt?}},
 modes:{newMode, usedMode, cpoMode, seasonMode}}
```
`recorded:false` (with `layouts:null`) means no layout record exists. `layouts:[]` is a recorded empty list. Either way nothing is deliverable for that condition.

`POST command-center/layouts` `{condition:"new"|"used"|"cpo", expectedRevision, layouts:[id], reason}` → new revision (number). Identifiers are those of `marketpass-layout-registry-v1.json`.

## Super Admin: dealership access

`GET command-center/scope-assignments`
```
{assignments:[{id, tenantId, userId, scope:"group"|"store", storeId, grantedBy, grantedAt, reason, revokedBy, revokedAt, revokedReason}],
 members:[{tenantId, userId, role, groupWide}]}
```
No names or e-mail addresses are returned. `POST command-center/scope-assign` `{tenantId, userId, scope, storeId (null for group), reason}` → assignment id. `POST command-center/scope-revoke` `{assignmentId, reason}` → `true`, or `false` if already revoked.

## Super Admin: composition approval and revocation

`GET command-center/delivery-candidates` → 1920x1080 MarketPASS composites bound to a composition (newest 500):
```
[{tenantId, storeId, vin, renditionId, compositionSha, objectSha, vehicleSha, backgroundSha, compositionCode, revoked,
  approvals:[{id, layouts, approvedBy, approvedAt, reason, revokedBy, revokedAt, revokedReason}]}]
```
The live approval is the one with `revokedAt:null`. `POST command-center/delivery-approve` `{tenantId, renditionId, compositionSha, objectSha, vehicleSha, backgroundSha, layouts, reason}` → approval id. 409 `duplicate` while one is live: revoke it first. `POST command-center/delivery-revoke` `{approvalId, reason}` → boolean.

An approval here does not publish or activate anything. Artwork review approval, revocation, replacement and rollback are the existing `command-center/artwork-*` routes. A revoked digest is refused by every later approval and intake (403).

## Super Admin: VIN photographs

`GET command-center/photographs`
```
{stays:[{stayId, tenantId, storeId, storeName, vin, condition}],
 photographs:[{id, tenantId, storeId, stayId, vin, sha256, mimeType, byteCount, width, height, sourceRef, rightsEvidenceRef,
   intakeBy, intakeAt, status:"pending"|"approved"|"rejected"|"revoked", eligible,
   decisions:[{decision, decidedBy, decidedAt, evidenceRef}]}]}
```
`POST command-center/photograph-intake` `{stayId, sha256, mimeType:"image/jpeg"|"image/png"|"image/webp", byteCount, width, height, sourceRef, rightsEvidenceRef}` → photograph id. `POST command-center/photograph-revoke` `{photographId, reason (3+ characters)}`.

**No bytes are uploaded or stored by these routes.** The digest, size and dimensions are what the caller states. A screen must not say a file was uploaded. It may compute the SHA-256 of a chosen file in the browser.

## Super Admin: calibration

`GET command-center/calibration`
```
{digests:[{sha256, basis, calibration, width, height, recordedVia, recordedAt, recordedBy:"database"|"person",
   flaggedBy, flaggedAt, flagReason, standing:"verified"|"unverified"|"disagrees",
   verifications:[{verdict, verifiedBy, verifiedAt, evidenceRef, seen:{calibration,width,height}}]}],
 cameras:[{profile, revision, calibration, geometryFingerprint, calibrationFingerprint,
   evidence: null | {status, evidenceRef, evidenceSha256, recordedBy, recordedAt, geometryEditedBy, verifiedBy, verifiedAt}}]}
```
`width` and `height` may be null (not recorded). `evidence:null` means none was submitted.

- `POST command-center/calibration-flag` `{sha256, reason}` → `"calibration"`. It can only mark, never clear.
- `POST command-center/camera-evidence` `{profile, expectedRevision, geometryFingerprint, evidenceRef, evidenceSha256, reason}`.
- `POST command-center/camera-evidence-review` `{profile, expectedRevision, geometryFingerprint, decision:"approved"|"rejected", reason}`. The database requires a certifier who neither edited the geometry nor submitted the evidence.
- `POST command-center/configuration-document` `{document}` → configuration digest.
- `POST command-center/vehicle-decode` `{sourceRecordId}` → decode id. No read lists source records, so no screen can offer this yet.

## Independent reviewer

`GET review/queue` → `{digests:[{sha256, basis, recordedAt}], photographs:[{id, sha256, mimeType, intakeAt}]}`. The recorded answers (calibration, size, VIN) are withheld on purpose: do not fill them in from another read.

- `POST review/digest-verification` `{sha256, calibration, width, height (both numbers or both null), evidenceRef}` → `"agrees"`|`"disagrees"`. A disagreement blocks that digest for good: confirm before sending. 403 when the reviewer recorded the thing being verified.
- `POST review/photograph-decision` `{photographId, decision:"approved"|"rejected", vinSeen (17 characters or null), evidenceRef}`. Approving needs the exact VIN read from the photograph.

No route serves the image bytes to a reviewer. That is still to be built.

## Super Admin: history and cost

`GET command-center/approval-history` → newest 500:
```
[{at, kind:"artwork"|"delivery-approval"|"vehicle-photograph"|"digest-verification"|"camera-evidence"|"generation-authorization",
  action, subject, tenantId, actorId, note}]
```
`tenantId` and `note` may be null.

`GET command-center/generation-history`
```
{asOf, control:{mode, emergencyStop}, jobsByState, jobCount,
 jobs:[{id, oem, provider, model, state, attempt, createdAt, lastError, resultSha256, authorizationId,
        estimateCents, reservedCents, actualCents, providerCharge: null|{cents, chargeId, recordedAt},
        events:[{kind, actor, at}]}],                                  // newest 200
 authorizations:[{id, status, oems, maxJobs, usedJobs, maxTotalCents, reservedCents, settledCents, createdAt, expiresAt, reason,
                  approval: null|{mode, approvedBy, approvedAt}}],
 budgets:[{periodStart, capCents, reservedCents, settledCents, frozen}],
 rooftopMediaBudgets:[{tenantId, storeId, periodStart, capCents, reservedCents, settledCents, enabled, frozen}],
 perRooftopGenerationCost:{recorded:false, reason}}
```
Not recorded, never zero:

| Field | Meaning |
| --- | --- |
| `actualCents:null` | Job not settled |
| `providerCharge:null` | No provider charge recorded |
| `approval:null` | No approval record |
| `budgets:[]`, `rooftopMediaBudgets:[]` | No budget exists; show no total |
| `perRooftopGenerationCost.recorded:false` | The generation queue has no rooftop, so no cost per dealership exists |

`estimateCents` is an estimate and must be labelled as one. Do not add up `actualCents` with nulls counted as zero.

Readiness counts per rooftop stay on the existing `command-center/rooftops` and `diagnostics` reads.
