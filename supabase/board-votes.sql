-- Board Votes: ask the board a Yes / No question, each member votes once from a private link,
-- and only the people listed in site.vote_admins can open the section or see any result.
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run. Safe to run again.

-- Who may open Board Votes and read results. Not editable from the admin, on purpose:
-- to change it, add or remove a row here in the SQL Editor.
create table if not exists site.vote_admins (email text primary key);
insert into site.vote_admins (email) values ('phil@wearecalledtocare.com') on conflict do nothing;

create or replace function site.is_vote_admin() returns boolean
language sql stable security definer set search_path = site, public as $$
  select exists (select 1 from site.vote_admins a where lower(a.email) = lower(coalesce(auth.jwt() ->> 'email', ''))) $$;
revoke all on function site.is_vote_admin() from public, anon;
grant execute on function site.is_vote_admin() to authenticated, service_role;

create table if not exists site.board_members (
  id uuid primary key default gen_random_uuid(),
  name text not null default '',
  email text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists site.votes (
  id uuid primary key default gen_random_uuid(),
  question text not null,
  details text not null default '',
  secret boolean not null default false,     -- true = you see the totals and who has voted, but not who voted which way
  status text not null default 'open' check (status in ('open','closed')),
  created_by text not null default '',
  created_at timestamptz not null default now(),
  closed_at timestamptz
);

-- One row per board member per question. The token is the private link.
create table if not exists site.vote_ballots (
  id uuid primary key default gen_random_uuid(),
  vote_id uuid not null references site.votes(id) on delete cascade,
  member_id uuid references site.board_members(id) on delete set null,
  member_name text not null default '',
  member_email text not null default '',
  token uuid not null default gen_random_uuid(),
  sent_at timestamptz,
  voted_at timestamptz,
  choice text check (choice in ('yes','no')),   -- stays empty on a secret ballot
  unique (vote_id, member_id)
);
create unique index if not exists vote_ballots_token_uq on site.vote_ballots (token);

-- Secret ballots: the choice is kept here with nothing that ties it to a person or a time.
create table if not exists site.vote_secret (
  id uuid primary key default gen_random_uuid(),
  vote_id uuid not null references site.votes(id) on delete cascade,
  choice text not null check (choice in ('yes','no'))
);
create index if not exists vote_secret_vote_ix on site.vote_secret (vote_id);

alter table site.vote_admins enable row level security;
alter table site.board_members enable row level security;
alter table site.votes enable row level security;
alter table site.vote_ballots enable row level security;
alter table site.vote_secret enable row level security;
revoke all on site.vote_admins, site.board_members, site.votes, site.vote_ballots, site.vote_secret from anon, authenticated;
grant select, insert, update, delete on site.board_members, site.votes, site.vote_ballots to authenticated;
grant select on site.vote_secret to authenticated;
grant all on site.vote_admins, site.board_members, site.votes, site.vote_ballots, site.vote_secret to service_role;

do $$ declare t text; begin
  foreach t in array array['board_members','votes','vote_ballots'] loop
    execute format('drop policy if exists va on site.%I', t);
    execute format('create policy va on site.%I for all to authenticated using (site.is_vote_admin()) with check (site.is_vote_admin())', t);
  end loop;
  drop policy if exists va on site.vote_secret;
  create policy va on site.vote_secret for select to authenticated using (site.is_vote_admin());
end $$;

-- A vote is cast in one step so nobody can vote twice, even by tapping twice or opening two tabs. Server only.
-- Returns: 'ok', 'already', 'closed' or 'missing'.
create or replace function site.cast_vote(p_token uuid, p_choice text) returns text
language plpgsql security definer set search_path = site, public as $$
declare b site.vote_ballots; v site.votes;
begin
  if p_choice not in ('yes','no') then return 'missing'; end if;
  select * into b from site.vote_ballots where token = p_token for update;
  if b.id is null then return 'missing'; end if;
  select * into v from site.votes where id = b.vote_id;
  if b.voted_at is not null then return 'already'; end if;
  if v.status <> 'open' then return 'closed'; end if;
  if v.secret then
    update site.vote_ballots set voted_at = date_trunc('day', now()) where id = b.id;   -- the day only, so timing cannot be matched to a choice
    insert into site.vote_secret (vote_id, choice) values (v.id, p_choice);
  else
    update site.vote_ballots set voted_at = now(), choice = p_choice where id = b.id;
  end if;
  return 'ok';
end $$;
revoke all on function site.cast_vote(uuid, text) from public, anon, authenticated;
grant execute on function site.cast_vote(uuid, text) to service_role;
