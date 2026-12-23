\set ON_ERROR_STOP 1
-- helper
create or replace function pg_temp.claim(t uuid, vin text, via text default 'sister_app', rid uuid default null, rep uuid default null, roof uuid default null, confirm boolean default false)
returns text language sql as $$ select decision || coalesce(':' || claim_id::text, '') from public.instant_vin_claim_decode(t, vin, via, rid, rep, roof, confirm) $$;
create or replace function pg_temp.expect(got text, want text, label text) returns void language plpgsql as $$
begin if got is distinct from want then raise exception 'FAIL %: got % want %', label, got, want; end if; raise notice 'ok  %', label; end $$;
\set T1 '''11111111-1111-1111-1111-111111111111'''
\set T2 '''22222222-2222-2222-2222-222222222222'''
\set R1 '''aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'''
\set V1 '''5N1DL1FS7TC000017'''
\set V2 '''JN1BJ1CW0LW000029'''
-- 1. global authorization off (as 0093 ships)
select pg_temp.expect(split_part(pg_temp.claim(:T1, :V1),':',1), 'not_authorized', 'global off refuses');
update instant_vin_authorization set enabled = true, daily_pull_cap = 3, updated_by = 'test';
-- 2. tenant not on the allowlist
select pg_temp.expect(split_part(pg_temp.claim(:T1, :V1),':',1), 'tenant_not_authorized', 'tenant without allowlist row refuses');
insert into instant_vin_tenant_authorization (tenant_id, enabled, monthly_cap, daily_cap, per_employee_daily_cap, autofilm_enabled, autofilm_rooftop_id, updated_by)
values (:T1, true, 50, 10, 2, false, :R1, 'test');
-- 2a. T1's one store must be on too
\set S1 '''51111111-1111-1111-1111-111111111111'''
\set S2A '''5222222a-2222-2222-2222-222222222222'''
\set S2B '''5222222b-2222-2222-2222-222222222222'''
select pg_temp.expect(split_part(pg_temp.claim(:T1, :V1, 'member'),':',1), 'store_not_enabled', 'an enabled tenant whose one store has no row refuses');
insert into instant_vin_store_authorization (store_id, tenant_id, enabled, autofilm_enabled, updated_by) values (:S1, :T1, true, true, 'test');
-- 2b. AutoFilm is off for the rooftop until it is switched on
select pg_temp.expect(split_part(pg_temp.claim(:T1, :V1, 'sister_app', null, null, :R1),':',1), 'sister_app_not_enabled', 'AutoFilm not switched on for the rooftop refuses');
update instant_vin_tenant_authorization set autofilm_enabled = true where tenant_id = :T1;
-- 3. rooftop binding on the sister path
select pg_temp.expect(split_part(pg_temp.claim(:T1, :V1, 'sister_app', null, null, 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'),':',1), 'rooftop_mismatch', 'wrong AutoFilm rooftop refuses');
select pg_temp.expect(split_part(pg_temp.claim(:T1, :V1, 'sister_app', null, null, null),':',1), 'rooftop_mismatch', 'missing AutoFilm rooftop refuses');
-- 4. authorized, then in flight, then settle, then recently decoded
select pg_temp.expect(split_part(pg_temp.claim(:T1, :V1, 'sister_app', null, null, :R1),':',1), 'authorized', 'first claim authorized');
select pg_temp.expect(split_part(pg_temp.claim(:T1, :V1, 'sister_app', null, null, :R1),':',1), 'in_flight', 'second concurrent claim is in_flight');
select pg_temp.expect(public.instant_vin_settle_claim((select max(id) from instant_vin_claims where decision='authorized'), 'succeeded', 200, 900, null)::text, 'true', 'settles once');
select pg_temp.expect(public.instant_vin_settle_claim((select max(id) from instant_vin_claims where decision='authorized'), 'uncertain', null, null, null)::text, 'false', 'never re-settles');
select pg_temp.expect(split_part(pg_temp.claim(:T1, :V1, 'sister_app', null, null, :R1),':',1), 'recently_decoded', 'reuse window refuses a repurchase');
select pg_temp.expect(split_part(pg_temp.claim(:T1, :V1, 'sister_app', null, null, :R1, true),':',1), 'authorized', 'explicit confirm buys again');
select public.instant_vin_settle_claim((select max(id) from instant_vin_claims where decision='authorized'), 'uncertain', null, 4500, null);
select pg_temp.expect(split_part(pg_temp.claim(:T1, :V1, 'sister_app', null, null, :R1),':',1), 'charge_uncertain', 'uncertain charge is never retried blindly');
-- 5. tenant isolation: T2 never sees T1's claims, and is not allowlisted
select pg_temp.expect(split_part(pg_temp.claim(:T2, :V1, 'member'),':',1), 'tenant_not_authorized', 'other tenant refused');
-- 6. idempotency on request id
select pg_temp.expect(split_part(pg_temp.claim(:T1, :V2, 'sister_app', 'cccccccc-cccc-cccc-cccc-cccccccccccc', null, :R1),':',1), 'authorized', 'request id first use');
select pg_temp.expect(pg_temp.claim(:T1, :V2, 'sister_app', 'cccccccc-cccc-cccc-cccc-cccccccccccc', null, :R1), 'in_flight', 'same request id never buys twice');
select pg_temp.expect(pg_temp.claim(:T2, :V2, 'member', 'cccccccc-cccc-cccc-cccc-cccccccccccc'), 'invalid_request', 'request id cannot cross tenants');
-- 7. daily global cap: 3 authorized so far (V1 x2, V2 x1)
select public.instant_vin_settle_claim((select max(id) from instant_vin_claims where vin=:V2 and decision='authorized'), 'succeeded', 200, 800, null);
select pg_temp.expect(split_part(pg_temp.claim(:T1, '1HGCM82633A004352', 'sister_app', null, null, :R1),':',1), 'daily_cap', 'daily global cap holds');
-- 8. not_sent (the shared gate refused before sending) does not count
update instant_vin_authorization set daily_pull_cap = 4;
select pg_temp.expect(split_part(pg_temp.claim(:T1, '1HGCM82633A004352', 'sister_app', null, null, :R1),':',1), 'authorized', 'fourth slot');
select public.instant_vin_settle_claim((select max(id) from instant_vin_claims where decision='authorized'), 'not_sent', null, null, null);
select pg_temp.expect(split_part(pg_temp.claim(:T1, '1HGCM82633A004352', 'sister_app', null, null, :R1),':',1), 'authorized', 'not_sent frees the slot');
select public.instant_vin_settle_claim((select max(id) from instant_vin_claims where decision='authorized'), 'succeeded', 200, 700, null);
-- 9. per-employee daily cap = 2
update instant_vin_authorization set daily_pull_cap = 50;
select pg_temp.expect(split_part(pg_temp.claim(:T1, '2T1BURHE0JC000001', 'sister_app', null, 'dddddddd-dddd-dddd-dddd-dddddddddddd', :R1),':',1), 'authorized', 'employee 1st');
select public.instant_vin_settle_claim((select max(id) from instant_vin_claims where decision='authorized'), 'succeeded', 200, 700, null);
select pg_temp.expect(split_part(pg_temp.claim(:T1, '2T1BURHE0JC000002', 'sister_app', null, 'dddddddd-dddd-dddd-dddd-dddddddddddd', :R1),':',1), 'authorized', 'employee 2nd');
select public.instant_vin_settle_claim((select max(id) from instant_vin_claims where decision='authorized'), 'succeeded', 200, 700, null);
select pg_temp.expect(split_part(pg_temp.claim(:T1, '2T1BURHE0JC000003', 'sister_app', null, 'dddddddd-dddd-dddd-dddd-dddddddddddd', :R1),':',1), 'employee_daily_cap', 'employee 3rd refused');
-- 10. stale pending becomes uncertain
update instant_vin_authorization set pending_timeout_seconds = 5;
select pg_temp.claim(:T1, '3VWFE21C04M000001', 'sister_app', null, null, :R1);
update instant_vin_claims set at = now() - interval '1 minute' where vin = '3VWFE21C04M000001';
select pg_temp.expect(split_part(pg_temp.claim(:T1, '3VWFE21C04M000001', 'sister_app', null, null, :R1),':',1), 'charge_uncertain', 'abandoned pending is a possible charge');
-- 11. tenant monthly cap via the LEAST of tenant and global per-tenant caps
update instant_vin_tenant_authorization set monthly_cap = 7 where tenant_id = :T1;
select pg_temp.expect(split_part(pg_temp.claim(:T1, '4T1B11HK5JU000001', 'sister_app', null, null, :R1),':',1), 'tenant_monthly_cap', 'tenant monthly cap holds');
-- 12. legacy live pulls count toward the month (and the day: the daily cap is lifted here to see the month)
update instant_vin_tenant_authorization set monthly_cap = 100 where tenant_id = :T1;
update instant_vin_authorization set daily_pull_cap = 1000;
insert into instant_vin_pulls (tenant_id, vin, requested_via) select :T1, '5YJ3E1EA7JF000001', 'sister_app' from generate_series(1, 95);
select pg_temp.expect(split_part(pg_temp.claim(:T1, '4T1B11HK5JU000001', 'sister_app', null, null, :R1),':',1), 'monthly_cap', 'legacy pulls count toward the global month');
-- 13. constraints and invalid input
do $$ begin update instant_vin_authorization set per_tenant_monthly_cap = 500; raise exception 'FAIL per-tenant cap above global accepted'; exception when check_violation then raise notice 'ok  per-tenant cap cannot exceed global'; end $$;
select pg_temp.expect(pg_temp.claim(:T1, :V1, null), 'invalid_request', 'NULL via refused');
select pg_temp.expect(pg_temp.claim(:T1, 'IOQ00000000000000'), 'invalid_request', 'bad VIN refused');
-- 14. audit trail and summary
select pg_temp.expect((select count(*) > 0 from instant_vin_authorization_audit where changed_by = 'test')::text, 'true', 'authorization changes are audited');
select jsonb_pretty(public.instant_vin_admin_summary(30) - 'authorization' - 'tenants');
-- 15. grants: anon/authenticated cannot execute or read
select pg_temp.expect(has_function_privilege('authenticated', 'public.instant_vin_claim_decode(uuid,text,text,uuid,uuid,uuid,boolean,uuid)', 'execute')::text, 'false', 'authenticated cannot claim');
select pg_temp.expect(has_table_privilege('anon', 'public.instant_vin_claims', 'select')::text, 'false', 'anon cannot read claims');
-- 16. a repeated request_id answers what its first claim settled as, never an endless in_flight
update instant_vin_authorization set daily_pull_cap = 1000, monthly_pull_cap = 1000, per_tenant_monthly_cap = 1000;
update instant_vin_tenant_authorization set monthly_cap = 1000, daily_cap = 1000, per_employee_daily_cap = 0 where tenant_id = :T1;
\set Q1 '''cccccccc-0000-4000-8000-000000000001'''
\set Q2 '''cccccccc-0000-4000-8000-000000000002'''
\set Q3 '''cccccccc-0000-4000-8000-000000000003'''
\set Q4 '''cccccccc-0000-4000-8000-000000000004'''
select pg_temp.expect(split_part(pg_temp.claim(:T1, '1HGCM82633A000011', 'sister_app', :Q1, null, :R1),':',1), 'authorized', 'request id: first claim authorized');
select pg_temp.expect(split_part(pg_temp.claim(:T1, '1HGCM82633A000011', 'sister_app', :Q1, null, :R1),':',1), 'in_flight', 'request id: repeat while pending is in_flight');
select public.instant_vin_settle_claim((select id from instant_vin_claims where request_id = :Q1), 'succeeded', 200, 700, null);
select pg_temp.expect(split_part(pg_temp.claim(:T1, '1HGCM82633A000011', 'sister_app', :Q1, null, :R1),':',1), 'recently_decoded', 'request id: repeat after success is recently_decoded');
select pg_temp.expect(split_part(pg_temp.claim(:T1, '1HGCM82633A000012', 'sister_app', :Q2, null, :R1),':',1), 'authorized', 'request id 2 authorized');
select public.instant_vin_settle_claim((select id from instant_vin_claims where request_id = :Q2), 'error', 500, 300, null);
select pg_temp.expect(split_part(pg_temp.claim(:T1, '1HGCM82633A000012', 'sister_app', :Q2, null, :R1),':',1), 'duplicate_request', 'request id: repeat after an error is duplicate_request');
select pg_temp.expect(split_part(pg_temp.claim(:T1, '1HGCM82633A000013', 'sister_app', :Q3, null, :R1),':',1), 'authorized', 'request id 3 authorized');
update instant_vin_claims set at = now() - interval '10 minutes' where request_id = :Q3;
select pg_temp.expect(split_part(pg_temp.claim(:T1, '1HGCM82633A000013', 'sister_app', :Q3, null, :R1),':',1), 'charge_uncertain', 'request id: repeat after a stale pending is charge_uncertain');
select pg_temp.expect(split_part(pg_temp.claim(:T1, '1HGCM82633A000014', 'sister_app', :Q4, null, :R1),':',1), 'authorized', 'request id 4 authorized');
select public.instant_vin_settle_claim((select id from instant_vin_claims where request_id = :Q4), 'uncertain', null, null, null);
select pg_temp.expect(split_part(pg_temp.claim(:T1, '1HGCM82633A000014', 'sister_app', :Q4, null, :R1),':',1), 'charge_uncertain', 'request id: repeat after uncertain is charge_uncertain');
-- 17. stores: a tenant with two active stores buys only for a named store that is on, within its own cap
create or replace function pg_temp.sclaim(t uuid, vin text, st uuid) returns text language sql as $$
  select decision from public.instant_vin_claim_decode(t, vin, 'member', null, null, null, false, st) $$;
insert into instant_vin_tenant_authorization (tenant_id, enabled, monthly_cap, daily_cap, updated_by) values (:T2, true, 100, 100, 'test');
select pg_temp.expect(pg_temp.sclaim(:T2, '1HGCM82633A000021', null), 'store_required', 'two active stores: the claim must name one');
select pg_temp.expect(pg_temp.sclaim(:T2, '1HGCM82633A000022', :S2A), 'store_not_enabled', 'a store with no row refuses');
select pg_temp.expect(pg_temp.sclaim(:T2, '1HGCM82633A000023', :S1), 'store_not_in_tenant', 'another tenant''s store refuses');
insert into instant_vin_store_authorization (store_id, tenant_id, enabled, monthly_cap, updated_by) values (:S2A, :T2, true, 1, 'test');
select pg_temp.expect(pg_temp.sclaim(:T2, '1HGCM82633A000024', :S2A), 'authorized', 'the store that is on buys');
select pg_temp.expect((select store_id::text from instant_vin_claims where vin = '1HGCM82633A000024' and decision = 'authorized'), '5222222a-2222-2222-2222-222222222222', 'the claim records its store');
select pg_temp.expect(pg_temp.sclaim(:T2, '1HGCM82633A000025', :S2A), 'store_monthly_cap', 'the store''s own monthly cap holds');
select pg_temp.expect(pg_temp.sclaim(:T2, '1HGCM82633A000026', :S2B), 'store_not_enabled', 'the other store stays off');
do $$ begin insert into instant_vin_store_authorization (store_id, tenant_id, enabled, updated_by) values ('51111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222', true, 'test') on conflict (store_id) do update set tenant_id = excluded.tenant_id; raise exception 'FAIL a store row moved to another tenant'; exception when check_violation then raise notice 'ok  a store row cannot name another tenant''s store'; end $$;
insert into instant_vin_store_authorization (store_id, tenant_id, enabled, updated_by) values (:S2B, :T2, false, 'test');
