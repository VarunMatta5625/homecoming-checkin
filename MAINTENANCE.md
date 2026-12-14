# Maintenance

Everything someone needs to keep this project alive, fix it, or shut it down. How it works is in [ARCHITECTURE.md](ARCHITECTURE.md); the scripts used around it are in [tools/](tools/README.md); the database files are in [supabase/README.md](supabase/README.md).

Written 14 Dec 2026, when the project was archived. **The Bengaluru event (5 Dec) is over. The Hyderabad event runs on its own after the archive: the app and database keep running, and nobody is working on the code.**

## What is running, and what it costs

| Piece | State | Notes |
| --- | --- | --- |
| **Vercel** project `homecoming-checkin` | Live, deploys from `main` | Production variables `VITE_HUB_URL`, `VITE_HUB_KEY`, `VITE_CAMPUSES`. Preview builds of other branches always fail (no variables); expected. The address is baked into every WhatsApp pass link already sent: **never change the production domain** |
| **Supabase hub project** | Live, **Pro plan (billed)** | Google sign-in and the three schemas `vskp`, `blr`, `hyd`. Everything real is here |
| Three old campus Supabase projects | **Paused** | The way back to the four-project layout. A paused project can be resumed for about a year, then it is gone. They hold the pre-7-Dec data only |
| **Google Cloud** OAuth client | Live | The hub's Google sign-in. The consent screen must stay **published** (in Testing only listed test users can sign in) |
| **Gmail API** credentials (pass emails) | Local only | In a git-ignored `.env` on the maintainer's Mac. Pasted in a chat on 29 Nov and **not confirmed rotated**: revoke them (below) |
| **Google Sheet** copies (VSKP, HYD) | Live | Apps Script `scripts/sheet_copy.gs` reads `sheet.copy()` once a minute as `sheet_reader_<campus>` and writes a backup sheet. The BLR sheet is no longer maintained |
| GitHub Actions | CI only | Lint, typecheck, tests, builds, the `setup_all.sql` check, the database harness, a secret scan. No scheduled jobs: **the keep-alive and backup workflows were never built** |

If billing stops, the hub project is paused and **nobody can sign in** (scans already on phones keep saving and send later).

## Where the private things are (not in this repository)

Nothing below is in git, on purpose. They exist on the maintainer's Mac, in the folder the project was built in (`application/_local/`, `.env.local`, `test-passes/`, `supabase/campus.local/`, `scripts/people.local.json`):

- Gmail credentials, the staff list per campus, the guest and alumni files (real people: names, mobiles, emails), pass lists with QR tokens, test pass PDFs, database dumps from the 6 Dec consolidation, the pass-sender sent log (`tools/mailer/data/` when it was run).
- The Supabase database passwords were never written down anywhere; they are in the maintainer's password manager.
- **Never commit any of it.** `scripts/check_no_secrets.sh` runs in CI and fails on key and connection-string patterns; it cannot see personal data, so be careful with CSV, XLSX and JSON files.

## Run, test, build

```
npm ci
npm run dev              # http://localhost:5173, demo data unless VITE_* variables are set
npm run dev:phone        # HTTPS on the LAN, for the iPhone camera
npm test                 # Vitest
npm run typecheck && npm run lint
npm run build            # static output in dist/ (see vercel.json for the SPA rewrite and headers)
supabase/test/harness.sh # database checks on a throwaway Postgres; needs Docker running
scripts/build_setup_all.sh --check   # setup_all.sql must match the migrations
```

Android phone over adb: `adb -s <ip:port> reverse tcp:5173 tcp:5173`, then open `http://localhost:5173` in Chrome (localhost counts as a secure context, so the camera works).

## Making a fix after the archive

The repository is **archived (read-only)**. To change anything: unarchive it (Settings, Danger zone), make the fix on a branch, open a pull request, wait for CI, merge, archive again.

- **Every deployment is a new app version** (the commit hash is part of it) and every phone shows an "Update available" banner. Phones apply it only on tap and only when nothing is waiting to sync. Avoid merging during an event. `vercel.json` has an `ignoreCommand` so a commit that touches only docs, tools or the database folder does not trigger a deployment; a change to `src/`, `public/`, `index.html`, `package*.json` or `vite.config.ts` does.
- A database change needs a new migration **and** the same change applied by hand to each live campus schema (below), in the right order relative to the app: see the notes at the top of each migration.
- Run `scripts/build_setup_all.sh` after adding a migration and commit the result; CI fails otherwise.
- Tests must pass before changing sync, derived state or row-level security (`npm test`, `supabase/test/harness.sh`).

### Running SQL on the shared project

- Always name the schema: `select * from vskp.event_settings;`, or `set search_path = vskp, extensions;` first.
- **Never run** on the hub: `supabase/setup_all.sql`, `reset_all.sql`, `probe_campus.sql`, the single-project "Reset test activity" block, or `tools/migration/11-load-hub.sh --reload` (it reloads the schemas from the 6 Dec dumps and would destroy everything since).
- A migration written for one project per campus has to be adapted before it runs on a schema: functions need `set search_path = <campus>, extensions`, and references need the schema. `tools/migration/4-transform.sql` shows the transformation; `tools/siblings/hub-*.sql` is a worked example (migration 32 for the shared project). There is no script that applies one migration to all three schemas.
- **`blr` is the real Bengaluru event record. Do not run tests, resets or imports on it.**

## Event runbook (what was done for each campus)

1. **Settings** per campus (`event_settings`: date, venue, schools, batch-year range; `counters`: desks per stage). BLR has `security_step` and `verification_step` on; VSKP and HYD off.
2. **Staff**: Account, Users, "Add many people from a list" (up to 500). A `dev` is listed at every campus.
3. **Guests**: export from the registration platform, then `node tools/guests/convert.mjs "<export.csv>"` (checks mobiles, batch years, schools; writes a ready file and a needs-fixing file). Then in the app: Account, Admin, **Import guests**, mode **Add** (never **Replace** once passes have been emailed). Download the pass list.
   - **Excel trap:** a mobile typed as `91-98xxxxxxxx` becomes a negative number when a CSV is saved from Excel, and the wrong number passes every check. Before importing, look for mobiles starting with `-`, containing `E+` or `#ERROR!`, and prefer a CSV straight from the platform, never opened in a spreadsheet.
4. **Pass emails**: `tools/mailer/app.mjs` (see tools/README). It uploads the registrations and the pass list, builds an import file of **new people only**, and sends each pass once, keeping a sent log. Gmail personal accounts cap at about 500 a day; use a Workspace mailbox for more.
5. **Alumni directory** (optional): `tools/alumni/` builds the CSV from a spreadsheet; it is imported in the Table Editor (`supabase/README.md`, "Load the alumni directory"). Never `restart identity` on the table.
6. **Rehearsal**, then **wipe the rehearsal data** (it must happen while `is_live` is false): the "Reset test activity" SQL in `supabase/README.md`, adapted per schema and run on `vskp` or `hyd` only (`tools/migration/reset-vskp.sql` is the version used), then Admin, Audit log, Clear. Sign every test phone out and in: phones keep their local copy until they do.
7. **Go live**: `update <campus>.event_settings set is_live = true;` on the morning. After that, Replace imports, audit clears and resets are refused.
8. **Phones**: install the PWA, sign in online once, wait for the roster download, pick a counter. Tell volunteers which stage and desk they are.

## Known issues and accepted risks

- **GitHub Actions would not start on 14 Dec 2026** (every run, on every branch, ended in `startup_failure` with no jobs, including an untouched copy of `main`). It is probably an account or billing limit on the private repository, not a workflow error. The archive commit was verified by hand instead: `supabase/test/harness.sh` passed locally, `npm test` passed except `statsShot.test.ts`, which needs the `modern-screenshot` package installed, and `scripts/check_no_secrets.sh` passed. Check Settings, Actions and the account's billing before relying on CI again.

Open when the project was archived (none blocked an event):

- **Lens-switch black screen** (Android Chrome): seen once on a OnePlus, never reproduced. A defensive fix is on branch `lens-switch-fix` (not merged on purpose; merge only if the bug returns).
- **Real-phone checks never done:** camera scan decode on a real phone with the final build, add to home screen, airplane-mode scan then sync, the Stats share picture on an iPhone, WhatsApp pass links (opening the chat), the sibling steppers, and the refresh-all pill.
- **Content-Security-Policy is report-only** (`vercel.json`). Switch the header name to `Content-Security-Policy` only after a phone camera check.
- **Refused changes are invisible:** a "Sync failed · n" pill caused by refused undos ("Already undone") cannot be seen or cleared in the app; they were removed by hand from the `outbox` store of the `gh26` IndexedDB once.
- **Signed-out phones keep retrying:** sync keeps calling the server while the session is expired (about 1,560 "permission denied" errors on 5 Dec from a few devices). Harmless; proposed fix: stop data calls while signed out (`src/lib/sync.ts`).
- Found 2 Dec, not fixed: `findPossibleDuplicate` (`src/lib/actions.ts`) matches removed guests; the Stats Review count follows the Year/School filter but the Needs-review list does not; removed guests can still be opened from `/guest/:id`.
- Wording: "Guests" means parties on some screens and people on others; "walk-in" and "on-spot" name the same thing.
- Cleanup ideas: duplicate constants `REGISTER_MAX_KIDS` / `MAX_PARENTS` / `DOOR_LIMITS.volunteer`, magic numbers in Register and Add to party, unused icons in `sprite.ts`.
- Siblings and parents are not stored on the guest record or in the import file, and the Google Sheet copy does not show siblings.
- The Hyderabad campus badge (`public/logos/campus-HYD.png`) was never added; HYD shows none.
- Not built: arrival-goal percentage on the Stats goal card, keep-alive and backup workflows, a Realtime subscription, invitations sent from inside the app, a dev page listing users of all campuses.
- Accepted: a volunteer's undo window uses the phone's clock; re-sign-in checks only the stored campus; "one account, one device" is client-side; Stats are computed on each phone from its own copy of the roster (fine for a few thousand guests); an admin can lower their own role (the last active admin is protected).

## Decommissioning checklist (when the last event is over)

Do these in order. Real people's contact details are in every item marked (data).

1. **Export what you want to keep** from each schema (the final guest list with check-in times, the audit log) to an encrypted place off GitHub. (data)
2. **Revoke the Gmail credentials** (the client secret and refresh token pasted on 29 Nov, and any in the old session transcript): Google Cloud Console, the `homecoming-mail` project, delete the client; and remove the app's access at myaccount.google.com/permissions.
3. **Turn on or confirm 2FA** on Supabase, GitHub, Google and Vercel (it was deferred during the project and not confirmed since).
4. Delete or downgrade the **Supabase hub project** (stops billing; deletes all data). (data) Delete the three paused projects. (data)
5. Delete the **Vercel project** (the URL stops working; old WhatsApp pass links die with it).
6. Delete the Google **OAuth client** and project, and the **Apps Script** sheet copies and their `sheet_reader` password. (data)
7. Delete local copies: `application/_local/guests`, `alumni`, `migration/backups`, `build`, `loads`, `mailer/data`, `test-passes/`, the Downloads folder exports, and Claude's session transcripts under `~/.claude/projects/`, which contain pasted secrets. (data)

## Timeline (for context)

Repository created 22 Nov 2026; QA pass and multi-campus refactor 26 to 30 Nov; hub sign-in and stages 29 Nov; invitation sender 3 Dec; Bengaluru event 5 Dec; one shared Supabase project 7 Dec; alumni directory 4 to 10 Dec; siblings and camera fixes 11 Dec; VSKP event 12 Dec; archived 14 Dec 2026. The full pull-request list is on GitHub (40 PRs).
