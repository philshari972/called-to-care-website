-- Support Night Volunteers: who is serving at each Support Night, where they are assigned, and what was sent to them.
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run. Safe to run again.
-- Who can use it: anyone whose role can open "Volunteers" (Owner, Staff and Volunteer Coordinator by default).

-- The childcare areas a volunteer can be assigned to (shared by every night; edit them in the admin).
create table if not exists site.night_areas (
  name text primary key,
  sort int not null default 0,
  needed int not null default 0          -- how many volunteers you want here each night (0 = no target)
);
insert into site.night_areas (name, sort, needed) values
  ('Babies', 1, 0), ('Toddlers', 2, 0), ('Big Kids 1', 3, 0), ('Big Kids 2', 4, 0), ('Floater', 5, 0), ('Ornament Makers', 6, 6)
on conflict (name) do nothing;

create table if not exists site.night_volunteers (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references site.events(id) on delete cascade,
  contact_id uuid references site.contacts(id) on delete set null,
  first_name text not null default '',
  last_name text not null default '',
  phone text not null default '',
  email text not null default '',
  area text not null default '',         -- '' = not assigned yet
  status text not null default 'Confirmed' check (status in ('Signed up','Confirmed','Can''t make it')),
  text_ok boolean not null default false, -- they said yes to text messages
  notes text not null default '',
  source text not null default 'Added by staff',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists night_volunteers_event_ix on site.night_volunteers (event_id);

-- What was sent to the team for a night (the sending itself happens on the server).
create table if not exists site.night_messages (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references site.events(id) on delete cascade,
  channel text not null check (channel in ('email','text')),
  subject text not null default '',
  body text not null default '',
  sent int not null default 0,
  failed int not null default 0,
  sent_by text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists night_messages_event_ix on site.night_messages (event_id, created_at desc);

alter table site.night_areas enable row level security;
alter table site.night_volunteers enable row level security;
alter table site.night_messages enable row level security;
grant select, insert, update, delete on site.night_areas, site.night_volunteers to authenticated;
grant select on site.night_messages to authenticated;
grant all on site.night_areas, site.night_volunteers, site.night_messages to service_role;

do $$ declare t text; begin
  foreach t in array array['night_areas','night_volunteers'] loop
    execute format('drop policy if exists r on site.%I', t);
    execute format('create policy r on site.%I for select to authenticated using (site.level_for(''volunteers'') >= 1)', t);
    execute format('drop policy if exists w on site.%I', t);
    execute format('create policy w on site.%I for all to authenticated using (site.level_for(''volunteers'') = 3) with check (site.level_for(''volunteers'') = 3)', t);
  end loop;
  drop policy if exists r on site.night_messages;
  create policy r on site.night_messages for select to authenticated using (site.level_for('volunteers') >= 1);
end $$;
