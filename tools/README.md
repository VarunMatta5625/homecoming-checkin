# tools/

Scripts and SQL that were used **around** the app during the project: loading guests, emailing passes, moving production to one Supabase project, one-off fixes during the events. They are kept as a record and as starting points, not as a maintained product.

**Cleaned for publication:** real project references are replaced with `<HUB_PROJECT_REF>`, `<OLD_VSKP_REF>`, `<OLD_BLR_REF>`, `<OLD_HYD_REF>`; real emails, phone numbers and names are replaced; the Gmail credentials, guest and alumni files, sent logs and database dumps are **not here** (see `.gitignore`). You must supply your own values to run anything. Read a script before you run it: several were written for one specific night and some change a live database.

| Folder | What it is | Needs |
| --- | --- | --- |
| `guests/convert.mjs` | Turns the registration platform's CSV into the app's import file: checks mobiles, batch years and schools, writes a ready file and a needs-fixing file | Node 22 |
| `mailer/` | The pass sender. `app.mjs` takes the registration export and the app's pass list, builds an import file of new people only, and emails each pass once through the Gmail API, keeping a sent log (`mailer/data/`, git-ignored). `invite.mjs` is the invitation mail template (sample sender `server.mjs` came first). Test mode: `node app.mjs test`. Tests: `node --test app.test.mjs` | `npm i qrcode`; `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN` in an `.env` you create (scope `gmail.send`, from OAuth Playground) |
| `alumni/` | Builds the alumni directory CSV from the two spreadsheets (`make_alumni_csv*.py`) and loads it into a schema (`load_hub.sh`) | Python 3 with openpyxl, Docker |
| `migration/` | How production went from four Supabase projects to one with three schemas on 6 to 7 Dec: `1-inventory.sql`, `2-backup.sh`, `3-fingerprint.sql`, `4-transform.sql`, `6-build.sh`, `7-verify.sh`, `8-checks.sh`, `9-e2e.sh`, `11-load-hub.sh` (**never run `--reload`**), `reset-vskp.sql` (the per-campus test reset), `13-sheet-logins.sql` | Docker, `pg_dump`, the old projects' database passwords (typed at a prompt) |
| `bulk-checkin-vskp/` | SQL used on the VSKP schema on event day to bulk check in a group (`02`), undo it (`03`) and fix dinner counts (`04`), with a local test | Read first; these write scan events |
| `siblings/` | The shared-project SQL for migration 32 (siblings), with a check that runs before it | Run per schema, never on `blr` |
| `verification/` | The Bengaluru Verification stage: `run_on_blr.sql` (as run), the app patch, and the sheet columns | Historical |
| `sheet-sync/` | The read-only role for the Google Sheet copy and a connection test (`scripts/sheet_copy.gs` is the real script) | Apps Script, Supabase session pooler |
| `seed/gen_campus_seed.mjs` | Generated the fake guests in `supabase/campus/*.sql` | Node |
| `ops/` | A runbook query for signing everyone out | Historical |

Older plans and the original code walkthrough are in `docs/history/`. They describe earlier designs (single project, four projects) and parts are out of date: [ARCHITECTURE.md](../ARCHITECTURE.md) is the current description.
