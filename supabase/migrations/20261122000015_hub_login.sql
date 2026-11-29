-- Migration 15: sign-in through the hub.
--
-- Everyone signs in at the hub project (Google). The campus project trusts the hub's token (Supabase Third-Party Auth) and
-- asks whoami() "am I on your staff list?". The token's sub is the hub's user id, which is not a row in this project's
-- auth.users, so the link from staff_users to auth.users goes. auth.uid() keeps returning the token's sub, so every
-- policy and helper that matches staff_users.auth_user_id to auth.uid() keeps working unchanged.
--
-- whoami() only accepts a token issued by the hub (event_settings.hub_issuer) with a verified email. Without that check,
-- anyone able to create an account on this project directly (for example with email and password) could claim a staff
-- email address. An empty hub_issuer therefore means nobody gets in.

do $$
declare c text;
begin
  for c in select conname from pg_constraint
           where conrelid = 'staff_users'::regclass and contype = 'f' and confrelid = 'auth.users'::regclass
  loop
    execute format('alter table staff_users drop constraint %I', c);
  end loop;
end $$;

alter table event_settings add column if not exists hub_issuer text;   -- e.g. https://<hub>.supabase.co/auth/v1 ; the token's iss claim

create or replace function whoami() returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); claims jsonb := coalesce(auth.jwt(), '{}'::jsonb); hub text; em text; s staff_users;
begin
  if uid is null then return null; end if;
  select hub_issuer into hub from event_settings;
  if hub is null or btrim(hub) = '' or claims->>'iss' is distinct from hub then return null; end if;
  if coalesce(claims->'user_metadata'->>'email_verified', 'false') <> 'true' then return null; end if;
  em := lower(btrim(claims->>'email'));
  if em is null or em = '' then return null; end if;
  select * into s from staff_users where email = em;
  if not found then return null; end if;
  if not s.active then return jsonb_build_object('active', false); end if;
  -- The hub user id is the link. A row linked earlier (to this project's own login) is relinked to the hub's id.
  update staff_users set auth_user_id = uid, last_seen_at = now() where id = s.id returning * into s;
  return jsonb_build_object('id', s.id, 'email', s.email, 'role', s.role, 'active', true,
                            'name', coalesce(s.display_name, split_part(s.email::text, '@', 1)));
end $$;
