# Cron secret move and rotation (owner-run)

Status on 31 Dec 2026: 17 scheduled jobs send one shared `x-cron-secret` as plain text in their `cron.job` command (issue #59). Nothing here has been run.

Files:

- `supabase/manual/cron_secret_to_vault.sql` moves the value into Vault and rewrites every job to read it at run time through `public.cron_secret_header()`. It never prints the value, refuses if jobs use more than one value, and refuses if any job is left.
- `supabase/manual/cron_secret_verify.sql` is read-only. It checks each of the 17 jobs, any other job with a literal, the edge responses by status since a time, and failed runs.

## Steps

1. **Move.** In the Lovable Cloud SQL editor, run `cron_secret_to_vault.sql`. Expected readback: `plaintext_jobs 0`, `vault_jobs 17`, `secret_present true`.
2. **Verify the move.** Run `cron_secret_verify.sql`. Every one of the 17 rows must show `present true`, `reads_vault true` and `plaintext false`, and the second query must return no rows.
3. **Watch one cycle.** Wait for the 5- and 10-minute jobs (`passport-lead-escalation-every-5-min`, `passport-delivery-flush`, `files-inventory-worker`) to fire, then run the verify file again with the time of step 1 in place of `1970-01-01` in parts 2 and 3. Expect no 401 in part 2 and no failed runs in part 3. The secret value has not changed yet, so a 401 here means a rewrite was wrong: stop and report.
4. **Rotate.** The old value sat in plain text, so replace it:
   1. In the Lovable editor, set the edge secret `CRON_SECRET` to a new random value (48+ characters).
   2. Straight after, run `SELECT vault.update_secret((SELECT id FROM vault.secrets WHERE name = 'cron_secret'), '<the same new value>');`
   Note the time. A job that fires between 4.1 and 4.2 gets one 401 and runs again on its next tick.
5. **Verify the rotation.** After 15 minutes, run the verify file with the time of 4.2 in parts 2 and 3. Expect no 401 and no failed runs. Jobs that fire once a day are confirmed on their next run; recheck part 2 the next morning.

## Rollback

If step 3 shows 401s, the old value is still valid, so put the affected job commands back from the `cron.job` history the migration printed (job ids only), or rerun step 1 after fixing the cause. After step 4, rollback means setting both places back to the same value; never leave them different.

## Not covered

- `marketcheck-launch-dispatch` (job 37, inactive) and the jobs with no literal secret are unchanged.
- The bearer JWT in these commands is the public anon key, not a secret. It is left as is.
