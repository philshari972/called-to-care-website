-- Scheduled emails: a draft can carry the time it should send itself.
-- Run once in Supabase: SQL Editor -> New query -> paste -> Run. Safe to run again. Run email-system.sql first.
alter table site.email_campaigns add column if not exists scheduled_at timestamptz;
create index if not exists email_campaigns_scheduled on site.email_campaigns (scheduled_at) where scheduled_at is not null;
