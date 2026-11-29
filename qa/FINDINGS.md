# QA findings (local branch qa/extensive, never pushed)

Rules: no push, no deploy. One failing test first, then the fix. Report big or design-changing items before fixing.

| # | Area | Finding | Status |
|---|------|---------|--------|
| 1 | Users import | A tab-separated paste (from a sheet) that included the "# Adding people" note row, or whose Role heading had a comma, was split on commas, so every row failed. Separator is now picked from the first real line, ignoring quoted text and # rows. Tests added for CSV, TSV with/without note, semicolons, BOM+CRLF, names with commas. | fixed (local) |
