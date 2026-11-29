-- Board Votes: attach images or files to a question. Run once in Supabase after board-votes.sql. Safe to run again.
-- Files are private: only vote admins can add, see or remove them in the admin, and a board member can open them
-- only through their own private voting link.

create table if not exists site.vote_files (
  id uuid primary key default gen_random_uuid(),
  vote_id uuid not null references site.votes(id) on delete cascade,
  name text not null default '',
  path text not null,
  mime text not null default '',
  size int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists vote_files_vote_ix on site.vote_files (vote_id);
alter table site.vote_files enable row level security;
revoke all on site.vote_files from anon, authenticated;
grant select, insert, delete on site.vote_files to authenticated;
grant all on site.vote_files to service_role;
drop policy if exists va on site.vote_files;
create policy va on site.vote_files for all to authenticated using (site.is_vote_admin()) with check (site.is_vote_admin());

do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit)
    values ('board-files', 'board-files', false, 20971520)
    on conflict (id) do update set public = false, file_size_limit = 20971520;
    drop policy if exists "board files: vote admins view" on storage.objects;
    create policy "board files: vote admins view" on storage.objects for select to authenticated using (bucket_id = 'board-files' and site.is_vote_admin());
    drop policy if exists "board files: vote admins add" on storage.objects;
    create policy "board files: vote admins add" on storage.objects for insert to authenticated with check (bucket_id = 'board-files' and site.is_vote_admin());
    drop policy if exists "board files: vote admins remove" on storage.objects;
    create policy "board files: vote admins remove" on storage.objects for delete to authenticated using (bucket_id = 'board-files' and site.is_vote_admin());
  end if;
end $$;
