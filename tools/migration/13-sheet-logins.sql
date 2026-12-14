-- Run in the HUB project's SQL editor after the final load. Gives the three Google Sheet logins their passwords.
-- Replace each password (letters and numbers only, 24 or more, a different one for each). Do not save passwords in this file.
alter role sheet_reader_vskp login password 'PUT-VSKP-PASSWORD-HERE';
alter role sheet_reader_blr  login password 'PUT-BLR-PASSWORD-HERE';
alter role sheet_reader_hyd  login password 'PUT-HYD-PASSWORD-HERE';
