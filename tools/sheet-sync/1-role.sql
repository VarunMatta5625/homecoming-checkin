-- Login used only by the Google Sheet copy. It can read nothing until a later step grants it.
-- Replace the password (letters and numbers only, 24 or more), then run in the campus SQL editor.
-- Do not save the password in this file. To remove the login: drop role sheet_reader;
create role sheet_reader login password 'PUT-A-LONG-PASSWORD-HERE';
