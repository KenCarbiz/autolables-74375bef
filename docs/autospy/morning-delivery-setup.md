# Morning report email: Resend setup and simulation

Nothing here sends email. Delivery stays off until Ken approves it.

## What Resend has today (read on 31 Dec 2026)

One sending domain, `send.autofilm.io`, verified, sending on, region us-east-1, open and click tracking on. `autolabels.io` is **not** a Resend domain. The deliver job's default sender is `AutoLabels <reports@autolabels.io>`, so with no other setting every send would be rejected.

## Settings the deliver job needs (AutoLabels Supabase edge secrets)

| Setting | Value | Notes |
| --- | --- | --- |
| `RESEND_API_KEY` | a sending-only key | Ken creates it in Resend and enters it in Lovable. Never paste it in chat. |
| `AUTOSPY_DIGEST_FROM` | `AutoLabels <reports@send.autofilm.io>` | Or verify `autolabels.io` in Resend first (DNS change, Ken's call). |
| `AUTOSPY_DELIVERY_ENABLED` | `true` only at go-live | The job does nothing while unset. |
| `AUTOSPY_RELEASE_ENABLED` | already required | Plus the global release control and no tenant stop. |

Recipients are AutoSpy staff with a tenant membership and an allowed role. Today the Hartford outbox holds `kenc@hartecars.com` only. Joe and the sales managers need accounts on the Harte tenant before they can receive it.

## Simulation

`scripts/autospy-simulate-morning-delivery.ts` builds the exact Resend request for a stored report, with the recipient masked and no key, and writes it to disk:

```
bun scripts/autospy-simulate-morning-delivery.ts <report.json> <out-dir> [recipient]
```

The 21 Dec Hartford report simulates as "AutoSpy 2026-12-21: competitors not checked". The body lists the five dealers and says that collection is paused by the MarketCheck launch control and no request was sent.

## Go-live check (after approval)

1. Set the three secrets above.
2. Run the deliver job once by hand for one queued row and read the Resend log for that message (status `delivered`).
3. Confirm the outbox row is `sent` with its idempotency key, and that a second run sends nothing.
