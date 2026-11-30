-- READ-ONLY. Run in the SQL editor of the HUB project (the one that does Google sign-in). It changes nothing.
-- Result 1: how many hub users were created by each provider. Everything should be google.
select coalesce(raw_app_meta_data->>'provider', '(none)') as provider, count(*) as users
from auth.users group by 1 order by 2 desc;

-- Result 2: every hub user whose provider is NOT google. After migration 18 these people can no longer sign in.
-- Empty is the goal. If someone you need is listed, ask them to sign in with Google, or delete the row and let them sign in again with Google.
select id, email, raw_app_meta_data->>'provider' as provider, raw_app_meta_data->'providers' as providers, created_at, last_sign_in_at
from auth.users
where coalesce(raw_app_meta_data->>'provider', '') <> 'google'
order by created_at;
