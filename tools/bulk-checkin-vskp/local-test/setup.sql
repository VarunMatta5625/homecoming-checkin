-- Local test only: minimal vskp schema matching the hub shape the scripts use.
create extension if not exists pgcrypto;
create type app_role as enum ('volunteer','staff','admin','dev');
create type ynm as enum ('no','yes','maybe');
create schema vskp;

create table vskp.staff_users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  role app_role not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table vskp.event_settings (
  campus_code text not null default 'VSKP',
  is_live boolean not null default false,
  security_step boolean not null default false,
  event_date date not null default '2026-12-12'
);
insert into vskp.event_settings default values;

create table vskp.counters (code text primary key, kind text not null, active boolean not null default true);
insert into vskp.counters values ('GATE-1','gate',true), ('DINNER-1','dinner',true), ('GATE-9','gate',false);

create table vskp.parties (
  id uuid primary key,
  n int not null,
  spouse ynm not null default 'no',
  children int not null default 0,
  parents int not null default 0,
  extra_spouse int not null default 0,
  extra_kids int not null default 0,
  deleted_at timestamptz
);

create table vskp.scan_events (
  id uuid primary key,
  seq bigint generated always as identity,
  party_id uuid not null references vskp.parties(id),
  checkpoint text not null,
  action text not null default 'pass',
  qty int not null default 0,
  n_alumnus int not null default 0,
  n_spouse int not null default 0,
  n_kids int not null default 0,
  n_parents int not null default 0,
  voids_event_id uuid references vskp.scan_events(id),
  reason text,
  override_reason text,
  method text not null,
  actor_id uuid not null references vskp.staff_users(id),
  counter text references vskp.counters(code),
  device_id uuid not null,
  client_at timestamptz not null,
  received_at timestamptz not null default now(),
  app_version text,
  check (qty = n_alumnus + n_spouse + n_kids + n_parents),
  check (action = 'pass' or (voids_event_id is not null and reason is not null))
);

create table vskp.audit_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor_id uuid,
  table_name text not null,
  row_id text not null,
  action text not null,
  before jsonb,
  after jsonb,
  reason text
);

create view vskp.party_state as
with live as (
  select e.* from vskp.scan_events e
  where e.action = 'pass'
    and not exists (select 1 from vskp.scan_events v where v.action = 'void' and v.voids_event_id = e.id)
),
st as (
  select party_id, checkpoint, sum(n_alumnus)::int a, sum(n_spouse)::int s, sum(n_kids)::int k,
         sum(n_parents)::int pa, min(client_at) first_at
  from live group by 1, 2
)
select p.id as party_id,
  (coalesce(en.a + en.s + en.k + en.pa, 0) > 0)             as entered,
  en.first_at                                               as entered_at,
  en.a + en.s + en.k + en.pa                                as headcount,
  coalesce(sc.a, 0) as security_alumnus, coalesce(sc.s, 0) as security_spouse, coalesce(sc.k, 0) as security_kids, coalesce(sc.pa, 0) as security_parents,
  coalesce(en.a, 0) as entry_alumnus,    coalesce(en.s, 0) as entry_spouse,    coalesce(en.k, 0) as entry_kids,    coalesce(en.pa, 0) as entry_parents,
  coalesce(dn.a, 0) as dinner_alumnus,   coalesce(dn.s, 0) as dinner_spouse,   coalesce(dn.k, 0) as dinner_kids,   coalesce(dn.pa, 0) as dinner_parents
from vskp.parties p
left join st sc on sc.party_id = p.id and sc.checkpoint = 'security'
left join st en on en.party_id = p.id and en.checkpoint = 'entry'
left join st dn on dn.party_id = p.id and dn.checkpoint = 'dinner'
where p.deleted_at is null;

insert into vskp.staff_users (email, role) values ('admin@example.test','admin');
insert into vskp.parties (id, n, spouse, children, parents, extra_spouse, extra_kids)
select gen_random_uuid(), i,
  case when i % 3 = 0 then 'yes'::ynm else 'no'::ynm end,
  i % 4,
  (i % 5) % 3,
  case when i % 11 = 0 then 1 else 0 end,
  case when i % 7 = 0 then 1 else 0 end
from generate_series(1, 600) i;

-- Pre-enter parties 1..400 with their registered family; pre-dinner 1..50.
insert into vskp.scan_events (id, party_id, checkpoint, qty, n_alumnus, n_spouse, n_kids, n_parents,
                              method, actor_id, counter, device_id, client_at, app_version)
select gen_random_uuid(), p.id, 'entry',
  1 + (case when p.spouse <> 'no' then 1 else 0 end) + p.extra_spouse + p.children + p.extra_kids + p.parents,
  1, (case when p.spouse <> 'no' then 1 else 0 end) + p.extra_spouse,
  p.children + p.extra_kids, p.parents,
  'qr', (select id from vskp.staff_users limit 1), 'GATE-1', gen_random_uuid(),
  now() - interval '3 hours', 'test-seed'
from vskp.parties p where p.n <= 400;

insert into vskp.scan_events (id, party_id, checkpoint, qty, n_alumnus, n_spouse, n_kids, n_parents,
                              method, actor_id, counter, device_id, client_at, app_version)
select gen_random_uuid(), p.id, 'dinner',
  1 + (case when p.spouse <> 'no' then 1 else 0 end) + p.extra_spouse + p.children + p.extra_kids + p.parents,
  1, (case when p.spouse <> 'no' then 1 else 0 end) + p.extra_spouse,
  p.children + p.extra_kids, p.parents,
  'qr', (select id from vskp.staff_users limit 1), 'DINNER-1', gen_random_uuid(),
  now() - interval '1 hour', 'test-seed'
from vskp.parties p where p.n <= 50;
