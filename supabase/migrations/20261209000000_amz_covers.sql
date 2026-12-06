-- AMZ covers: links to the owner's own YouTube cover videos, shown to every account (Library → AMZ covers, and a
-- "▶ AMZ cover" link on the stage when a song matches). Links only: no lyrics or chords. Everyone signed in can read;
-- only admins (app_admins, see 20261208000000) add, change or remove.
create table public.covers (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(title) between 1 and 200),
  artist text not null default '' check (length(artist) <= 200),
  youtube_id text not null unique check (youtube_id ~ '^[A-Za-z0-9_-]{11}$'),
  released_on date,
  created_at timestamptz not null default now()
);
alter table public.covers enable row level security;
revoke all on public.covers from anon, authenticated;
grant select, insert, update, delete on public.covers to authenticated;
create policy everyone_reads on public.covers for select to authenticated using (true);
create policy admins_add on public.covers for insert to authenticated with check ((select public.is_admin()));
create policy admins_change on public.covers for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy admins_remove on public.covers for delete to authenticated using ((select public.is_admin()));
