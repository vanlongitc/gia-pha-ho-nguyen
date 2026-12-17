-- Apply after v1.1-extended-family.sql in the same release window.
begin;
do $guard$
begin
  if (select md5(replace(prosrc,chr(13),'')) from pg_proc
      where oid='public.save_members(jsonb)'::regprocedure) <> '4a0bffa1b6e70c5cd64bbdbc3f6a2bbf' then
    raise exception 'Unexpected save_members version';
  end if;
end $guard$;

-- Only the owner can call the legacy signature. A cached V1 cannot submit
-- a row with an unrecognized role silently coerced to xuat_dinh.
revoke execute on function public.save_members(jsonb) from public, anon, authenticated;
revoke insert, update, delete, truncate on public.members from public, anon, authenticated;
alter function public.save_members(jsonb) set search_path = pg_catalog, pg_temp;
alter function public.log_member_change() set search_path = pg_catalog, pg_temp;
alter function public.set_child_mother(text,jsonb,text,text,text) set search_path = pg_catalog, pg_temp;
revoke execute on function public.log_member_change() from public, anon, authenticated;
do $harden$
declare f regprocedure;
begin
  foreach f in array array[to_regprocedure('public.confirm_member(text,text,text,integer,text,text)'),
                            to_regprocedure('public.set_member_avatar(text,text,text)')] loop
    if f is not null then
      execute format('alter function %s set search_path = pg_catalog, pg_temp',f);
      execute format('revoke execute on function %s from public, anon',f);
    end if;
  end loop;
end $harden$;

create or replace function public.commit_family_v11(
  changes jsonb, removals jsonb, context_data jsonb
) returns jsonb language plpgsql security definer
set search_path = pg_catalog, pg_temp as $$
declare result jsonb; d jsonb;
begin
  if public.current_role_name() is distinct from 'admin' then
    raise exception 'Chi Admin duoc luu' using errcode='42501';
  end if;
  if jsonb_typeof(changes) is distinct from 'array' or jsonb_typeof(removals) is distinct from 'array'
    or exists (select 1 from jsonb_array_elements(changes || removals) e
               group by e->>'id' having count(*)>1 or nullif(trim(e->>'id'),'') is null) then
    raise exception 'Danh sách không hợp lệ hoặc trùng mã' using errcode='22023';
  end if;
  -- Serialize graph changes with concurrent individual writes as well.
  lock table public.members in share row exclusive mode;
  result := public.save_members(changes);
  if exists (select 1 from jsonb_array_elements(result) e where e->>'ok' is distinct from 'true')
    or jsonb_array_length(result) <> jsonb_array_length(changes) then
    raise exception 'Không lưu một phần. Hãy tải lại và kiểm tra phiên bản, vai trò, quan hệ.'
      using errcode='P0001', detail=result::text;
  end if;
  for d in select value from jsonb_array_elements(removals) loop
    update public.members set last_changed_by=coalesce(context_data->>'last_changed_by',''),
      last_change_source=coalesce(context_data->>'last_change_source','delete'),
      last_change_note=coalesce(context_data->>'last_change_note',''),
      last_batch_id=coalesce(context_data->>'last_batch_id',''),
      last_request_id=coalesce(context_data->>'last_request_id','')
    where id=d->>'id' and version=(d->>'expected_version')::integer;
    if not found then raise exception 'Phiên bản xóa đã thay đổi' using errcode='40001'; end if;
    delete from public.members where id=d->>'id';
  end loop;
  if exists (
    select 1 from public.members c
    left join public.members f on f.id=c.id_bo
    left join public.members m on m.id=c.id_me
    left join public.members s on s.id=c.id_chong
    where (c.id_bo<>'' and (f.id is null or f.doi+1<>c.doi or f.vai_tro='vo_dau'))
       or (c.id_me<>'' and (m.id is null or m.doi+1<>c.doi or m.vai_tro not in ('vo_dau','con_gai')))
       or (c.id_chong<>'' and (s.id is null or s.doi<>c.doi))
       or (c.vai_tro='con_re' and (s.vai_tro is distinct from 'con_gai' or c.gioi_tinh<>'Nam'))
       or (c.vai_tro='vo_dau' and c.id_chong<>'' and s.vai_tro<>'xuat_dinh')
       or (f.vai_tro='con_re' and c.id_me<>f.id_chong)
       or (m.vai_tro='con_gai' and f.id is distinct from m.id and f.id_chong is distinct from m.id)
       or c.vai_tro not in ('xuat_dinh','con_gai','vo_dau','con_re')
       or c.doi<1
  ) then raise exception 'Quan hệ không hợp lệ hoặc mất liên kết' using errcode='23514'; end if;
  return result;
end $$;
revoke all on function public.commit_family_v11(jsonb,jsonb,jsonb) from public, anon;
grant execute on function public.commit_family_v11(jsonb,jsonb,jsonb) to authenticated;

create or replace function public.record_export_v11(person_id text, context_data jsonb)
returns void language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if public.current_role_name() is distinct from 'admin' then raise insufficient_privilege; end if;
  update public.members set last_change_source='xac_nhan',
    last_changed_by=coalesce(context_data->>'last_changed_by',''),
    last_change_note=coalesce(context_data->>'last_change_note',''),
    last_batch_id=coalesce(context_data->>'last_batch_id',''),last_request_id=''
  where id=person_id;
  if not found then raise no_data_found; end if;
end $$;
revoke all on function public.record_export_v11(text,jsonb) from public, anon;
grant execute on function public.record_export_v11(text,jsonb) to authenticated;
commit;
