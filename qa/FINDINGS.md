# QA findings (local branch qa/extensive, never pushed)

Rules: no push, no deploy. One failing test first, then the fix. Report big or design-changing items before fixing.

| # | Area | Finding | Status |
|---|------|---------|--------|
| 1 | Users import | A tab-separated paste (from a sheet) that included the "# Adding people" note row, or whose Role heading had a comma, was split on commas, so every row failed. Separator is now picked from the first real line, ignoring quoted text and # rows. Tests added for CSV, TSV with/without note, semicolons, BOM+CRLF, names with commas. | fixed (local) |
| 2 | Sign-in upgrade/switch | Dev campus switch showed the old campus name again (switchCampus reset the campus after the sync code had set it) and wrote campusCode and the wipe flag in two steps. Now one write in startOver(session, code); name follows from the campusCode change. | fixed (local), needs browser retest |
| 3 | Sign-in upgrade | A phone with a one-project session and no campusCode (hub build) had a session but every data call threw "No campus chosen yet". main.tsx now signs it out. startOver(null) also clears campusCode. | fixed (local), needs browser retest |
| 4 | DB privileges | party_state view (re-created in migration 14) carries ALL privileges for anon and authenticated (default privileges). security_invoker + no table grants keep it harmless today (anon: permission denied, unlisted: 0 rows), but it should be SELECT only for authenticated. | fixed in migration 17 (Docker harness passes; not applied to hosted) |
| 5 | DB hardening | push_batch has no cap on items and holds the global advisory lock for the whole batch: a signed-in volunteer could stall every phone with a huge batch. | fixed in migration 17 (cap 200, app sends 50) |
| 6 | DB legacy | admin_set_gate_count(int) still exists and is executable by signed-in users (admin-only inside). Superseded by admin_set_counter_count. | fixed in migration 17 (dropped; tests moved to admin_set_counter_count) |
| 7 | Volunteer undo window | The 120 s window for a volunteer's own scans uses client-sent times on the same device id, so a hand-made request can undo own scans late. Own scans only, still audited and still subject to next-stage ordering. | design question for the user (low) |
| 8 | Re-auth | Session-expired re-sign-in restricts the campus check to the stored campus, so a different person from another campus is told "not on the list" instead of taking over the phone. | open, low |
| - | Attack batch 1 (Docker) | 51 attempts as anon, unlisted hub user and volunteer (reads, writes, escalation, admin RPCs, internal functions): all blocked. Script: qa/attack_1.sql, setup qa/attack_up.sh + qa/attack_pre.sql | done |
