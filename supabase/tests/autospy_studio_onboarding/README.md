# Studio onboarding database contract

Run only against a disposable local/CI PostgreSQL database named
autospy_studio_onboarding_test, connected as postgres. The fixture refuses other
database names or owner identities. It creates test roles and a minimal has_role
helper; these are not production installation files.

Run from the repository root, using the normal PostgreSQL connection environment
provided by the test runner:

~~~sh
createdb autospy_studio_onboarding_test
psql -X -v ON_ERROR_STOP=1 -d autospy_studio_onboarding_test -f supabase/tests/autospy_studio_onboarding/foundation.sql
psql -X -v ON_ERROR_STOP=1 -d autospy_studio_onboarding_test -f supabase/migrations/20261211200000_autospy_studio.sql
psql -X -v ON_ERROR_STOP=1 -d autospy_studio_onboarding_test -f supabase/proposed/autospy_studio_onboarding.sql
psql -X -v ON_ERROR_STOP=1 -d autospy_studio_onboarding_test -f supabase/proposed/autospy_studio_onboarding.sql
psql -X -v ON_ERROR_STOP=1 -d autospy_studio_onboarding_test -f supabase/tests/autospy_studio_onboarding/contract.sql
TEST_DB=autospy_studio_onboarding_test node supabase/tests/autospy_studio_onboarding/concurrency.mjs
~~~

The contract executes the admitted RPCs as service_role with BYPASSRLS, while
proving that direct PII-table access and owner-only purge remain denied.
Anonymous/authenticated browser roles cannot execute the private RPCs. The
contract transaction rolls back its synthetic records and assertion helpers.

Concurrency uses four real psql sessions and observes actual lock waits through
pg_stat_activity. It covers identical command replay, revocation during a link
lock, expiry during a link lock, and two different commands competing for the
twentieth request slot. It uses real database time and actual RPC outcomes.

No provider, hosted project, real contact, email, tenant, entitlement, inventory
feed or schedule is involved. Passing these tests establishes the proposed
database boundary; hosted installation and dealership verification have separate
acceptance requirements.
