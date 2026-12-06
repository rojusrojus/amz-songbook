-- Functions are executable by PUBLIC by default: server_now is for signed-in devices only.
revoke execute on function public.server_now() from public;
revoke execute on function public.touch_updated_at() from public, anon, authenticated;
grant execute on function public.server_now() to authenticated;
