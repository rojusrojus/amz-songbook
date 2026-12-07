-- Who may use the songbook: people the owner invited (as before), and subscribers of the AMZ YouTube channel who
-- sign in with Google. A Google sign-in makes an account, but the account can't read or write anything until the
-- "subscriber" function has checked the subscription (and again every 30 days). Free: no payment anywhere.

create table public.members (
  user_id uuid primary key references auth.users (id) on delete cascade,
  via text not null check (via in ('invite', 'subscriber')),
  checked_at timestamptz not null default now(),
  -- Subscribers: until when this check counts (null for invited people: no expiry).
  valid_until timestamptz
);
alter table public.members enable row level security;
revoke all on public.members from anon, authenticated;
grant select on public.members to authenticated;
create policy own_row on public.members for select to authenticated using (user_id = (select auth.uid()));

-- Everyone who has an account today was invited (or is the owner).
insert into public.members (user_id, via)
select id, 'invite' from auth.users
on conflict do nothing;

create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.app_admins where user_id = (select auth.uid()))
      or exists (select 1 from public.members where user_id = (select auth.uid()) and (valid_until is null or valid_until > now()))
$$;
revoke execute on function public.is_member() from public, anon;
grant execute on function public.is_member() to authenticated;

-- Own rows, and only while a member.
alter policy own_rows on public.songs using (user_id = (select auth.uid()) and (select public.is_member())) with check (user_id = (select auth.uid()) and (select public.is_member()));
alter policy own_rows on public.takes using (user_id = (select auth.uid()) and (select public.is_member())) with check (user_id = (select auth.uid()) and (select public.is_member()));
alter policy own_rows on public.playlists using (user_id = (select auth.uid()) and (select public.is_member())) with check (user_id = (select auth.uid()) and (select public.is_member()));
alter policy own_rows on public.settings using (user_id = (select auth.uid()) and (select public.is_member())) with check (user_id = (select auth.uid()) and (select public.is_member()));
alter policy own_rows on public.events with check (user_id = (select auth.uid()) and (select public.is_member()));
alter policy everyone_reads on public.covers using ((select public.is_member()) and (publish_at is null or publish_at <= now() or (select public.is_admin())));
alter policy artwork_own on storage.objects
  using (bucket_id = 'artwork' and (storage.foldername(name))[1] = ((select auth.uid()))::text and (select public.is_member()))
  with check (bucket_id = 'artwork' and (storage.foldername(name))[1] = ((select auth.uid()))::text and (select public.is_member()));
alter policy "play channel: own devices listen" on realtime.messages
  using (realtime.topic() = 'play:' || (select auth.uid())::text and extension = 'broadcast' and (select public.is_member()));
alter policy "play channel: own devices send" on realtime.messages
  with check (realtime.topic() = 'play:' || (select auth.uid())::text and extension = 'broadcast' and (select public.is_member()));
