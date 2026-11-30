# Supabase setup

Database for the check-in app: schema, row-level security and the RPCs the app calls.

## Files

| File | What it does |
| --- | --- |
| `migrations/20261122000001_schema.sql` | Tables, the append-only event log, and the `party_state` view |
| `migrations/20261122000002_security.sql` | Role helpers, audit triggers, last-admin guard, RLS, grants |
| `migrations/20261122000003_rpc.sql` | `whoami`, `get_snapshot`, `push_batch`, `device_heartbeat`, staff and admin RPCs |
| `migrations/20261122000004_update_party_lock.sql` | Makes `update_party` take the same lock as `push_batch` (existing projects: run just this file) |
| `migrations/20261122000005_lock_down.sql` | Signed-out users can run no functions; contacts and `parties.notes` readable only through audited functions; a void must target a plain scan of the same guest (existing projects: run just this file) |
| `migrations/20261122000006_signup_hook.sql` | `hook_before_user_created`: only emails on the `staff_users` list can create an account. Needs one dashboard step, see below (existing projects: run just this file) |
| `migrations/20261122000007_guest_import.sql` | `admin_import_guests` (load a whole guest list in one go, Add or Replace) and `admin_export_passes` (pass codes and contacts, audited). Admin only (existing projects: run just this file) |
| `migrations/20261122000008_undo_and_heartbeat.sql` | A volunteer's undo is refused if dated before its scan, and an undo from a different phone than the scan is judged by the server's clock; `device_heartbeat` rows are keyed on device and user so one user can't overwrite another's (existing projects: run just this file; the app works with or without it) |
| `migrations/20261122000009_checkin_only.sql` | The app no longer serves dinner. `party_state` loses its dinner columns and entitlement is the party size, the server refuses any event that is not an entry check-in, and the dinner counters are switched off. Nothing is deleted. Apply only when the check-in-only app is deployed (see below) |
| `migrations/20261122000010_flush_checkins.sql` | `admin_flush_preview` and `admin_flush_checkins`: an admin undoes every live check-in in one go (one void each; the log stays append-only) and can remove on-spot guests too. Only adds two functions, so it is safe to apply at any time, including while the earlier app is deployed |
| `migrations/20261122000011_delete_user.sql` | `admin_delete_user`: delete a switched-off person for good, only when no scan, registration, review or edit names them. `admin_list_users` also reports `canDelete`. A switched-off or removed account now gets "Your account is switched off or removed" from every sync call, which the app uses to sign that phone out. Safe to apply at any time |
| `migrations/20261122000012_review_gates_devices.sql` | `resolve_review` now clears the duplicate flag (staff, reason required, same lock as `push_batch`, so phones pull it like any party change), `admin_set_gate_count` (admin sets 1 to 20 gate desks; extra desks are switched off, never deleted) and `admin_list_devices` (admin: phones that reported in, with the person's name). Safe to apply at any time: the earlier app calls none of them |
| `migrations/20261122000013_audit_feed.sql` | The admin audit log: `audit_feed` is replaced by a paged, classified feed of audit rows plus check-ins, undos and resets, with no mobile numbers or raw rows, bulk imports collapsed to one line. `admin_clear_audit_log` starts the log afresh from now (stores `event_settings.audit_since`; deletes nothing; refused once `is_live`). Safe to apply at any time: neither app called the old `audit_feed` |
| `migrations/20261122000017_hardening.sql` | party_state is SELECT-only for signed-in users, `push_batch` refuses more than 200 items per call, `admin_set_gate_count` is dropped (use `admin_set_counter_count('gate', n)`). Safe to apply at any time: the current app calls none of the removed pieces |
| `migrations/20261122000018_whoami_provider.sql` | `whoami()` accepts only hub accounts created through Google (server-set `app_metadata.provider`), not the user-writable `user_metadata.email_verified`. Closes finding 9. Safe to apply at any time: the app only offers Google sign-in |
| `migrations/20261122000019_input_guards.sql` | A null guest list is refused (it used to slip past the check, and with replace on it retired every guest); heartbeat survives a phone with a very wrong clock, cuts long text, ignores negative counts and keeps 20 device rows per person; `update_party` refuses a blank or over-long name. Safe to apply at any time |

| `runbook_sign_everyone_out.sql` | One-off SQL for the cutover: switch everyone off except one admin, with a saved restore statement. Not a migration |
| `seed_admin.sql` | Your first admin (edit the email first) |
| `seed_dev.sql` | Fake test accounts and 120 fake parties. Testing only |
| `test/` | Docker harness that applies everything to a throwaway Postgres and runs 185 acceptance checks |

When you add a function, end its migration with `revoke execute on function ... from public, anon;` and grant it to `authenticated` by name. Postgres lets everyone run a new function by default; the checks fail if one is open to the signed-out role.

## Moving an existing project to check-in only

Migrations 1 to 8 work with both the earlier app (entry and dinner) and the check-in-only app. **Migration 9 does not**: the server then refuses dinner scans. Migrations 10 to 13 only add things and are safe at any time.

Instead of syncing every phone first, sign everyone out. The order:

1. In the SQL editor, run `runbook_sign_everyone_out.sql` (it switches everyone off except one admin and gives you a statement to restore them). Switched-off accounts can no longer sync, so no dinner scan can reach the server after this.
2. Run migrations `…09` to `…13` (each in its own run, in order).
3. Merge `refactor/checkin-only` to `main`. Vercel deploys the check-in-only app.
4. Sign in as the admin that stayed on and check scan, Stats, Users and the new Admin screens.
5. When phones are to be set up (11 Dec), switch people back on: run the restore statement from step 1, or use Account, Users and roles.

What phones do meanwhile: a phone on the check-in-only app signs itself out (with scans it never sent it asks first, and those scans are lost: they can't be sent any more). A phone still on the earlier app shows "Please sign in again", and signing in says "not on the list". Its update banner waits until nothing is pending, so a phone with stuck dinner scans may need "Sign out anyway" once.

Migration 9 deletes nothing, so old dinner scans stay in the log. It is not reversible by a script: to go back, restore `party_state` and `_push_event` from migrations 1 and 8.

## Turn on the sign-up hook

Running migration 6 only creates the function. In the dashboard open Authentication, Hooks, add the **Before User Created** hook, choose the Postgres function `hook_before_user_created`, and save. From then on a Google account that is not on the list gets "You're not on the list yet" and no account is created under Authentication, Users. People who already signed in are not affected. To undo it, remove the hook in the same place.

## Set up a hosted project

1. Create a project at supabase.com. Pick the region closest to the venue (this project uses Sydney, `ap-southeast-2`). Save the database password somewhere safe.
2. Open **SQL editor**. Run the migration files in filename order, each in its own run (or run `setup_all.sql` once on a new project). After adding a migration, run `scripts/build_setup_all.sh` to rebuild `setup_all.sql`; CI fails if you forget.
3. Run `seed_dev.sql` for fake data and test accounts. (For a real event, run `seed_admin.sql` instead, and load the real guest list from the app: Account, Admin, Import guests. The app gives you a CSV template and a PDF guide. No script and no service-role key is needed.)
4. Sign-in is Google only (Authentication, Sign In / Providers, Google; setup is in `CONTEXT.md`). Add your first admin with `seed_admin.sql` (edit the email first), or add people later from the app (Admin, Users). `seed_dev.sql` also adds fake `@homecoming.test` rows; they cannot sign in, and the cleanup SQL in `CONTEXT.md` removes them.
5. **Project Settings, API**: copy the **Project URL** and the **anon public** key into `.env.local` at the project root. Never copy the `service_role` key into the app.

```
VITE_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR-ANON-KEY
```

## How sign-in maps to roles

The Google sign-in (Supabase Auth) only proves who someone is. `whoami()` matches their verified email to `staff_users`, links the two on first login, and returns the role. An email that is not on the list gets nothing back, and row-level security hides all data from them. Add people later from the app (Admin, Users) or with `admin_set_user`.

## Reset test activity

Scans are append-only, so a normal delete is refused. To wipe test scans and on-spot guests between dry runs, run this in the SQL editor (it refuses once the event is live):

```sql
do $$ begin
  if (select is_live from event_settings) then raise exception 'Event is live: refusing to reset'; end if;
  alter table scan_events disable trigger scan_events_no_update;
  delete from scan_events;
  alter table scan_events enable trigger scan_events_no_update;
  delete from review_resolutions;
  delete from party_contacts where party_id in (select id from parties where source = 'onspot');
  delete from parties where source = 'onspot';
  delete from device_status;
end $$;
```

Phones keep their local copy until they sign out and back in, so sign out (and back in) on each test phone afterwards.

## Run the database tests

```
supabase/test/harness.sh
```

Needs Docker running. It starts a temporary Postgres, applies the migrations and seed, and runs the checks as real roles. The last line should read `ALL CHECKS PASSED`.

## Not built yet

`stats_summary`, `stats_breakdown` and `review_queue` (the app derives those locally for now) and the Realtime subscription.