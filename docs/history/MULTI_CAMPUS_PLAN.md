# Multi-campus plan (BLR, VSKP, HYD)

Status: agreed direction, updated 29 Nov 2026. Nothing below is built yet. Branch: `refactor/multi-campus`, cut from `refactor/checkin-only`. The first step is a spike (see Phase 0); if it fails, Plan B applies.

## Decisions

### Structure
- **Three campus Supabase projects plus one hub project (3+1).** Each campus project holds its own guests, scans and staff list, same code and same migrations. The hub is a login service only: it holds no guests, scans or staff list.
- **One URL, one Vercel deployment** (a `*.vercel.app` address for now; a gitam.edu address later, which needs DNS and updated redirect lists).
- **Sign-in:** everyone signs in with Google at the hub, any Google account. The hub issues a signed token. The app shows that token to each campus project and asks "am I on your staff list, and what role?". The campus that answers decides the campus and role. If none answers, the app says "You're not on the list" and signs out. The campus `staff_users` list stays the only lock and the only record of staff; row-level security hides everything from anyone not on it. Google sign-in is switched off on the campus projects, so there is no back door.
- **Campus acceptance of the hub token** uses Supabase Third-Party Auth (a custom OIDC issuer). **Unverified for a Supabase project as issuer, and unverified on the free plan: Phase 0 settles it.**
- **Plan B if the spike fails:** the hub keeps an email -> campus directory (kept in step with each campus's staff list by a scheduled job), sign-in takes a second hop at the campus, and the campus Google login stays, guarded by the sign-up hook.
- **Accounts:** two Supabase accounts, two projects each (VSKP is the existing project; BLR, HYD and the hub are new, in Mumbai, ap-south-1).
- **Hub failure:** if the hub is paused or down, nobody can sign in or refresh a token (about hourly). Scans already on phones keep saving offline and are sent later. Mitigations: keep-alive ping, longest token lifetime the plan allows, and a scripted hub rebuild (the hub holds almost nothing).
- **Combined stats across campuses:** later. The dev screen can add up the campuses live, so nothing is stored in the hub.

### Stages (the check-in chain)
- **BLR:** Security -> Event check-in -> Dinner. **VSKP and HYD:** Event check-in -> Dinner. Dinner is a check-in into the dinner arena; nothing is served and there are no serving counts. (The word "desk" is not used for the event stage.)
- **Who came is recorded by kind:** alumnus (always exactly 1), spouse (a count) and kids (a count). Every stage records its own breakdown.
- **Caps:** a stage's live total of each kind cannot exceed the previous stage's live total of that kind (dinner <= event check-in <= security). The first stage of a campus (Security at BLR, Event check-in at VSKP and HYD) is capped by the registered party.
- **Every stage can come in parts**, and any stage can take fewer than the stage before it counted (people arrive later). Totals add up per party.
- **Override:** only an admin, signed in on their own account, can raise the registered party (any kind, in practice more spouses or kids). It is audited. It exists only at the first stage of a campus. There is no other override anywhere: no security scan means no event check-in.
- **Undo:** a stage's entry cannot be undone while the next stage holds more than what would remain.
- **On-spot registration:** the existing on-spot system, used at every campus. At BLR it registers the party and counts it as screened by security; at VSKP and HYD it registers and checks in at Event check-in.
- **Counters:** each stage has its own counters (`counters.kind`: `security`, `gate` for event check-in, and `dinner`). The number of each differs per campus (see open items).

### People and roles
- Roles: `volunteer` < `staff` < `admin` < `dev`. A dev can edit admins and act across campuses and is a `staff_users` row in every campus project. An admin works only in their own campus, can add admins and volunteers there, and cannot add or edit a dev. Anyone who is not a dev belongs to exactly one campus.
- Volunteers are added in bulk from a Google Sheet template with dropdowns, downloaded as CSV, through one all-or-nothing audited RPC (`admin_import_users`).

### Offline and sync
- **Scans are never blocked because the server is unreachable.** A phone cannot tell no internet from a campus database being down, and both get the same answer: save the scan on the phone, queue it, send it later. The server re-checks every scan, including the cap rules; a refused scan stays in the queue with the reason.
- The phone checks the caps against its local copy before it writes. It can only know about an earlier stage after it has pulled it, so the server always has the earlier stage before a later one that depends on it.
- A scan reaches the server within about a second when the phone has signal (pushed right after saving). Phones pull by polling every 15 seconds, and when the app returns to the foreground or the network comes back (8 seconds on average). Nothing is pushed to phones. Plan: when a stage finds a party not yet cleared by the stage before, it pulls immediately and checks again before showing the block.
- A guest cleared on a phone that has not synced is blocked at the next stage until it syncs. That is the accepted trade-off.

### Invitations
- Email from a gitam.edu Google Workspace mailbox, sent by a Supabase Edge Function in each campus project through the Gmail API (about 1000 guests per campus, inside Workspace's 2,000 per day; verify on Google's live page). Proven on 29 Nov 2026 with an Internal Cloud project, no IT approval needed.
- WhatsApp deferred. A broadcast sends the same message to everyone, so personal QRs need the WhatsApp Business API with approved templates. Rough cost from secondary sources: about 0.86 rupees per marketing message (about 3,100 rupees for all three campuses with GST); check Meta's own rate card.

## Implementation phases

Each phase ends with unit tests (`npm test`), database checks (`supabase/test/harness.sh`) and `tsc -b` green.

Suggested order, given the event is around 12 Dec 2026: phases 0 to 3 first, then 4, then 5 (invitations) and the rest of 6.

**Phase 0: spike. DONE, PASSED on 29 Nov 2026** (hub ES256 token accepted by BLR; anon key and forged token refused; refresh works; supabase-js `accessToken` works; project URLs and keys in memory). Cleanup left: hub Email provider off (Google only), delete the test user, drop `spike_whoami()` on BLR. Not yet covered: campus `whoami` reading the email from the token (the `staff_users.auth_user_id` foreign key to `auth.users` must go), Google sign-in on the hub, and expired tokens while offline. Original scope: Create the hub, BLR and HYD projects. Prove that a token issued by the hub is accepted by a campus project (Third-Party Auth), that row-level security can read the email from it, that supabase-js works with it, and that it refreshes. Go or no-go for the hub design.

**Phase 1: refactor the seams. Mostly DONE 29 Nov 2026** (campus store + `get_settings` sync, stage-generic `liveEvents`/`partyState` with per-kind totals, `checkIn` takes who came, on-spot goes to Security at BLR). Not done: splitting the `Backend` interface (wait for Phase 4), counters of every kind in the picker (Phase 3). Original scope:
- Per-campus settings (`EVENT_NAME`, `SCHOOLS`, `BUILTIN_COUNTERS`, batch year range) move out of `config.ts` into a store filled from the server, with built-in defaults until the first sync.
- `Checkpoint` is no longer the literal `'entry'`; `liveEvents()` and `partyState()` take the checkpoint and the kind.
- Split the `Backend` interface (about 25 methods) into sync, admin and invites parts.

**Phase 2: database, migration 14. DONE 29 Nov 2026 (not yet applied to any hosted project; harness 223 checks pass).**
- Migration 14 supersedes migration 9 (check-in only) instead of deleting it: a live project may already have applied 9, and deleting an applied migration breaks `migrate_all`. 14 works whether or not 9 ran. **Written 29 Nov 2026; harness 223 checks pass.** `setup_all.sql` rebuilt.
- Registered party grows only through `admin_raise_party` (admin, reason, audited, same lock); `update_party` refuses spouse/children. Counters per stage through `admin_set_counter_count`.
- Events record alumnus, spouse and kids counts. `_push_event` enforces the chain and the caps by kind, the override rule, and the undo rule.
- `event_settings` gains campus code, venue, schools list, year range and `security_step`; `get_settings` RPC. `counters.kind` allows `security`.
- `party_state` carries per-stage totals by kind; `get_snapshot` carries all stages.
- Harness checks run with security off (VSKP, HYD) and on (BLR).

**Phase 3: screens.**
- Security and Event check-in: toggle for alumnus and spouse, stepper for kids, capped by the stage before. Dinner screen. Stats funnel: registered, screened, event check-in, dinner. The admin override screen. Demo mode gets a BLR setting.
- Restore dinner pieces from before commit 25a9c12 only as a reference; build them on the generic chain.

**Phase 4: hub login and people.**
- Hub sign-in, campus detection, `dev` role, `admin_import_users`, the CSV/Sheet template.
- The existing VSKP project links staff to Google users by email on first sign-in; confirm it relinks to the hub's user ids.

**Phase 5: invitations (dev only).**
- `guest_invites` table (status per guest, so a re-run never double-sends); Edge Function `send-invites` (QR as an inline attachment, Gmail API, rate-limited); dev screen with preview, test send to yourself, send, retry failed.

**Phase 6: operations.**
- `scripts/new_campus` (applies `setup_all.sql`, seeds settings, the first admin and dev). `scripts/migrate_all` (applies a migration to all projects and reports each one's schema version).
- Vercel project, Google OAuth client with the hub's redirect URI, the hub URL in the redirect lists.
- GitHub Actions (details below).

**Phase 7: rehearsal and docs.** Per-campus rehearsal; README, CONTEXT and walkthrough updated.

## GitHub Actions (to-do, in detail)

All four projects (VSKP, BLR, HYD, hub).
1. **Keep-alive workflow** (`.github/workflows/keepalive.yml`): scheduled daily (for example `cron: '17 3 * * *'`), plus `workflow_dispatch` for manual runs. For each project it sends a request that reaches the database (a REST query on a small table, or the same call the app's ping makes) with the project's URL and anon key. The anon key is public, but keep URLs and keys as repository secrets or variables, one set per project. Switch on failure emails for the workflow.
2. **Check it works:** after a few days, confirm in each dashboard that no project is paused; ping every project once by hand on 11 Dec.
3. **Scheduled workflows are switched off by GitHub after 60 days without repository activity**, and can run late. Do not rely on it alone after the event.
4. **Backup workflow** (`backup.yml`): daily from 5 Dec, `pg_dump` (or `supabase db dump`) of each campus project through the database connection string (secret, one per project). The hub needs a dump only after setup.
5. **The dumps hold guest phone numbers and emails.** Never upload them as plain GitHub artifacts (a public repository's artifacts are public). Encrypt each dump with a public key (`age` or `gpg`; keep the private key offline) and store it somewhere private that you control, such as the Hetzner server.
6. Take a manual dump before go-live, and test one restore into a throwaway database.

## Before deployment: rotate the Gmail credentials

The client secret and refresh token used in the 29 Nov 2026 test were exposed in a chat session. Rotate them before any real send:
1. Cloud Console, project `homecoming-mail`, Google Auth Platform, Clients, "Homecoming mail": add a new client secret.
2. As the sending mailbox, open myaccount.google.com/permissions and remove access for "Homecoming mail" (revokes all earlier refresh tokens).
3. In the OAuth Playground, use your own credentials with the new secret, authorise `https://www.googleapis.com/auth/gmail.send`, exchange the code, and copy the new refresh token.
4. Disable and delete the old client secret.
5. Test from your own terminal with the three environment variables (expect HTTP 200).
6. Store the values only as Edge Function secrets in each campus Supabase project.
7. Run `git grep -n "GOCSPX\|1//0"`; it must print nothing.
8. Optionally switch to a dedicated sender mailbox and repeat 1 to 6 as that mailbox.

## Open items

1. **Phase 0 (you):** create the hub, BLR and HYD projects in Mumbai (two per Supabase account; the existing VSKP project stays on its account), then share each project URL and anon key (both public). Never share the service_role key or the database password.
2. **TO-DO (waiting on the campus coordinator):** real per-campus values for BLR, VSKP and HYD: event date, venue, number of security, event check-in and dinner counters, batch year range, and confirmation that the schools list is the same everywhere (assumed the same for now). Put them in the campus settings once received.
3. A gitam.edu address for the app: needs DNS from whoever controls it; not on the current timeline.
4. Choose the sending mailbox and rotate the Gmail credentials (above).
4a. **Turn on 2FA** on both Supabase accounts and GitHub before any real guest data, the real Google sign-in, or the first invitation send (skipped during the spike). A hijacked hub login is access to every campus. The free plan allows 2 active projects per account (counted across organizations): VSKP and the hub on one account, BLR and HYD on the other.
5. WhatsApp: Meta business verification, a dedicated number, approved templates, opt-in. Revisit later.
6. Combined stats across campuses: define later.
