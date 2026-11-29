# Brief: new screens for the GITAM Homecoming check-in app

Work in the existing canvas "GITAM Homecoming - Check-in app". Extend it; do not start a new style. Use its design system (project/ds/gitam-homecoming/tokens.json: maroon tint, the green / amber / red status colours, light and dark), its Components board, its type scale and its voice. If a board's own text disagrees with tokens.json (the Foundations board still describes an earlier teal palette), tokens.json wins; tell me about the mismatch instead of guessing. New boards use the same phone frames, the same labelling ("5a · Valid" style), light and dark like the rest, and go on the same pages (screens, stats, prototype).

## The principle: subtract
Follow Apple's design language, and its discipline most of all: remove everything that can be removed. What stays is the essential, apt version of the information. No clutter, no redundancy.

- One idea per screen, one primary action. A secondary action only if people use it often.
- A result answers at a glance: who it is, what to do, what is in the way. Nothing else. History and detail live one tap away (guest detail), never on the result.
- Never show a fact twice (party size in the header and in a chip), never label what the value already says, never explain a control that is obvious, never add an "OK" button where the state can resolve itself.
- Numbers appear only when they decide something. A stepper shows its limit only when the limit applies. Show nothing instead of "0".
- Prefer icon + one word + colour over a sentence. When a sentence is needed it is warm, plain and one line ("Welcome back to campus", not "Authentication successful").
- Show only the stage this phone is at. A stage a campus does not use is absent, not greyed out.
- After drawing each board, do a subtraction pass: remove one more thing, then write what you removed in the board's note.

## Words to use, and not use
Stages, in order: **Security** (Bengaluru only), **Event check-in**, **Dinner**. Hyderabad and Visakhapatnam have Event check-in then Dinner.
Never: "gate", "desk", "serve", "served", "meal". Dinner is checking in to the dinner arena; nothing is served and nothing is counted as a meal. A **counter** is a station's name: "Security 1", "Event check-in 2", "Dinner 3".
People: the **alumnus** (always exactly one), **spouse**, **kids** (count). "Left to come" for who has not arrived at this stage yet.

## Rules the screens must express
1. Every stage is checked in by who came: an alumnus toggle, a spouse toggle (or a count), a kids stepper. Any stage can take people in parts, and later.
2. A stage cannot count more people of a kind than the stage before counted (Dinner up to Event check-in, Event check-in up to Security). The first stage of a campus is capped by the registered party (Security at Bengaluru, Event check-in elsewhere). Any stage may take fewer than the one before.
3. No override anywhere, except one: an admin, signed in on their own account, can add spouses or kids to the registered party, with a reason, at the first stage. Volunteers and staff cannot.
4. Scans are never blocked because the server is unreachable. They are saved on the phone and sent later. The server may refuse a scan afterwards; the refusal stays in the queue with a plain reason.
5. A guest cleared at the previous stage on a phone that has not synced yet shows as blocked until it syncs. The phone checks the server first before showing the block.
6. An undo is refused while the next stage still counts those people ("Undo Dinner first").

## Boards to make
Each with the states listed. Phone frames unless noted. Light and dark.

**A. Check-in sheet** (replaces "5 · Result sheets" and "5h-5k · Entry results"; the same sheet serves all three stages, named in its header)
- Ready, full party: alumnus, spouse and 2 kids all on. One primary button, "Check in 4".
- Partial: some toggles off, stepper at 1. The button count follows.
- Later arrival: an earlier part is already in; only the people still to come are shown.
- Complete at this stage: calm "Everyone is in", one button, "Scan next".
- Maybe spouse.
- Blocked, not through the stage before: "Not through Security yet". Main action "Check again" (it fetches fresh data); a quiet "Search".
- Partly limited: the stage before cleared 1 of 2 kids, so the stepper stops at 1 and says why in a few words.
- Party full at the first stage, for a volunteer or staff: "Ask an admin to add". For an admin: "Add to party" (opens C).
- Not found, and unrecognised QR: keep, with the new wording.
- Done toast with 60-second undo ("Checked in 3 · Priya R."), and the refused undo ("Undo Dinner first").

**B. Stage and counter**
- Scan screen header shows stage and counter ("Event check-in 2"); this replaces the Entry | Dinner tabs. The stage comes from the counter.
- Counter picker grouped by stage; Bengaluru shows three groups, the others two. Account sheet row. First-run "Start at".

**C. Add to party** (admin only): add spouses and kids, required reason, shows before and after. One sheet.

**D. On-spot registration:** keep the form; update the confirmation. Bengaluru: "Registered · screened by Security". Hyderabad and Visakhapatnam: "Registered · checked in". The pass with QR as today.

**E. Guest detail:** a compact per-stage timeline (Security, Event check-in, Dinner: who came, when, where), no repeated header facts. Staff correction sheet by stage, with the undo-order rule.

**F. Stats**
- Funnel: Registered, Screened (Bengaluru only), Event check-in, Dinner. Real counts by alumnus / spouse / kids, no "estimated" stripe, no meal counts.
- Arrivals per 15 minutes for Event check-in; counters grouped by stage; filters as today.
- Variants: Bengaluru (with Security) and Hyderabad / Visakhapatnam (without).
- Dev only: one row per campus with the same funnel, tap to open that campus.

**G. Sync and offline:** update "Not sent" to show the server's reason in plain words (for example "Only 1 spouse cleared by Security"), with a way to dismiss or fix. Update the offline and session states for the new stage names.

**H. Identity**
- Sign in with Google, a short "Finding your campus" step, "You're not on the list", and the campus name in the account sheet and header.
- Dev only: campus switcher sheet.

**I. People** (admin and dev)
- Users list with role (and campus for a dev); add person sheet. Roles: Volunteer, Staff, Admin, and Dev (only a dev sees or sets Dev; to an admin a Dev row is locked).
- Import volunteers from CSV: choose file, then the check ("12 ready" or "Fix 2 rows", all or nothing), then confirm.

**J. Invitations** (dev only): email preview with the QR, "Send a test to me", "Send to all" with the count, progress, and a failed-to-retry list.

**K. Housekeeping:** mark each old board these replace as superseded. Do not delete them.

**Prototype:** update the interactive prototype to run one story: Event check-in with a partial arrival (alumnus and 1 kid), a later spouse arrival, then Dinner blocked for the spouse until Event check-in counts them.

## Sample data
Use the existing guests (Priya Raghavan and others) for Visakhapatnam. For Bengaluru use names starting with B (Ben Babu, Bantu Balaji), for Hyderabad names starting with H (Hari Hegde, Harsha Hussain). Mix of spouse yes / no / maybe and 0 to 3 kids, including a party of 6.

## Constraints
- 44pt targets, so toggles and the stepper are large and thumb-reachable.
- Never colour alone: every status has an icon and a word. Green for valid, amber for needs attention, red only for a blocked result. Maroon tint is chrome only, never a status.
- Nothing below 13px. Dynamic Type friendly.
- The sync pill (Online, Offline, Syncing) is always visible.

## What I want back
The new boards in the canvas, a short note per board of what you removed and why, and a list of existing boards that are now superseded and any components you added.
