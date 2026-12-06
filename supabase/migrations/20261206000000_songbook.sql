-- AMZ Songbook: one private library per user (in practice: only the owner; sign-ups are off).
-- Rows carry the user's id; RLS lets a signed-in user see and change only their own rows. Anonymous: nothing.
-- updated_at comes from the server clock on every write, so devices sync by "changed since" without trusting their clocks.

create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

create table public.songs (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  slug text not null check (length(slug) between 1 and 200),
  meta jsonb not null,
  cho text not null default '',
  parts jsonb not null default '{}'::jsonb,
  deleted boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, slug)
);

create table public.takes (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  slug text not null check (length(slug) between 1 and 200),
  takes jsonb not null default '[]'::jsonb,
  deleted boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, slug)
);

create table public.playlists (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  list jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

create table public.settings (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create index songs_changed on public.songs (user_id, updated_at);
create index takes_changed on public.takes (user_id, updated_at);

do $$
declare t text;
begin
  foreach t in array array['songs', 'takes', 'playlists', 'settings'] loop
    execute format('create trigger touch before insert or update on public.%I for each row execute function public.touch_updated_at()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('create policy own_rows on public.%I for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
  end loop;
end $$;

-- Card pictures: a private bucket, one folder per user (<user id>/<slug>.jpg).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('artwork', 'artwork', false, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy artwork_own on storage.objects for all to authenticated
  using (bucket_id = 'artwork' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'artwork' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Server time for clock-offset estimates (lead/follow across devices).
create or replace function public.server_now() returns timestamptz
language sql stable set search_path = '' as $$ select now() $$;
revoke execute on function public.server_now() from anon;
grant execute on function public.server_now() to authenticated;
