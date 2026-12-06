-- Lead/follow across the internet (step 4): each account has one private Realtime channel, "play:<user id>", that
-- carries the leader's playback state. Only that user's signed-in devices can join it, listen and send.
create policy "play channel: own devices listen" on realtime.messages for select to authenticated
  using (realtime.topic() = 'play:' || (select auth.uid())::text and extension = 'broadcast');
create policy "play channel: own devices send" on realtime.messages for insert to authenticated
  with check (realtime.topic() = 'play:' || (select auth.uid())::text and extension = 'broadcast');
