# Store scope: owner decisions

`supabase/proposed/20270102120000_marketpass_store_scope.sql` stops a manager of one rooftop acting on a sister rooftop. It is proposed SQL, tested on a scratch database. It does not depend on the native delivery migrations and they do not depend on it.

## Decisions it builds in

The owner confirms or changes each before it is applied.

1. **Only a tenant `owner` is group-wide without an assignment.** Every other dealership role, `admin` and `general_manager` included, needs a store or group assignment.
2. **Applying it assigns nobody.** Every non-owner manager loses MarketPASS dealership settings access, read and save, until Super Admin assigns them. That includes the manager of a single-store dealer.
3. **Only Super Admin assigns and revokes.** A dealership owner cannot.
4. **An assignment is never deleted or edited.** It can be revoked once, and then the record stays. The rollback is refused from the first assignment on.

## What is true in production today

Read from production on 2 January 2027, read-only: MarketPASS media is entirely off and empty. Platform control has `enabled`, `delivery`, `preparation` and `paid_generation` all false. There are no enabled rooftops, media objects, renditions, delivery versions, placement grants, AutoFilm rooftop mappings, composition bindings, dealer studio settings rows or media preference rows. The three camera profiles are all `pending-spec`.

No admin route or screen is hosted, and no application code calls these functions, so no dealership person uses them. The database functions themselves are executable by any signed-in account, which is why the sister-store gap is closed now and not when a screen arrives. Assignments have no screen either: until one exists, Super Admin calls `mp_admin_assign_scope` with their own signed-in session.

## Admin readiness findings still open

They are recorded in `supabase/tests/marketpass_native_delivery/40_admin_readiness.sql`, or named here, and not fixed in this release. Native delivery ships switched off.

| Finding | Why it is safe to ship without the fix |
| --- | --- |
| Super Admin's default modes are inherited by no rooftop, and there is no dealer-group settings level. The `group` scope is about who may act, not about settings. | A rooftop with no saved preference resolves to original photographs and no channel. Missing inheritance can only leave a rooftop closed. |
| A condition Super Admin closed still resolves in the older effective read. | Native delivery also asks the layout read, which returns nothing for a closed condition. |
| A representative choice saved before the actual-photography guard still resolves in the older effective read. | Native delivery's registry read returns nothing for such artwork, and production holds no preference rows. |
| The correction to the v1 exchange's authorization deadline. | It is a shared contract to be agreed with AutoFILM. This release leaves v1 unchanged, and native delivery has its own deadline rule. |
| No hosted admin route or screen. | Nothing can be turned on by accident from a screen that does not exist, and delivery is off for the platform and every rooftop. |

## Before the larger administration system is applied

That proposal (`marketpass_admin_system`, on another branch) carries this same store scope as its first section. Its rollback drops the assignments table and restores the un-narrowed functions, which would reopen the gap this migration closes. Its file number also collides with the runtime role migration. Both have to be reconciled before it is applied. This migration's rollback refuses while that system is applied on top.
