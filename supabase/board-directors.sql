-- Board of Directors: archive of past votes, meetings and minutes, a document library, and a fuller roster.
-- Run once in Supabase after board-votes.sql and board-vote-files.sql. Safe to run again.
-- Same privacy as Board Votes: only people listed in site.vote_admins can read or change any of it.

alter table site.votes add column if not exists archived_at timestamptz;

alter table site.board_members add column if not exists office text not null default '';
alter table site.board_members add column if not exists phone text not null default '';
alter table site.board_members add column if not exists address text not null default '';
alter table site.board_members add column if not exists term_start date;
alter table site.board_members add column if not exists term_end date;
alter table site.board_members add column if not exists notes text not null default '';

create table if not exists site.board_meetings (
  id uuid primary key default gen_random_uuid(),
  title text not null default 'Board Meeting',
  meeting_at timestamptz not null,
  location text not null default '',
  attendees text not null default '',
  minutes text not null default '',
  minutes_approved boolean not null default false,
  notes text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists board_meetings_at_ix on site.board_meetings (meeting_at desc);

-- Files: the document library, plus agendas and minutes attached to a meeting. Stored in the private board-files folder.
create table if not exists site.board_docs (
  id uuid primary key default gen_random_uuid(),
  title text not null default '',
  category text not null default 'Other',
  kind text not null default 'document' check (kind in ('document','agenda','minutes')),
  meeting_id uuid references site.board_meetings(id) on delete cascade,
  name text not null default '',
  path text not null,
  mime text not null default '',
  size int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists board_docs_meeting_ix on site.board_docs (meeting_id);

alter table site.board_meetings enable row level security;
alter table site.board_docs enable row level security;
revoke all on site.board_meetings, site.board_docs from anon, authenticated;
grant select, insert, update, delete on site.board_meetings, site.board_docs to authenticated;
grant all on site.board_meetings, site.board_docs to service_role;
do $$ declare t text; begin
  foreach t in array array['board_meetings','board_docs'] loop
    execute format('drop policy if exists va on site.%I', t);
    execute format('create policy va on site.%I for all to authenticated using (site.is_vote_admin()) with check (site.is_vote_admin())', t);
  end loop;
end $$;
