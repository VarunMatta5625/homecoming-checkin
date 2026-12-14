# Supabase setup

Database for the check-in app: schema, row-level security and the RPCs the app calls.

> This file describes the **one project per campus** layout that the migrations are written for, which is also what the tests build. Production at the end ran **one project with a schema per campus** (`vskp`, `blr`, `hyd`); how that differs, and the scripts that built it, are in `ARCHITECTURE.md` and `tools/migration/`. The SQL in this folder must not be pasted into that shared project as it is.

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
| `migrations/20261122000014_stages_composition.sql` | Stages and who came: scans record alumnus, spouse and kids; each stage is capped by the one before (Security only where a campus has it, then Event check-in, then Dinner); `event_settings` gains the campus code, venue, schools and `security_step`; `get_settings`, `admin_raise_party`, `admin_set_counter_count`. Replaces migration 9's rules, works whether or not 9 ran. Apply with the matching app |
| `migrations/20261122000015_hub_login.sql` | Sign-in through the hub project: `event_settings.hub_issuer`, and `whoami()` accepts only a token issued by the hub. The link from `staff_users` to the project's own `auth.users` is dropped. Safe at any time |
| `migrations/20261122000016_import_users.sql` | `admin_import_users`: add or update many people in one all-or-nothing, audited call. Safe at any time |
| `migrations/20261122000017_hardening.sql` | party_state is SELECT-only for signed-in users, `push_batch` refuses more than 200 items per call, `admin_set_gate_count` is dropped (use `admin_set_counter_count('gate', n)`). Safe to apply at any time: the current app calls none of the removed pieces |
| `migrations/20261122000018_whoami_provider.sql` | `whoami()` accepts only hub accounts created through Google (server-set `app_metadata.provider`), not the user-writable `user_metadata.email_verified`. Closes finding 9. Safe to apply at any time: the app only offers Google sign-in |
| `migrations/20261122000019_input_guards.sql` | A null guest list is refused (it used to slip past the check, and with replace on it retired every guest); heartbeat survives a phone with a very wrong clock, cuts long text, ignores negative counts and keeps 20 device rows per person; `update_party` refuses a blank or over-long name. Safe to apply at any time |
| `migrations/20261122000020_event_settings_pass_prefix.sql` | The pass prefix (default `GH26`) becomes a setting next to the event name and the batch years: the pass-code generator reads it and `get_settings` returns it. Safe at any time; the app falls back to `GH26` until it has the setting |
| `migrations/20261122000021_parents_door_override.sql` | Parents (a fourth kind, never on the guest list) and kids and parents added at the door: at a campus's first stage a volunteer or staff member can count up to 3 kids (or the registered number, if higher) and 2 parents, with a reason kept on the scan; an admin up to 50 of each with none. `party_state` gains parents per stage. Apply before the app that sends parents; safe on a live project |
| `migrations/20261122000022_parents_registration.sql` | Parents on the guest list: `parties.parents` (0 to 2) counts in the party size, the guest list file takes a Parents column and the on-spot form a Parents stepper; a parent registered on the list needs no reason at the door. On-spot guests are held to 3 kids and 2 parents on the server. The audit feed now says who came on each check-in. Apply after 21, before the app that sends parents on a registration |
| `migrations/20261122000023_staff_stats_only.sql` | A staff account only looks at Stats. `push_batch` refuses a staff account (no scans, undos or on-spot registrations), and `get_party_contact`, `update_party` and `resolve_review` now need an admin. Volunteers, admins and devs are unchanged. Replaces functions only, safe at any time; apply it before the app that hides the other screens from staff |
| `migrations/20261122000024_spouse_at_door.sql` | A spouse can be added at the door: at a campus's first stage one spouse may be counted above the guest list, like kids and parents (everyone but an admin gives a reason). Replaces one function, safe at any time; apply it before the app that shows the spouse stepper to a guest with no spouse |
| `migrations/20261122000025_add_to_party_parents.sql` | "Add to party" can add parents as well as spouses and kids. `admin_raise_party` is replaced (it now takes spouses, parents and kids), and `parties.parents` may go up to 10 (the guest list and on-spot form still hold 0 to 2). Apply it just before the app update: the old Add to party sheet gets an error until the app is updated |
| `migrations/20261122000026_guest_details.sql` | Notes about a guest, collected at Event check-in: location, organisation, designation and a note, all optional. New table `party_details` (no direct access), a new `push_batch` item type `details` so it works offline, `get_party_details` for admins, and the pass list export gains four columns. A save only overwrites the fields it fills in. Replaces `push_batch` and `admin_export_passes`; safe at any time, apply it before the app that shows the details step |
| `migrations/20261122000027_sheet_copy.sql` | The Google Sheet copy: a `sheet` schema with `sheet.copy()` and a login-only role `sheet_reader` that can run it and read nothing else; `scripts/sheet_copy.gs` (Google Apps Script) calls it once a minute and writes the guest list with check-in progress to a sheet, as a backup if the database is down. The QR token is left out. Give the role its password in a separate statement that is never committed. Safe at any time |
| `migrations/20261122000029_verification_stage.sql` | A Verification stage before Security, switched on for BLR only (`event_settings.verification_step`): it is capped by the registered party, takes the additions at the door, and Security cannot count more than it did. Two `VER-` counters. A phone on an older app has its Security scans of unverified guests refused. (There is no migration 28: the number was skipped.) |
| `migrations/20261122000030_alumni.sql` | The campus alumni directory (27 is the sheet copy). New table `alumni` (no direct access), `get_alumni` (every active staff member: this campus's people and those with no campus), `search_alumni` (online, every campus; both give the last 4 digits of the mobile only and no email), `get_alumni_contact` (admin, audited). Replaces `audit_feed`. Safe at any time. Load the list afterwards: "Load the alumni directory" |
| `migrations/20261122000031_audit_clear_where.sql` | `admin_clear_audit_log` gets the `where id` that hosted Supabase insists on (the version in migration 13 failed there with "UPDATE requires a WHERE clause"). Written after the fix was applied by hand on 4 Dec 2026; safe to run again |
| `migrations/20261122000032_siblings.sql` | Siblings, a fifth kind counted at the door like parents and never on the guest list: `scan_events.n_siblings`, up to 3 for a volunteer or staff member and 50 for an admin or dev at the first stage, with a reason above the list. Later stages are capped by the stage before. Replaces `_stage_totals` (it now returns siblings too), `_push_event` and `party_state` (sibling columns at the end), and adds siblings to `get_snapshot` and `audit_feed` in place. Apply it before the app that sends siblings. (31 is kept for the audit-log clear fix.) |
| `probe_campus.sql` | Read-only. Run it in a campus project's SQL editor to see which migrations (14 to 32) are applied, plus guest, scan and staff counts. Changes nothing |
| `seed_admin.sql` | Your first admin (edit the email first) |
| `seed_dev.sql` | Fake test accounts and 120 fake parties. Testing only |
| `test/` | Docker harness that applies everything to a throwaway Postgres and runs the acceptance checks (over 270) |

When you add a function, end its migration with `revoke execute on function ... from public, anon;` and grant it to `authenticated` by name. Postgres lets everyone run a new function by default; the checks fail if one is open to the signed-out role.

## Moving an existing project forward

Run each missing migration in its own paste, in filename order (open the file, copy all, paste into the project's SQL editor, Run). Migrations 10 to 13, 15 to 18 and 20 only add or replace functions, so they are safe at any time. Migrations 21 and 22 add columns and replace the check-in rules: apply them before the app that counts parents. Migration 9 refuses dinner scans and migration 14 changes the event log, so apply those two only with the matching app deployed.

1. Run `probe_campus.sql` in the project. The `m14_done` to `m26_done` columns say which are already there.
2. Apply the missing ones in order, then run the probe again: every column you applied reads `true`.
3. Migration 18 makes `whoami()` accept only hub accounts created through Google. Before it, check the hub (Authentication, Users) has no Email-provider users you still need.
4. Migration 19 refuses guest names outside 2 to 200 characters and a badly formed email. Apply it after the app that enforces the same limits in its forms is live.

## Turn on the sign-up hook

Running migration 6 only creates the function. In the dashboard open Authentication, Hooks, add the **Before User Created** hook, choose the Postgres function `hook_before_user_created`, and save. From then on a Google account that is not on the list gets "You're not on the list yet" and no account is created under Authentication, Users. People who already signed in are not affected. To undo it, remove the hook in the same place.

## Set up a hosted project

1. Create a project at supabase.com. Pick the region closest to the venue (the production hub ran in Tokyo; any region works). Save the database password somewhere safe.
2. Open **SQL editor**. Run the migration files in filename order, each in its own run (or run `setup_all.sql` once on a new project). After adding a migration, run `scripts/build_setup_all.sh` to rebuild `setup_all.sql`; CI fails if you forget.
3. Run `seed_dev.sql` for fake data and test accounts. (For a real event, run `seed_admin.sql` instead, and load the real guest list from the app: Account, Admin, Import guests. The app gives you a CSV template and a PDF guide. No script and no service-role key is needed.)
4. Sign-in is Google only (Authentication, Sign In / Providers, Google; setup is in `MAINTENANCE.md`). Add your first admin with `seed_admin.sql` (edit the email first), or add people later from the app (Admin, Users). `seed_dev.sql` also adds fake `@homecoming.test` rows; they cannot sign in, and `tools/` has no cleanup for them, so delete them from `staff_users` by hand.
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

## Load the alumni directory

Real personal data: keep the files off this repository (the maker script and its output live in `tools/alumni/`, which holds the scripts but never the data).

Every campus project gets the same file with everyone in it.

1. Apply migration 30 to the campus project.
2. Make the file. Columns: `regd,name,campus,batch_year,school,course,department,mobile,email` (campus `VSKP`, `BLR`, `HYD` or blank; mobile as digits only).
3. Dashboard, Table Editor, `alumni`, Insert, Import data from CSV. Check the row count: `select count(*) from alumni;`
4. To load a newer list, first run `truncate alumni;`, then import again. Never add `restart identity`: phones keep the old ids for up to 24 hours, and a reused id would open another person's contact details.

Load or reload while nobody is using the app: a phone that downloads during an import keeps the part it got for 24 hours.

Phones download the list in the background and keep it for 24 hours, so a changed list reaches a phone within a day (sooner after signing out and in).

## Run the database tests

```
supabase/test/harness.sh
```

Needs Docker running. It starts a temporary Postgres, applies the migrations and seed, and runs the checks as real roles. The last line should read `ALL CHECKS PASSED`.

## Not built yet

`stats_summary`, `stats_breakdown` and `review_queue` (the app derives those locally for now) and the Realtime subscription.