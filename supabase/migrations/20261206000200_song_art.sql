-- The picture a song's card uses: the choice (credit, which one of how many, image type) or {"none": true}.
-- The image itself is in the private artwork bucket at <user id>/<slug>.img.
alter table public.songs add column art jsonb;
