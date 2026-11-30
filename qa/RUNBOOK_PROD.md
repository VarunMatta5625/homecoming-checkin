# Production runbook: migrations 17, 18, 19, hub settings and the app deploy

Nothing in this file has been run against any hosted project. Everything below was tested in Docker only.
No real project names, emails or keys are written here (the repo is public). Use your own dashboard.

## Where things run

| Tag | Where | How |
|-----|-------|-----|
| **[Terminal]** | Your Mac, in the repo folder `home is cmg/application` | Terminal app |
| **[Hub SQL]** | Supabase dashboard of the hub project (the one that does Google sign-in), left menu **SQL Editor** | Browser that is signed in to Supabase |
| **[Campus SQL]** | Supabase dashboard of one campus project (VSKP, BLR or HYD), **SQL Editor**. Repeat for each campus | Some campuses may only open in Brave. Use whichever browser has that login |
| **[Hub dashboard]** | Same hub project, **Authentication** menu (not the SQL editor) | Browser |
| **[Vercel]** | Vercel dashboard, or git (merge and push) | You do this, never the assistant |
| **[Phone]** | A real phone with the installed app | Real camera |

How to run a SQL file in the editor: open a new query tab, paste the whole file, press **Run**. Each migration is its own run, in number order.
Shortcut on a Mac: `pbcopy < path/to/file.sql` in the terminal puts the file on the clipboard, then paste in the editor.

## Step 0. Find out the current state (read-only, changes nothing)

**0.1 [Terminal]** Make sure you are on the right branch and the files are current:

```
cd "/Users/varunmatta/Downloads/home is cmg/application"
git status
git log --oneline -3
```

Expect branch `qa/extensive`, clean tree.

**0.2 [Hub SQL]** Who exists on the hub and how they signed up:

```
pbcopy < qa/prod/probe_hub.sql
```

Paste and Run. Two results come back.
- Result 1: user counts per provider. You want every user on `google`.
- Result 2: every user whose provider is not `google`. After migration 18 those people cannot sign in. For each one decide: they are not needed (delete them in Authentication, Users), or they are a real staff member (ask them to sign in with Google; a new Google sign-in creates a separate hub user, and the old email-provider user can then be deleted).

Write down the answer. Do not go past step 2 until Result 2 is empty or you accept who gets locked out.

**0.3 [Campus SQL], once per campus** Which migrations are already applied:

```
pbcopy < qa/prod/probe_campus.sql
```

Paste and Run. One row comes back with `m14_done` to `m19_done`, plus `event_is_live`, `hub_issuer`, active staff, guests and scans.

How to read it:
- `m14_done`, `m15_done`, `m16_done` must be `true`. If any is `false`, stop for that campus. Those are older migrations from `main`: apply the missing ones first, in number order, from `supabase/migrations/`, before 17.
- `m17_done`, `m18_done`, `m19_done` are expected `false` today. Any that is already `true` is skipped later.
- `hub_issuer` must look like `https://<your-hub>.supabase.co/auth/v1` and be the same on all campuses. Empty means nobody can sign in at that campus (not caused by this work).
- `event_is_live`: the migrations are safe while live (they replace functions in one step). Still, pick a quiet moment and not mid-peak.

Paste the three result rows back to the assistant if you want a second pair of eyes before step 2.

## Step 1. Hub settings [Hub dashboard]

Dashboard labels move around a little; the names below are what to look for.

1. **Authentication, Sign In / Providers**: turn **Email** off. Google stays on.
2. If Email cannot be fully turned off, at minimum turn **Secure email change** on (in the Email provider settings) and turn **Confirm email** on.
3. **Authentication, URL Configuration**: Site URL and Redirect URLs list only your production app address (plus the preview address if you test on one). Remove anything else, especially wildcard entries you do not recognise.
4. Do not touch anything under Third-Party Auth on the campus projects. That is what lets campuses trust hub tokens and stays as is.

Check: open the app in a private window, tap Sign in, and confirm the Google account chooser still appears.

## Step 2. Migration 17, per campus [Campus SQL]

Skip a campus if `m17_done` was `true`.

```
pbcopy < supabase/migrations/20261122000017_hardening.sql
```

Paste and Run. If the editor warns about a "destructive operation" it is the `drop function if exists admin_set_gate_count`; that function was replaced earlier by `admin_set_counter_count` and the live app does not call it. Confirm.

What it does: `party_state` becomes SELECT-only for signed-in users, `push_batch` refuses more than 200 items per call (the app sends 50), the old gate-count function is dropped.

Check: run `qa/prod/probe_campus.sql` again. `m17_done` is now `true`.

## Step 3. Migration 18, per campus [Campus SQL]

Only after step 0.2 is settled. Skip a campus if `m18_done` was `true`.

```
pbcopy < supabase/migrations/20261122000018_whoami_provider.sql
```

Paste and Run.

What it does: `whoami()` now accepts only hub accounts created through Google. This closes the sign-up-with-someone-else's-email takeover.

Check:
1. `qa/prod/probe_campus.sql`: `m18_done` is `true`.
2. [Phone or browser] Sign in at the live app with a real listed Google account on that campus. It must still reach the app.
3. Sign in with a Google account that is not on the list. It must still say "not on the list" and show no data.

If check 2 fails for a real person, see Rollback below, then look at that person's provider in the hub (`probe_hub.sql`).

## Step 4. Deploy the app [Vercel]

You do this. The assistant does not push or deploy.

1. Push branch `qa/extensive` (Vercel builds a preview from it) or merge to `main` when you are happy.
2. **Test the preview on a real phone before production**, because the new `Content-Security-Policy` in `vercel.json` could not be tested with a camera:
   - Sign in, open Scan, allow the camera, scan one QR code. It must read.
   - Add the app to the home screen and open it from there.
   - Turn on airplane mode, do a check-in, turn airplane mode off, and confirm it syncs.
   - Open the browser console on a laptop on the same preview and look for lines starting "Refused to ..." (CSP violations).
3. If scanning fails because of the policy, the usual fix is in `vercel.json` (`worker-src` or `media-src`). Report the exact console line and it will be adjusted. Do not promote that deploy to production until scanning works.
4. Promote or merge to production.

## Step 5. Migration 19, per campus [Campus SQL]

Only after the new app is live (step 4). Skip a campus if `m19_done` was `true`.

```
pbcopy < supabase/migrations/20261122000019_input_guards.sql
```

Paste and Run. It is a longer file; run it in one go.

What it does: a null guest list is refused (with replace on it used to retire every guest), `device_heartbeat` survives a phone with a very wrong clock and keeps 20 device rows per person, `update_party` and on-spot registration refuse names outside 2 to 200 characters and a badly formed email.

The new app already enforces the same limits in its forms, which is why this goes after the deploy: an older phone could otherwise show a pass the server then refuses.

Check: `qa/prod/probe_campus.sql` again. `m19_done` is `true`.

## Step 6. Final checks

**6.1 [Campus SQL], each campus** Run `qa/prod/probe_campus.sql`. Every `m14_done` to `m19_done` must be `true`, and `hub_issuer`, staff, guests and scans must look the same as in step 0.3 (scans only grow).

**6.2 [Phone]** On one campus at a time, as an admin:
- Sign in, scan or search a guest, check them in, undo it within two minutes.
- Open Stats, Users, Activity and Admin. No error banners.
- Stage counts match what you expect (entry total equals the sum of alumnus, spouse and kids).

**6.3 [Hub SQL]** Run `qa/prod/probe_hub.sql` once more. Result 2 must still be empty (nobody new signed up with a non-Google provider).

## Rollback

Each migration only replaces functions or grants, nothing is deleted, so rolling back means putting the old function back. Get the old text from git, it is not in the dashboard.

- **18 (people locked out of a campus):** in [Campus SQL] run the `create or replace function whoami()` block from migration 15. From the repo: `git show main:supabase/migrations/20261122000015_hub_login.sql`, copy from the line `create or replace function whoami()` to the final `end $$;`. That restores the old check, which is open to the email-signup takeover, so use it only as a stop-gap while you fix the person's provider.
- **17:** old `push_batch` is in `20261122000003_rpc.sql`; old `admin_set_gate_count` is in `20261122000014_stages_composition.sql` (near the end). Extra rights on `party_state` are not needed by the app. Prefer fixing forward.
- **19:** previous definitions, take the whole `create or replace function` for each: `admin_import_guests` from `20261122000007_guest_import.sql`, `device_heartbeat` from `20261122000008_undo_and_heartbeat.sql`, `update_party` from `20261122000014_stages_composition.sql`, `_push_party` from `20261122000003_rpc.sql`. Prefer fixing forward.
- **App:** in Vercel, promote the previous production deployment (Deployments, the older one, Promote). Migrations 17 to 19 are safe with the old app.

## Order in one line

0 probes, hub clean-up and settings (1), migration 17 on all campuses, migration 18 on all campuses, deploy and phone test (4), migration 19 on all campuses, final probes (6).
