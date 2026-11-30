-- Migration 18: whoami() no longer trusts user_metadata. A person can write their own user_metadata (supabase.auth.updateUser({ data })),
-- so "user_metadata.email_verified = true" proved nothing: anyone who could sign up on the hub with an email and password could claim a
-- listed staff email. app_metadata is written only by the auth server (never by the user), and its "provider" is how the account was
-- created. Only accounts created through Google (whose email Google has verified) are accepted. Safe to apply at any time: the app only
-- offers Google sign-in. Hub-side hardening (Email provider off, Secure email change on) is still recommended on top of this.
create or replace function whoami() returns jsonb language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid(); claims jsonb := coalesce(auth.jwt(), '{}'::jsonb); hub text; em text; s staff_users;
begin
  if uid is null then return null; end if;
  select hub_issuer into hub from event_settings;
  if hub is null or btrim(hub) = '' or claims->>'iss' is distinct from hub then return null; end if;
  if coalesce(claims->'app_metadata'->>'provider', '') <> 'google' then return null; end if;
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
