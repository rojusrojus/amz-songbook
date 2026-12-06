-- Other people, by invite only (public sign-up stays off). Everyone is an account in this one project; RLS keeps
-- each person's songs their own (see 20261206000000_songbook.sql).

-- Who may invite (and see the invite list): the owner. Each user can read only their own row, so the app can ask
-- "am I an admin?"; the invite function checks the same table with the secret key.
create table public.app_admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);
alter table public.app_admins enable row level security;
revoke all on public.app_admins from anon, authenticated;
grant select on public.app_admins to authenticated;
create policy own_row on public.app_admins for select to authenticated using (user_id = (select auth.uid()));
insert into public.app_admins (user_id)
select id from auth.users where id = '29498f1f-383b-4657-888b-34b523842c05'
on conflict do nothing;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.app_admins where user_id = (select auth.uid()))
$$;
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- Limits, so one account can't fill the free plan: 500 songs each (admins exempt), and a size cap per song.
alter table public.songs add constraint songs_cho_size check (length(cho) <= 100000);
alter table public.songs add constraint songs_meta_size check (pg_column_size(meta) <= 20000);
alter table public.songs add constraint songs_parts_size check (pg_column_size(parts) <= 200000);
alter table public.takes add constraint takes_size check (pg_column_size(takes) <= 200000);

create or replace function public.songs_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.deleted or (tg_op = 'UPDATE' and not old.deleted) then return new; end if;
  if exists (select 1 from public.app_admins where user_id = new.user_id) then return new; end if;
  -- An upsert of a song that is already there (an edit) is not a new song.
  if exists (select 1 from public.songs where user_id = new.user_id and slug = new.slug and not deleted) then return new; end if;
  if (select count(*) from public.songs where user_id = new.user_id and not deleted) >= 500 then
    raise exception 'Song limit reached: 500 songs per account.' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger songs_limit before insert or update of deleted on public.songs
  for each row execute function public.songs_limit();

-- Usage log from the web app: which buttons and views are used, and errors. Never lyrics or typed text (the app
-- records control labels only), and no song names. Devices can add rows; nobody reads them through the API
-- (the owner reads them in the Supabase dashboard).
create table public.events (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  at timestamptz not null default now(),
  device text not null check (device in ('web', 'mac')),
  kind text not null check (kind in ('click', 'change', 'key', 'view', 'error', 'session')),
  what text not null check (length(what) <= 120),
  view text check (length(view) <= 40),
  ms integer
);
create index events_user_at on public.events (user_id, at);
alter table public.events enable row level security;
revoke all on public.events from anon, authenticated;
grant insert on public.events to authenticated;
create policy own_rows on public.events for insert to authenticated with check (user_id = (select auth.uid()));
