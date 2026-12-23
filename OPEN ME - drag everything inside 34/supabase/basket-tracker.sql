-- Basket Tracker: one list of every auction basket for the Charity Dinner.
--   Website baskets (site.baskets) gain who on the committee is responsible and a note. "Collected" is the received_at they already have.
--   Other baskets (promised to us, not on the website) live in site.basket_extras.
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run. Safe to run again. Run donor-baskets.sql and baskets-buynow-raffles.sql first.
alter table site.baskets add column if not exists committee_member text not null default '';
alter table site.baskets add column if not exists track_notes text not null default '';

create table if not exists site.basket_extras (
  id uuid primary key default gen_random_uuid(),
  year int not null,
  title text not null,
  description text not null default '',        -- what is in it
  donor_name text not null default '',
  donor_contact text not null default '',      -- phone or email, however we reach them
  est_value numeric(10,2),
  committee_member text not null default '',
  received_at timestamptz,                     -- we have the basket in hand
  notes text not null default '',
  created_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists basket_extras_year on site.basket_extras (year, created_at);
-- Only the website's own functions read or change these (staff use the Basket Tracker in the dashboard).
alter table site.basket_extras enable row level security;
grant all on site.basket_extras to service_role;

notify pgrst, 'reload schema';
