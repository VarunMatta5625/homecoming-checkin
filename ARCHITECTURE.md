# Architecture

How the Homecoming check-in system is put together. For running, deploying and fixing it, see [MAINTENANCE.md](MAINTENANCE.md). For the database files, see [supabase/README.md](supabase/README.md). The scripts that were used around the app (guest import, pass emails, the database consolidation) are in [tools/](tools/README.md).

> **Read this first: the repository alone cannot rebuild production.**
> Production ended on **one Supabase project with a schema per campus** (`vskp`, `blr`, `hyd`). The migrations in `supabase/migrations/` are written for **one project per campus**, and the test harness builds that layout. The shared layout was produced by loading dumps of the old campus projects through `tools/migration/` (`4-transform.sql`, `6-build.sh`, `11-load-hub.sh`): every function gets `search_path = <campus>, extensions`, each campus has its own write-lock key, and each has a `sheet_<campus>` schema and a `sheet_reader_<campus>` login. Three things were also applied to the live database that git only partly holds:
>
> - **Migration 27** (Google Sheet copy) is in `supabase/migrations/` now, but was applied to production long before it was committed.
> - **Migration 31** (audit-clear fix) was applied by hand on 4 Dec 2026 and written to git only at archive time. **There is no migration 28** (the number was skipped).
> - The SQL for siblings on the shared project is `tools/siblings/hub-*.sql` (the repository migration 32 is the single-project version of the same change).
>
> To rebuild production you need the old dumps (kept off GitHub), or you build the three schemas from the migrations with the same transformation. Do not paste `setup_all.sql`, `reset_all.sql` or `probe_campus.sql` into the shared project: they assume one project per campus.

## What the system is

A mobile-first, offline-first PWA used by volunteers at three alumni events (Bengaluru 5 Dec 2026; Visakhapatnam and Hyderabad 12 Dec 2026). A volunteer scans a guest's QR pass at each stage of the visit, registers walk-ins, and sees their own activity. Staff see live stats. Admins manage who can sign in, import the guest list, and read the audit log. Phones are on venue Wi-Fi or mobile data that drops in and out, so every action works offline and syncs later.

There are **no servers of our own**: Vercel serves static files, Supabase (Postgres, Auth, RPC functions) is the only backend.

```
 phone (PWA)                         Vercel                    Supabase (hub project)
 ┌───────────────────────┐          ┌────────────┐            ┌──────────────────────────────┐
 │ React UI              │  static  │ dist/      │            │ Auth: Google only            │
 │ Dexie (IndexedDB):    │◄─────────│ (one build │            │ schema vskp ── tables + RPCs │
 │   parties, events,    │          │  for all   │            │ schema blr  ── tables + RPCs │
 │   outbox              │          │  campuses) │            │ schema hyd  ── tables + RPCs │
 │ sync.ts ──────────────┼──────────────────────────────────►│ push_batch / get_snapshot    │
 └───────────────────────┘      RPC over HTTPS (publishable key + user's JWT)               │
                                                              └──────────────────────────────┘
```

## Stack

- Vite 8, React 19, TypeScript 7, react-router-dom 7. No React StrictMode: sheets own browser-history entries and must not mount twice.
- Dexie (IndexedDB): `parties`, `events`, `outbox`. A write puts the event and its outbox row in one transaction. Events are append-only; an undo is a `void` event. Never edit a shipped Dexie version: add `this.version(n + 1)` with the full layout (`db.test.ts` proves an upgrade keeps unsynced scans).
- `@supabase/supabase-js` for auth and RPC, `qr-scanner` for the camera, `qrcode` for passes, `modern-screenshot` for the shareable Stats pictures.
- `vite-plugin-pwa` with `registerType: 'prompt'`: an update banner appears only when nothing is waiting to sync and installs only on tap. The app version is `package.json` plus the short commit (`VERCEL_GIT_COMMIT_SHA`), so **every deployment is a new version** and shows the banner on every phone, even a docs-only one (see MAINTENANCE.md).
- Inter is self-hosted so Android does not fall back to another font and the app works offline.
- Tests: Vitest (about 350 tests) and a Docker Postgres harness (several hundred checks). Lint is oxlint.

## Sign-in and roles

- Everyone signs in with **Google at the hub** (the hub's Email provider is off). The hub issues a signed token.
- Each campus trusts the hub's token (Supabase **Third-Party Auth**; in the shared layout one project does both jobs). `whoami()` answers "is this email on my `staff_users` list, with what role?". The phone asks every campus once; the one that says yes decides the campus and role. A `dev` is listed at every campus and picks one. A campus that answers with an error is reported as a set-up problem, never as "not on the list".
- `whoami()` proves identity from the server-set `app_metadata.provider` (Google), not the user-writable `user_metadata` (migration 18).
- Roles: `volunteer` < `staff` < `admin` < `dev`. **Staff only see Stats** (migration 23): `push_batch` refuses their scans. Everything else is enforced in SQL, not only in the UI.
- One account, one device: a new sign-in signs out the others at the hub. Client-side only (an offline phone keeps working until it reconnects). A person switched off is refused by every RPC, and the phone signs out within about 15 s of the next sync.

## Data model (per campus)

| Table | What it holds |
| --- | --- |
| `parties` | One row per guest list entry: lead name, batch year, school, spouse, kids, parents, pass code, QR token, source (`import` or `onspot`), soft delete |
| `party_contacts` | Full mobile and email. Nobody reads it directly: staff and up through `get_party_contact`, each lookup audited |
| `party_details` | Optional notes at Event check-in: location, organisation, designation, note |
| `scan_events` | Append-only log of every check-in and every `void`. Per scan: alumnus, spouse, kids, parents, siblings counts, stage, counter, device, client time |
| `staff_users` | Who may sign in, role, active flag, display name |
| `event_settings` | Single row: event name and date, campus code, venue, schools, batch-year range, pass prefix, `security_step`, `verification_step`, `is_live`, `hub_issuer`, `audit_since` |
| `counters`, `checkpoints` | Desks per stage (kinds `verification`, `security`, `gate`, `dinner`; 1 to 20 each) |
| `device_status`, `audit_log`, `import_batches`, `review_resolutions` | Phone heartbeats, the audit trail, guest-list imports, duplicate-flag decisions |
| `alumni` | The read-only alumni directory (migration 30), used to prefill walk-ins |

The `party_state` view derives each party's progress per stage from the log. State is never edited in place. `partyState` in `src/lib/state.ts` and the `party_state` view must agree (a randomised comparison ran during QA).

**Pass codes** are `<prefix>-` plus 5 characters, made by the database on import (never in a script). The QR carries `<prefix>:` plus a 128-bit random token. The prefix is `event_settings.pass_prefix` (default `GH26`). A pass link sent by WhatsApp points at the production address with the pass after the `#`, so **changing the production domain breaks every link already sent**.

## Stages and rules

- Order: **Verification** (BLR only, migration 29), **Security** (BLR only), **Event check-in** (counter kind `gate`, stage `entry`), **Dinner** (a check-in into the dinner arena; nothing is served). VSKP and HYD run Event check-in and Dinner.
- Who came is recorded by kind: alumnus (exactly 1), spouse, kids, parents, siblings. Parents and siblings are never on the guest list: they are counted at a scan only.
- A stage counts, per kind, at most what the stage before counted; the first stage is capped by the registered party. At a campus's first stage extra spouse, kids, parents and siblings can be counted above the list: a volunteer gets small limits (`DOOR_LIMITS` in `src/lib/config.ts`) and gives a reason; an admin gets large ones.
- On-spot registration (Register tab) shows only at the campus's first stage. At VSKP/HYD it records Event check-in; at BLR it records none (Verification is done separately).
- Only an admin can raise a registered party (`admin_raise_party`, reason required, audited).
- An undo is refused while the next stage still counts those people. A volunteer can undo only their own scan from the same phone within 60 s (the server allows 120 s); staff and admins can undo any.
- The phone checks everything against its local copy before writing; the server re-checks every scan in `push_batch` with the same rules. A scan the server refuses stays in the list with its reason and stops counting.

## Offline and sync (`src/lib/sync.ts`)

- Scans are never blocked because the server is unreachable. They are saved on the phone, queued in the outbox, and sent in batches of 50 (the server accepts at most 200).
- Phones push right after saving, then pull changes every 15 s, when the app returns to the foreground, and when the network comes back. Nothing is pushed to phones; Realtime is not built. Sending the same change twice never counts it twice.
- Sign-out never wipes unsynced data without an explicit confirmation.
- Tapping the Online/Offline pill ("Refresh all data") re-downloads everything from zero (PR 35).
- The alumni list is cached for 24 hours and loaded in the background.

## Security model

- All writes go through `SECURITY DEFINER` RPCs; tables have read-only row-level security. The roster on a phone holds only the last 4 digits of a mobile number.
- Signed-out users can run no function. A new function ends its migration with `revoke ... from public, anon` and a grant to `authenticated`; the checks fail if one is open to `anon`.
- The browser only ever holds the project URL and the **publishable** key. Never put a `service_role` key in the app.
- The Google Sheet copy (migration 27) uses a login-only role `sheet_reader` that can run one function and read nothing else. It leaves out the QR token.
- A Content-Security-Policy is sent in **report-only** mode (`vercel.json`). It was never switched to enforcing, because the camera and the installed app were never checked on a real phone with it on.
- Acceptance checks (`supabase/test/checks.sql`) run as real roles: unlisted and inactive users get nothing, volunteers cannot reach staff or admin data, replayed batches create no duplicates, undo and cap rules, last-admin guard, append-only events, audit entries, hub token handling.
- A QA pass (100+ attack attempts against a Docker copy of the database, scripts on the `qa/extensive` branch) produced migrations 17 to 19 and several app fixes; the findings are in that branch's `qa/FINDINGS.md`.

## Runtime modes (`src/lib/config.ts`)

| Mode | Variables | Use |
| --- | --- | --- |
| Hub (production) | `VITE_HUB_URL`, `VITE_HUB_KEY`, `VITE_CAMPUSES` = JSON list of `{code, name, url, key, schema?}` | The deployed app. `schema` selects the campus schema on the shared project |
| One project | `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Local development, or a one-campus setup |
| Demo | none, or `VITE_DEMO=true` | Built-in fake roster of 480 parties, demo sign-in chips, demo tools in the Account sheet. Every README screenshot comes from it |

All values are public (URLs, publishable keys) and are baked in at build time: change them, then redeploy. A production build with no variables **fails** (so the fake roster can never ship); CI also greps the build for the demo roster.

## Code map (`src/`)

- `screens/`: Scan, Search, Register, Activity, GuestDetail, GuestPass, Stats (StatsSimple, StatsCharts, StatsFilter, StatsStory, ShareStats), Review, Admin (users), Import, Audit, Devices, Counters, Flush, AlumniList, SignIn, Setup, AccessRemoved, Replaced, Privacy.
- `components/`: `ui.tsx` (design-system primitives), `ResultFlow` (one sheet for every scan result), `AccountSheet`, `layout` (top row, banners, tab bar, re-sign-in), `UndoSheet`, `CorrectionSheet`, `AddToPartySheet`, `ReviewSheet`, `DetailsStep`, `WhatsAppPass`, `ActionToast`, `DemoTools`.
- `lib/`: `state.ts` (`partyState`), `stage.ts` (stage order, caps, undo order), `actions.ts` (all writes, each check-and-write in one local transaction), `sync.ts`, `counters.ts`, `campus.ts`, `prefs.ts` and `store.ts` (saved phone state, validated on load), `search.ts`, `alumni.ts`, `guestImport.ts`, `userImport.ts`, `passLink.ts`, `camera.ts`, `stats.ts`, `db.ts` (Dexie), `layers.ts` (history-backed sheets), `config.ts`.
- `backend/`: `types.ts` (the seam), `supabase.ts` (live), `demoBackend.ts` and `demo.ts` (demo), `clients.ts`, `auth.ts`, `index.ts` (picks one).
- `styles/`: `tokens.css`, `gh.css`, `app.css`, `stats.css`.

## Decisions worth knowing

- Check-in only: blocked scans are not stored (events are real-world facts only), so Activity never lists them.
- Counters are rows in a table, not code; phones copy the list every ten minutes and fall back to a built-in one.
- UI prefs and the session live in `localStorage`; each account's last counter is remembered per phone.
- Guest import: the browser validates the whole file and sends nothing while there are problems; the server validates again in one transaction. **Replace** is refused once the event is live or any scan exists, and must never be used after passes were emailed.
- `public/guest-list-guide.pdf` comes from `scripts/build_guest_guide.py`; keep its column table in step with `FIELDS` in `src/lib/guestImport.ts`.
- Migration 14 supersedes migration 9 instead of deleting it, so a project that ran 9 is fine.

## Known limits

See "Known issues" in [MAINTENANCE.md](MAINTENANCE.md#known-issues-and-accepted-risks).
