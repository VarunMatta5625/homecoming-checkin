# Handoff for the next session (written 29 Nov 2026)

Branch qa/extensive (local only, never push, never deploy). main is c8f6c3e on GitHub and production.

## Live test setup (needs a visible browser, so Claude in Chrome)
1. Start with CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=0 and Chrome enabled.
2. Hub Redirect URLs must include http://localhost:5173 and http://localhost:5173/** (user to confirm).
3. Dev server against the real hub and campuses (public values only):
   VITE_HUB_URL=https://niuvnjkiqbiurvoxdazd.supabase.co VITE_HUB_KEY=sb_publishable_CLaqJe4p342zW1p1SU-chA_Q1C4WUCh VITE_CAMPUSES='[{"code":"VSKP","name":"Visakhapatnam","url":"https://qxwoltzmcrynsxbenyuj.supabase.co","key":"sb_publishable_aSDppQpAkJjQCikAbJEYxw_INoDWxe6"},{"code":"BLR","name":"Bengaluru","url":"https://ssshyfcmhqsyqlqywvzb.supabase.co","key":"sb_publishable_YnS6IZ8qZ9qzqhLPPoP7Dw_eOHIHEC5"},{"code":"HYD","name":"Hyderabad","url":"https://glejvfyxwtmxypokffvr.supabase.co","key":"sb_publishable_Fco-wyAGHTHWvRFd0JNMpA_5QoMgvbE"}]' npx vite --port 5173 --strictPort
4. The user signs in with Google by hand in the browser (never type their credentials).

## User answers
- Test data may be added and removed on every hosted project (VSKP is all test data, nobody uses it).
- User allowed tarunmatta5669@gmail.com and hc2026vsp@gitam.edu as test people (volunteer, staff) on the campuses; remove after.
- User allowed a security probe on the hub: as an unlisted hub user, try updateUser (email, user_metadata) and check whether whoami() on a campus can be fooled. STOP and report first if it works.
- Fix clear bugs, retest, report. Ask before anything big or design-changing. DB changes: build and test in Docker (supabase/test/harness.sh, qa/attack_up.sh), not on hosted projects, unless the user pastes them.
- Act like an intruder: try to break things, then fix.

## Done so far
See qa/FINDINGS.md. Docker attack container: bash qa/attack_up.sh, then docker exec -i gh26-attack psql -U postgres -q < qa/attack_pre.sql and qa/attack_1.sql.

## Still to do
- Migration 17 in Docker: party_state grants, push_batch cap, drop admin_set_gate_count; add harness checks (no anon grants on any relation, authenticated SELECT only).
- More intruder tests: push_batch forgeries (qty, alumnus, ids, voids across parties/users), stage order and caps, flush/import abuse, hub token forgeries (other issuer, unverified, odd email forms), SQL-injection-looking names, XSS in guest names and CSV exports (formula injection), localStorage tampering (role in prefs is cosmetic, server enforces), service worker and PWA update, offline/expired token (suspect: auth failure while offline classified as accessRemoved), two phones racing, campus misconfig showing as not on list, Not-found sim guests, Update now.
- Live: hub login, campus choice, dev switch, role screens with the two test accounts, Users import on a campus, Stats numbers vs SQL counts.
