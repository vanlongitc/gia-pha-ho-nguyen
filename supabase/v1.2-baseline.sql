-- Offline audit record. Keep the output private. Requires a privileged read session.
begin isolation level repeatable read read only;
select count(*) members, max(doi) generations,
  count(*) filter (where id in (id_bo,id_me,id_chong)) self_links,
  count(*) filter (where exists (
    select 1 from unnest(array[id_bo,id_me,id_chong]) x
    where nullif(trim(x),'') is not null and not exists
      (select 1 from public.members p where p.id=x)
  )) broken_links
from public.members;

with recursive ancestry as (
  select id, id_bo, array[id] path, false cycle_found from public.members
  union all
  select a.id, p.id_bo, a.path || p.id, p.id=any(a.path)
  from ancestry a join public.members p on p.id=a.id_bo
  where not a.cycle_found
)
select count(*) as cycles_on_legacy_path from ancestry where cycle_found;

with snapshot(kind, item) as (
  select 'members', (to_jsonb(m)-array['biet_danh','noi_an_tang','link_ban_do']) from public.members m
  union all select 'changes', to_jsonb(m) from public.member_changes m
  union all select 'requests', to_jsonb(m) from public.pending_requests m
  union all select 'confirmations', to_jsonb(m) from public.member_confirmations m
  union all select 'settings', to_jsonb(m) from public.app_settings m
  union all select 'media', (to_jsonb(m)-array['xoa_de_xuat_boi','xoa_de_xuat_luc']) from public.member_media m
  union all select 'stories', to_jsonb(m) from public.member_stories m
  union all select 'editions', to_jsonb(m) from public.print_editions m
  union all select 'exports', to_jsonb(m) from public.exports m
  union all select 'roles', jsonb_build_array(id, raw_app_meta_data->>'role') from auth.users
  union all select 'objects', jsonb_build_array(bucket_id,name,metadata) from storage.objects
)
select kind, count(*), encode(sha256(convert_to(string_agg(item::text, E'\n' order by item::text collate "C"),'UTF8')),'hex') as checksum
from snapshot group by kind order by kind;
commit;
