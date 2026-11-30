-- Migration 20: the pass prefix lives in event_settings, next to the event name and the batch-year range.
--  Before, "GH26" was written into the pass-code generator and into the app. Now each project says what its passes start with
--  (default GH26, so nothing changes), the generator reads it, and get_settings hands it to the app, which builds the QR text
--  (PREFIX:token), the pass code (PREFIX-XXXXX) and the manual-entry hint from it.
--  Codes already issued keep their prefix. Safe to apply at any time; the app falls back to GH26 until it has the setting.

alter table event_settings
  add column pass_prefix text not null default 'GH26' check (pass_prefix ~ '^[A-Z0-9]{2,6}$');

-- Same generator as migration 7, with the prefix taken from the settings row.
create or replace function _pass_code_candidate() returns text language plpgsql volatile set search_path = public as $$
declare alphabet constant text := '23456789ABCDEFGHJKMNPQRSTVWXYZ'; b bytea := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
  c text := (select pass_prefix from event_settings limit 1) || '-'; i int;
begin
  for i in 0..4 loop c := c || substr(alphabet, get_byte(b, i) % 30 + 1, 1); end loop;
  return c;
end $$;

create or replace function get_settings() returns jsonb language plpgsql stable security definer set search_path = public as $$
declare e event_settings;
begin
  perform _require_staff();
  select * into e from event_settings;
  return jsonb_build_object('campusCode', e.campus_code, 'campusName', e.campus_name, 'eventName', e.event_name,
    'eventDate', e.event_date, 'venue', e.venue, 'securityStep', e.security_step, 'minBatchYear', e.min_batch_year,
    'maxBatchYear', e.max_batch_year, 'schools', e.schools, 'isLive', e.is_live, 'passPrefix', e.pass_prefix);
end $$;
