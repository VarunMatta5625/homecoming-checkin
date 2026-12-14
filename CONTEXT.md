# Homecoming 2026 check-in: project context

Last updated 4 Dec 2026. This is the single place to start when picking the project up again: what the system is, how it is put together, how it runs in production, what was decided, and what is still open. The pitch and screenshots are in `README.md`; the module-by-module tour is in `docs/CODE_WALKTHROUGH.md` (parts of it predate the hub and stages work, see Open items).

## One Supabase project (since 7 Dec 2026)

Production uses a single Supabase project for sign-in and all campuses, with one schema per campus (`vskp`, `blr`, `hyd`),
selected by `schema` in `VITE_CAMPUSES`. Where this file says "campus project", read "campus schema". The old campus
projects are paused. SQL in `supabase/` written for a project per campus must not be run on the shared project as it is.
State and steps are in `_local/migration/PLAN.md` (kept off GitHub).

## What this is

A mobile-first, offline-first PWA for the GITAM Homecoming 2026 alumni event at three campuses: Bengaluru (BLR, 5 Dec 2026), Visakhapatnam (VSKP) and Hyderabad (HYD), both 12 Dec 2026. Volunteers scan a guest's QR code at each stage of the visit, register on-spot guests and see their own activity. Staff see stats, a needs-review queue and can correct records. Admins manage who can sign in, import the guest list and read the audit log. Primary devices are phones (iPhone and Android) on venue Wi-Fi or mobile data that drops in and out, so every action works offline and syncs later.

Deployment: Vercel serves the static build; Supabase (Postgres, Auth, RPCs) is the only backend. There are no servers of our own.

## Architecture

- **Three campus Supabase projects plus one hub project.** Each campus project holds its own guests, scans and staff list (same schema, same migrations). The hub holds nothing but logins.
- **Sign-in.** Everyone signs in with Google at the hub (Google only; the hub's Email provider is off). The hub issues a signed token. Each campus project trusts the hub's token (Supabase Third-Party Auth) and `whoami()` answers "is this email on my staff list, and with what role?". The phone asks every campus once; the one that says yes decides the campus and role. A `dev` is listed at every campus and picks one. A campus that answers with an error is a set-up problem and is reported as such, never as "not on the list".
- **Roles:** `volunteer` < `staff` < `admin` < `dev`. A dev can act across campuses; anyone else belongs to one campus.
- **One app, one Vercel deployment.** Which campus a phone works with is chosen at sign-in and kept in the phone's saved state.
- **Single-project mode** (`VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`, no hub) still works for local development and for a one-campus setup; production uses the hub.

## Stack

- Vite 8, React 19, TypeScript 7, react-router-dom 7. No React StrictMode: sheets own browser-history entries and must not mount twice.
- Dexie (IndexedDB): `parties`, `events`, `outbox`. A write puts the event and its outbox row in one transaction. Events are append-only; undo is a `void` event.
- `@supabase/supabase-js` for auth and RPCs, `qr-scanner` for the camera, `qrcode` for passes.
- vite-plugin-pwa (`registerType: 'prompt'`): an update banner appears only when nothing is waiting to sync and installs only on tap.
- Inter is self-hosted so Android does not fall back to another font and it works offline.

## Run, test, deploy

```
npm install
npm run dev              # http://localhost:5173 (demo data unless the env variables below are set)
npm run dev:phone        # HTTPS on the LAN, for the iPhone camera
npm test                 # vitest, 296 tests
npm run typecheck        # tsc -b
npm run build            # static output in dist/ (SPA rewrite and headers in vercel.json)
supabase/test/harness.sh # database acceptance checks, over 270, on a throwaway Postgres (needs Docker)
scripts/build_setup_all.sh --check   # supabase/setup_all.sql must match the migrations
```

CI (`.github/workflows/ci.yml`) runs lint, typecheck, tests and a build, then the setup_all check and the database harness.

**Modes** (decided in `src/lib/config.ts`):
- **Hub (production):** `VITE_HUB_URL`, `VITE_HUB_KEY` and `VITE_CAMPUSES`, a JSON list of `{ "code", "name", "url", "key" }` for each campus. All values are public (project URLs and publishable keys). Never put a `service_role` key anywhere in the app.
- **One project:** `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
- **Demo:** none of the above, or `VITE_DEMO=true`. Built-in fake roster of 480 parties, demo sign-in chips, demo tools in the Account sheet.
- A production build fails when neither the hub variables nor the one-project pair are present, so a missing variable can never ship the fake demo roster. The variables are baked in at build time: change them, then redeploy.

Android phone over adb: `adb -s <ip:port> reverse tcp:5173 tcp:5173`, then open `http://localhost:5173` in Chrome (localhost counts as a secure context, so the camera works).

## Code map (`src/`)

- `screens/`: Scan, Search, Register, Activity, GuestDetail, Stats (with StatsCharts, StatsFilter), Review, Admin (Users), Import, Audit, Devices, Counters, Flush, SignIn, Setup, AccessRemoved, Privacy.
- `components/`: ui.tsx (design-system primitives), ResultFlow (one sheet for every scan result), AccountSheet, layout (TopRow, Banners, TabBar, re-sign-in), UndoSheet, CorrectionSheet, AddToPartySheet, ReviewSheet, ActionToast.
- `lib/`: state.ts (`partyState`, mirrors the SQL view), stage.ts (stage order, caps, undo order), actions.ts (all writes, each check-and-write in one local transaction), sync.ts (push the outbox, pull changes, heartbeat), counters.ts, campus.ts, prefs.ts and store.ts (saved phone state, validated on load, follows other tabs), search.ts, guestImport.ts, userImport.ts, authError.ts, db.ts (Dexie and `finishWipe`), layers.ts (history-backed sheets), config.ts.
- `backend/`: `types.ts` (the seam), `supabase.ts` (live), `demoBackend.ts` and `demo.ts` (demo), `index.ts` (picks one).
- `styles/`: tokens.css (from the design system), gh.css (components), app.css (layout), stats.css.

## Stages and the rules

- Stages in order: Verification (BLR only, `campus.verificationStep`, migration 29), Security (BLR only, `campus.securityStep`), Event check-in (counter kind `gate`, stage `entry`), Dinner. Dinner is a check-in into the dinner arena; nothing is served.
- Who came is recorded by kind: alumnus (exactly 1), spouse (count), kids (count), parents (count). Every stage records its own.
- A stage can count, per kind, at most what the stage before counted; the first stage is capped by the registered party. Any stage may take people in parts and later, and fewer than the stage before.
- On-spot registration checks the party in at Event check-in. At a campus with Verification or Security (BLR) it records no check-in; the first stage is done separately.
- Verification can be on only where Security is (database constraint). The campus's first stage takes registrations and the additions at the door. To switch Verification off: `update event_settings set verification_step = false; update counters set active = false where kind = 'verification';`. Phones follow on their next settings refresh (on reload, otherwise within ten minutes).
- A phone on a build without a stage has its scans at the next stage refused by the server, so update every phone when a stage is switched on.
- Only an admin can raise the registered party (`admin_raise_party`, reason required, audited), at the first stage.
- An undo is refused while the next stage still counts those people. A volunteer can undo only their own scan from the same phone within 60 s (the server allows 120 s); staff and admins can undo any.
- The phone checks all of this against its local copy before writing; the server re-checks every scan in `push_batch` with the same rules. A scan the server refuses stays in the list with the reason and stops counting on the phone.
- `partyState` (TypeScript) and the `party_state` view (SQL) must agree; a randomised comparison of both was run during QA.

## Offline and sync

- Scans are never blocked because the server is unreachable. They are saved on the phone, queued in the outbox, and sent in batches of 50 (the server accepts at most 200 per call).
- Phones push right after saving and pull changes every 15 s, when the app returns to the foreground and when the network comes back. Nothing is pushed to phones. Realtime is not built.
- A guest cleared at the previous stage on a phone that has not synced yet shows as blocked until it syncs.
- Sign-out never wipes unsynced data without an explicit confirmation.

## Database (`supabase/`)

- Migrations in `supabase/migrations/` run up to 29; there is no 28, and 27 (the Google Sheet copy) is not on `main` yet (table in `supabase/README.md`). `setup_all.sql` is all of them concatenated, for a new empty project, and CI fails if it is stale. Per campus: `supabase/campus/<campus>.sql` (settings and fake data; the real guest list is loaded from the app).
- All writes go through SECURITY DEFINER RPCs; tables have read-only row-level security. The roster on every phone holds only the last 4 digits of a mobile number; full mobile and email live in `party_contacts` (staff and up, each lookup audited).
- Signed-out users can run no function. New functions end their migration with a `revoke ... from public, anon` and a grant to `authenticated`.
- Acceptance checks (`supabase/test/checks.sql`) run as real roles: unlisted and inactive users get nothing, volunteers cannot reach staff or admin data, replayed batches create no duplicates, undo and cap rules, last-admin guard, append-only events, audit entries, hub token handling.
- `supabase/probe_campus.sql` is a read-only query that shows which migrations a live campus project has.

## Production setup (as of 4 Dec 2026)

- **Vercel:** one project, deployed from `main`. Production variables: `VITE_HUB_URL`, `VITE_HUB_KEY`, `VITE_CAMPUSES`. Preview variables are set for branch `dev` only, so previews of other branches always fail to build; that is expected.
- **Merging to `main` during an event:** every merge, documentation included, builds a new app version and shows phones the update banner.
- **Hub project:** Google provider on, Email provider off, Site URL and Redirect URLs list only the production address (plus `http://localhost:5173` for development). Add a preview address only while testing on it.
- **Campus projects:** `event_settings.hub_issuer` is the hub's auth address; Third-Party Auth trusts the hub; migrations 1 to 26 applied on VSKP, BLR and HYD (reported 2 Dec; 26 not probed), and 29 on BLR only (4 Dec).
- **Google Cloud:** one OAuth client for the hub. Publish the consent screen (Testing to In production) before real volunteers sign in; until then only listed test users can.
- **Headers (`vercel.json`):** a Content-Security-Policy is sent in report-only mode (script, style, image, media, worker and connect sources limited to the app, `blob:`, and `*.supabase.co`). Switch it to enforcing (header name `Content-Security-Policy`) after checking camera scanning and the installed app on a real phone.

### Applying a migration to a live project

Each migration is one paste in that project's SQL editor. Run `supabase/probe_campus.sql` first to see what is applied, apply the missing ones in filename order, then run the probe again. Details and the dependencies on the deployed app are in `supabase/README.md`, "Moving an existing project forward". Each migration file says at the top what it changes.

## Security and QA history (Nov 2026)

A long QA pass ran 100+ attack attempts against a Docker copy of the database (unlisted users, volunteers, forged tokens, forged batches, admin calls with garbage input) and a randomised comparison of the phone's rules against the database. What changed because of it:

- **Hub sign-in (migration 18):** `whoami()` proves identity from the server-set `app_metadata.provider` (Google), not the user-writable `user_metadata`. Without it, someone who could sign up on the hub with an email and password could claim a listed staff email.
- **Input guards (migration 19):** a null guest list is refused (with replace on it used to retire every guest); heartbeat survives a wrong phone clock and keeps 20 device rows per person; guest names must be 2 to 200 characters and emails well formed, on the server and in the forms.
- **Hardening (migration 17):** `party_state` is SELECT-only, `push_batch` is capped at 200 items, the superseded `admin_set_gate_count` is dropped.
- **App:** a campus that rejects the hub token no longer reads as "not on the list"; saved phone state is validated; refused scans stop counting; check-in, undo and reset run in one local transaction (a triple-tapped Undo used to save three); search ignores spacing, word order and accents; users and guest list imports handle sheet exports and `(98765) 43210`-style numbers; the update banner is not held back by refused scans; a Content-Security-Policy was added.

### Known limits and accepted risks

- A volunteer's undo window uses the phone's own clock for scans made on that phone, so setting the clock back stretches it. Own scans only, still audited and still subject to next-stage ordering.
- Re-signing in after a session expiry checks only the campus stored on the phone.
- One account, one device: a new Google sign-in calls `signOut({scope:'others'})` at the hub (only on a confirmed fresh sign-in, flagged in localStorage before the redirect). Every sync cycle sends unsent scans first, then asks the hub (`getUser`, at most every 10 s) whether the session still exists. If another device replaced it, the phone shows "Signed in on another device": empty phones sign out and wipe, phones with unsent scans keep them until the person signs in again. Client-side only: an offline phone, or one whose token has not expired, keeps working at the campus until it reconnects. A person switched off is refused by every RPC and the phone shows "Your access was removed" within about 15 s of the next sync.
- An admin can lower or switch off their own role (handing over admin to a second admin is intended; the last active admin is protected).
- `admin_import_users` accepts a very long name (admin only).
- Stats and the needs-review list are computed on each phone from its own copy of the roster. The roster hook loads every party and event and recomputes on each local change, which is fine for hundreds to a few thousand guests; rehearse with a realistic list.
- Supabase free-plan projects pause after a period of inactivity. A paused hub means nobody can sign in or refresh a token (scans already on phones keep saving and are sent later). See Open items.
- Camera scanning, add-to-home-screen and real offline behaviour have not been tested on the deployed app with a real phone.

## Decisions and deviations

- Pass codes are `<prefix>-` plus 5 characters; the QR carries `<prefix>:` plus a 128-bit random token. The prefix is `event_settings.pass_prefix` (default `GH26`, migration 20), read by the code generator and sent to the app by `get_settings`. Event name and batch-year range are settings too; `EVENT_YEAR` in `src/lib/config.ts` is the offline fallback that all the defaults follow. The privacy page's last-updated date is the build date.
- Tabs: Scan, Search, Register, Activity, plus Stats for staff. Admin screens open from the Account sheet.
- Counters live in the `counters` table (kinds `verification`, `security`, `gate`, `dinner`; 1 to 20 each, set by an admin). Phones copy the list every ten minutes and fall back to a built-in list until then.
- Blocked scans are not stored (events are real-world facts only), so Activity does not list them.
- UI prefs and the session live in localStorage. Each account's last counter is remembered per phone, so the next sign-in skips the counter step.
- The app version is `package.json` plus the short commit, shown in Account and sent with every heartbeat so a phone on an old build can be spotted.
- Guest import: the browser checks the whole file first and nothing is sent while there are problems; the server checks again, in one transaction. "Replace" is refused once the event is live or any scan exists. `public/guest-list-guide.pdf` was made by `make_guest_guide.py` (keep its column table in step with `FIELDS` in `src/lib/guestImport.ts`).
- Migration 14 supersedes migration 9 (check-in only) instead of deleting it, so a project that already ran 9 is fine.

## Open items

1. **Phone test** of the deployed app: scan a real pass, add to home screen, airplane-mode check-in then sync. Then switch the Content-Security-Policy from report-only to enforcing.
2. **Keep-alive and backups (not built):** a daily workflow that pings all four projects so none pauses, and an encrypted daily database dump of each campus. Dumps hold guest phone numbers and emails: never upload them unencrypted to a public repository's artifacts.
3. **Real per-campus values:** event date, venue, number of counters per stage and batch year range for each campus, entered in the campus settings.
4. **Invitations by email:** a local sender (not in this repository) emails each pass through the Gmail API; a Supabase Edge Function version is not built. The credentials used in an earlier test were exposed in a chat: rotate them before any real send.
5. **Turn on 2FA** on both Supabase accounts and on GitHub before real guest data goes in.
6. **Real guest list import** per campus, then the final rehearsal: after it, run "Reset test activity" in `supabase/README.md` (deletes all scans and on-spot guests; refuses once `is_live` is true), then Admin, Audit log, "Clear the audit log".
7. **Docs:** `README.md` needs a rewrite for the hub and stages; the old module walkthrough is no longer in the repo and described the earlier single-project and check-in-only versions (for example `admin_set_gate_count` and the database check count).
8. **Hyderabad badge:** VSKP and BLR have a campus badge (`public/logos/campus-<CODE>.png`, cut from the brand sheets); HYD does not yet. Add `campus-HYD.png` and its code to `CAMPUS_BADGES` in `src/components/ui.tsx`. Until then HYD shows no badge. The sign-in screen uses the generic Homecoming wordmark (`homecoming-teal.png` and `-cream.png`; the source SVG sheets live outside the repo).
9. **Screens not built:** renaming counters or adding other kinds one by one; a pending-changes screen (decided not needed for now).

## Event timeline

Bengaluru is 5 Dec 2026: Verification went live on 4 Dec and still needs a real-phone run through all four stages. The dates below are for the 12 Dec campuses.

Feature freeze 8 Dec. Version freeze and full rehearsal 9 Dec (about 10 phones, offline flapping). Code freeze and final guest import 10 Dec. Every volunteer phone installed, signed in online and roster downloaded 11 Dec. Set `is_live = true` on each campus's morning of 12 Dec.

## Files kept off GitHub (this Mac only)

The repository is kept lean on purpose. These live in the git-ignored `_local/` folder in the project directory (back it up; it is not in git): old plans and the cutover runbook (`MISSING_SCREENS.md`, `docs/MULTI_CAMPUS_PLAN.md`, `docs/DESIGN_BRIEF_MULTI_STAGE.md`, `supabase/runbook_sign_everyone_out.sql`), the earlier `CONTEXT.old.md`, the old `docs/CODE_WALKTHROUGH.md`, and the rehearsal tools in `scripts/`: `test_passes.py` (printable QR test sheets from a guests CSV), `make_guest_guide.py` (the guest-list guide PDF) and `gen_campus_seed.mjs` (the fake guests in `supabase/campus/*.sql` and test pass CSVs). Run them from `_local/scripts/`; they were written to run from `scripts/`, so copy them back there for a run. The attack scripts and findings of the QA pass are on the local branch `qa/extensive`.

## Rules to keep

- Tests must pass before changing sync, derived state or RLS (`npm test`, `supabase/test/harness.sh`).
- Never commit real attendee data, real staff emails or any service-role key. This repository is public. `.env.local`, `.env.*.local`, `*.csv` and `supabase/campus.local/` are gitignored.
- Never edit a shipped Dexie version: add a new `this.version(n + 1)` with the full layout (`db.test.ts` proves an upgrade keeps unsynced scans).
- When you add a migration, run `scripts/build_setup_all.sh` and commit the result.
{"content_type":"terminal","tokens_before":4570,"tokens_after":4570,"token_count_basis":"o200k_base","ratio":0,"basis":"inferred"}