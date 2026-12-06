-- A cover can be added before its video goes public (a scheduled YouTube premiere or release): publish_at is when it
-- appears for everyone. Until then only admins see it (marked "coming"). Null = public now.
alter table public.covers add column publish_at timestamptz;
drop policy everyone_reads on public.covers;
create policy everyone_reads on public.covers for select to authenticated
  using (publish_at is null or publish_at <= now() or (select public.is_admin()));
