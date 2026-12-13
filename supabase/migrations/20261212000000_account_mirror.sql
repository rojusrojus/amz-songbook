-- Account mirror: one account's songbook (songs, takes, playlists) is copied to another and kept up to date.
-- Used so the demo account (amz-demo@example.com) always shows the same songs as the main account
-- (vaidas@makselis.ca). One way only: main → demo. Edits made in the demo account are overwritten the next time
-- the same song changes in main. Settings (theme, view) are not copied.
create table public.account_mirrors (
  source_user uuid not null references auth.users (id) on delete cascade,
  target_user uuid not null references auth.users (id) on delete cascade,
  primary key (source_user, target_user),
  check (source_user <> target_user)
);
alter table public.account_mirrors enable row level security;
revoke all on public.account_mirrors from anon, authenticated; -- set up in SQL only

create or replace function public.mirror_songbook() returns trigger
language plpgsql security definer set search_path = '' as $$
declare t uuid;
begin
  for t in select target_user from public.account_mirrors where source_user = new.user_id loop
    if tg_table_name = 'songs' then
      insert into public.songs (user_id, slug, meta, cho, parts, deleted, art)
      values (t, new.slug, new.meta, new.cho, new.parts, new.deleted, new.art)
      on conflict (user_id, slug) do update set meta = excluded.meta, cho = excluded.cho, parts = excluded.parts,
        deleted = excluded.deleted, art = excluded.art;
    elsif tg_table_name = 'takes' then
      insert into public.takes (user_id, slug, takes, deleted) values (t, new.slug, new.takes, new.deleted)
      on conflict (user_id, slug) do update set takes = excluded.takes, deleted = excluded.deleted;
    elsif tg_table_name = 'playlists' then
      insert into public.playlists (user_id, list) values (t, new.list)
      on conflict (user_id) do update set list = excluded.list;
    end if;
  end loop;
  return new;
end $$;
revoke execute on function public.mirror_songbook() from public, anon, authenticated;

create trigger mirror after insert or update on public.songs for each row execute function public.mirror_songbook();
create trigger mirror after insert or update on public.takes for each row execute function public.mirror_songbook();
create trigger mirror after insert or update on public.playlists for each row execute function public.mirror_songbook();

-- Main → demo, starting now: the demo account's own songs are removed (marked deleted, so its devices drop them
-- too) and replaced by the main account's.
do $$
declare src uuid := (select id from auth.users where email = 'vaidas@makselis.ca');
declare dst uuid := (select id from auth.users where email = 'amz-demo@example.com');
begin
  if src is null or dst is null then return; end if;
  insert into public.account_mirrors values (src, dst) on conflict do nothing;
  update public.songs set deleted = true where user_id = dst and not deleted
    and slug not in (select slug from public.songs where user_id = src and not deleted);
  update public.takes set deleted = true where user_id = dst and not deleted
    and slug not in (select slug from public.takes where user_id = src and not deleted);
  -- Copy everything from main (main's own rows are left untouched, so its devices see no change).
  insert into public.songs (user_id, slug, meta, cho, parts, deleted, art)
    select dst, slug, meta, cho, parts, deleted, art from public.songs where user_id = src
  on conflict (user_id, slug) do update set meta = excluded.meta, cho = excluded.cho, parts = excluded.parts,
    deleted = excluded.deleted, art = excluded.art;
  insert into public.takes (user_id, slug, takes, deleted)
    select dst, slug, takes, deleted from public.takes where user_id = src
  on conflict (user_id, slug) do update set takes = excluded.takes, deleted = excluded.deleted;
  insert into public.playlists (user_id, list) select dst, list from public.playlists where user_id = src
  on conflict (user_id) do update set list = excluded.list;
end $$;
