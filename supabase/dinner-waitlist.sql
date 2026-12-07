-- Charity Dinner waiting list. Opens by itself on the website once every seat is taken.
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run. Safe to run again.
create table if not exists site.dinner_waitlist (
  id uuid primary key default gen_random_uuid(),
  year int not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  first_name text not null default '',
  last_name text not null default '',
  email text not null,
  phone text not null default '',
  want text not null default 'seats' check (want in ('seats','tables')),
  qty int not null default 1 check (qty between 1 and 50),
  note text not null default '',
  status text not null default 'Waiting' check (status in ('Waiting','Offered','Got Seats','Removed')),
  contact_id uuid
);
create index if not exists dinner_waitlist_year on site.dinner_waitlist (year, created_at);
-- Only the website's own functions read or change this list (staff see it through Tickets & Tables).
alter table site.dinner_waitlist enable row level security;
grant all on site.dinner_waitlist to service_role;
