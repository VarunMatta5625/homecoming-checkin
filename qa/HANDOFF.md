# Handoff for the next session (updated 30 Nov 2026)

Branch qa/extensive (local only, never push, never deploy). main is c8f6c3e on GitHub and production. Everything found is in qa/FINDINGS.md (rows 1-21).

## Start
cd "/Users/varunmatta/Downloads/home is cmg/application" && CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=0 claude --chrome
First message: "Read qa/HANDOFF.md and qa/FINDINGS.md, then continue the QA campaign."

## What to apply to production later (nothing is applied to any hosted project yet)
Database, in order, each safe at any time: migration 17 (hardening), 18 (whoami trusts app_metadata.provider = google: closes finding 9), 19 (input guards). Also re-run nothing from supabase/campus.local/hub_login.sql unless it is the updated copy (its whoami now has the provider line).
Hub (user action): Email provider off, delete Email-provider users on the hub, Secure email change on.
App: deploy the branch; vercel.json now sends a Content-Security-Policy. Check camera scanning and the installed PWA on the Vercel preview on a real phone first.

## Scripts
qa/run.sh qa/attack_N.sql   fresh Docker DB with all migrations, then the attack file (needs Docker)
qa/diff_run.sh [seed] [n]   phone rules vs push_batch, plus final stage totals vs party_state
qa/guests_run.sh [seed]     guest import fuzz vs admin_import_guests
supabase/test/harness.sh    the acceptance checks (ends ALL CHECKS PASSED)
npx vitest run, npx tsc -b

## Not done / needs the user
- Live checks on the hosted projects: the SQL editor write that would list hc2026vsp@gitam.edu on VSKP was refused by the permission classifier, so the hosted role screens, Users import on a campus and hub sign-in with a listed account were not run live. Hub sign-in itself (Google, token exchange, three campus checks) did work and an unlisted account correctly gets "not on the list". Some campuses are only reachable in Brave, not Chrome.
- Finding 7 (volunteer undo window uses client time) and finding 8 (re-auth by someone from another campus): left as designed, low.
- Camera scanning, install-to-home-screen and real offline on a phone were not tested.
