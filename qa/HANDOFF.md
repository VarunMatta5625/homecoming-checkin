# Handoff for the next session (updated 29 Nov 2026)

Branch qa/extensive (local only, never push, never deploy). main is c8f6c3e on GitHub and production. Commits here: 0b3b68f, 51b32ee, cd4dfdf plus this file.

## Start
cd "/Users/varunmatta/Downloads/home is cmg/application" && CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=0 claude --chrome
First message: "Read qa/HANDOFF.md and qa/FINDINGS.md, then continue the QA campaign."
Memory (auto-loaded): qa-campaign.md, multi-campus-build-progress.md, multi-campus-open-todos.md.

## First, wait for the user on
- Finding #9 (hub sign-in spoof, security). Ask: did they switch the hub Email provider off and check the Users list? Do they want the whoami() code hardening (use server-set app_metadata, not user_metadata)? Check Supabase claim docs via context7 before writing it. Do NOT try the spoof live on the hub.
- Finding #7 (volunteer undo window uses client time), design question, low.

## Live test setup (needs the visible Chrome with the user's signed-in Google accounts)
1. Hub Redirect URLs must include http://localhost:5173 and http://localhost:5173/** (ask the user to confirm).
2. Dev server against real hub and campuses (public values only):
   VITE_HUB_URL=https://niuvnjkiqbiurvoxdazd.supabase.co VITE_HUB_KEY=sb_publishable_CLaqJe4p342zW1p1SU-chA_Q1C4WUCh VITE_CAMPUSES='[{"code":"VSKP","name":"Visakhapatnam","url":"https://qxwoltzmcrynsxbenyuj.supabase.co","key":"sb_publishable_aSDppQpAkJjQCikAbJEYxw_INoDWxe6"},{"code":"BLR","name":"Bengaluru","url":"https://ssshyfcmhqsyqlqywvzb.supabase.co","key":"sb_publishable_YnS6IZ8qZ9qzqhLPPoP7Dw_eOHIHEC5"},{"code":"HYD","name":"Hyderabad","url":"https://glejvfyxwtmxypokffvr.supabase.co","key":"sb_publishable_Fco-wyAGHTHWvRFd0JNMpA_5QoMgvbE"}]' npx vite --port 5173 --strictPort
3. Use only the Google accounts already signed in in that Chrome, never another browser, never type credentials.

## User answers
- Test data may be added and removed on every hosted project (VSKP is all test data).
- tarunmatta5669@gmail.com and hc2026vsp@gitam.edu may be listed as volunteer/staff on campuses as test people; remove after.
- Hub security probe: allowed only as "try updateUser as an unlisted hub user, STOP and report if whoami is fooled". Finding #9 came from public config, so do not create fake accounts for other people's emails.
- Fix clear bugs locally (failing test first), retest, report. Ask before big or design-changing items. DB changes: build and test in Docker (supabase/test/harness.sh, qa/attack_up.sh), never apply to hosted unless the user pastes them. GitHub work stays untouched.
- Priority: offline and sync, sign-in and roles, admin tools and stats, check-in stages and caps.

## Done
FINDINGS.md rows 1-3, 10 fixed locally; attack batch 1 (51 attempts) all blocked; migration 17 built, harness passes.

## Still to do
- Live: hub login, campus choice, dev switch, role screens with the two test accounts, Users import on a campus, Stats numbers vs SQL counts, browser retest of fixes 2 and 3.
- Docker: push_batch forgeries (void of another party's event, qty/alumnus abuse, forged deviceId), token variants (other iss, odd email case/whitespace), stage order and caps.
- Code: CSV formula injection in exports, XSS in guest names, localStorage tampering, expired token while offline classified as accessRemoved (see authFailure near fail() in src/backend/supabase.ts), campus without Third-Party Auth shown as "not on the list", two phones racing, "Not found" sim guests, "Update now".
- Add qa-campaign.md pointer to MEMORY.md if missing.
