-- Additive migration for a verified Gia Pha V1 or V1.1 database.
begin;
do $guard$
declare fingerprint text;
begin
  select md5(replace(prosrc,chr(13),'')) into strict fingerprint
  from pg_proc where oid='public.save_members(jsonb)'::regprocedure;
  if fingerprint not in ('7a4be4b7f6cbf951b27e385b7e14f9b8','4a0bffa1b6e70c5cd64bbdbc3f6a2bbf','f1ce1c5e32086536027efa0ec0a99a7c')
     or not exists (select from pg_class where oid='public.members'::regclass and relrowsecurity)
     or (select count(*) from information_schema.columns
         where table_schema='public' and table_name='members'
           and column_name in ('id_bo','id_me','id_chong','xac_nhan','version')) <> 5 then
    raise exception 'Unexpected genealogy schema or save_members fingerprint';
  end if;
end $guard$;
alter table public.members add column if not exists biet_danh text not null default '';
alter table public.members add column if not exists noi_an_tang text not null default '';
alter table public.members add column if not exists link_ban_do text not null default '';


alter table public.member_media drop constraint if exists member_media_kind_check;
alter table public.member_media add constraint member_media_kind_check
  check (kind in ('avatar','photo','audio','mo'));
create or replace function public.save_members(rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r jsonb;
  r_id text;
  r_expected_version integer;
  v_new_version integer;
  v_current_version integer;
  v_ord bigint;
  v_doi integer;
  v_vai_tro text;
  v_id_bo text;
  v_id_chong text;
  v_id_me text;
  v_note text;
  v_rule text;
  v_msg text;
  ref_vai_tro text;
  ref_doi integer;
  v_seen text[];
  v_cur text;
  v_next text;
  results jsonb := '[]'::jsonb;
begin
  if public.current_role_name() <> 'admin' then
    raise exception 'Chi Admin duoc luu';
  end if;
  -- rows null / không phải mảng -> không có gì để lưu.
  if rows is null or jsonb_typeof(rows) <> 'array' then
    return results;
  end if;

  for r, v_ord in
    select elem.value, elem.ord
    from jsonb_array_elements(rows) with ordinality as elem(value, ord)
    order by elem.ord
  loop
    r_id := coalesce(r ->> 'id', '');
    r_expected_version := nullif(r ->> 'expected_version', '')::integer;
    v_new_version := null;
    v_current_version := null;

    -- Mục 3: kiểm tra R1/R2/R3/R7 phía máy chủ. Vi phạm -> không ghi
    -- dòng này, trả reason='data_rule' kèm rule + message. Admin bỏ qua
    -- có lý do: last_change_note chứa tiền tố "[Bỏ qua R3 <id>: ...]"
    -- (app ghi) thì cho qua đúng quy tắc đó, lý do nằm trong nhật ký.
    v_doi := coalesce(nullif(r ->> 'doi', '')::integer, 1);
    v_vai_tro := coalesce(r ->> 'vai_tro', 'xuat_dinh');
    v_id_bo := coalesce(r ->> 'id_bo', '');
    v_id_chong := coalesce(r ->> 'id_chong', '');
    v_id_me := coalesce(r ->> 'id_me', '');
    v_note := coalesce(r ->> 'last_change_note', '');
    v_rule := null;
    v_msg := null;

    -- R1: thiếu id / trùng id trong cùng đợt ghi.
    if r_id = '' then
      v_rule := 'R1'; v_msg := 'Thiếu id.';
    elsif v_id_bo = r_id and r_id <> '' then
      v_rule := 'R7'; v_msg := 'Tự làm bố/mẹ của chính mình (vòng lặp bố-con).';
    end if;

    -- R2/R3: chồng (vợ) hoặc bố (con). Tra người tham chiếu trong đợt
    -- ghi trước (nhập CSV thêm cả bố lẫn con), không có mới tra bảng.
    if v_rule is null and v_vai_tro in ('vo_dau','con_re') then
      if v_id_chong = '' then
        v_rule := 'R2'; v_msg := 'Chưa nối vợ/chồng.';
      else
        select e.value ->> 'vai_tro', nullif(e.value ->> 'doi', '')::integer
          into ref_vai_tro, ref_doi
          from jsonb_array_elements(rows) as e(value)
          where e.value ->> 'id' = v_id_chong limit 1;
        if not found then
          select vai_tro, doi into ref_vai_tro, ref_doi
            from public.members where id = v_id_chong;
        end if;
        if ref_vai_tro is null then
          v_rule := 'R2'; v_msg := 'id_chong "' || v_id_chong || '" không tồn tại.';
        elsif ref_vai_tro <> (case when v_vai_tro = 'con_re' then 'con_gai' else 'xuat_dinh' end) then
          v_rule := 'R2'; v_msg := 'Sai vai trò vợ/chồng.';
        elsif ref_doi <> v_doi then
          v_rule := 'R3'; v_msg := 'Vợ chồng phải cùng đời.';
        end if;
      end if;
    elsif v_rule is null and v_doi > 1 then
      if v_id_bo = '' then
        v_rule := 'R2'; v_msg := 'Đời ' || v_doi || ' chưa gắn id_bo.';
      else
        select e.value ->> 'vai_tro', nullif(e.value ->> 'doi', '')::integer
          into ref_vai_tro, ref_doi
          from jsonb_array_elements(rows) as e(value)
          where e.value ->> 'id' = v_id_bo limit 1;
        if not found then
          select vai_tro, doi into ref_vai_tro, ref_doi
            from public.members where id = v_id_bo;
        end if;
        if ref_vai_tro is null then
          v_rule := 'R2'; v_msg := 'id_bo "' || v_id_bo || '" không tồn tại.';
        elsif ref_vai_tro = 'vo_dau' then
          v_rule := 'R2'; v_msg := 'Bố "' || v_id_bo || '" là vo_dau, sai vai trò.';
        elsif ref_doi <> v_doi - 1 then
          -- bố con_gai = nối theo mẹ (HỢI-HOA): hợp lệ, vẫn kiểm đời.
          v_rule := 'R3';
          v_msg := 'Đời con (' || v_doi || ') khác đời bố/mẹ + 1 (' || (ref_doi + 1) || ').';
        end if;
      end if;
    end if;

    -- R2/R3: mẹ (id_me). Mẹ không phải vợ của bố chỉ cảnh báo phía app,
    -- máy chủ không chặn.
    if v_rule is null and v_id_me <> '' then
      if v_id_me = r_id then
        v_rule := 'R2'; v_msg := 'id_me trỏ về chính mình.';
      else
        select e.value ->> 'vai_tro', nullif(e.value ->> 'doi', '')::integer
          into ref_vai_tro, ref_doi
          from jsonb_array_elements(rows) as e(value)
          where e.value ->> 'id' = v_id_me limit 1;
        if not found then
          select vai_tro, doi into ref_vai_tro, ref_doi
            from public.members where id = v_id_me;
        end if;
        if ref_vai_tro is null then
          v_rule := 'R2'; v_msg := 'id_me "' || v_id_me || '" không tồn tại.';
        elsif ref_vai_tro = 'vo_dau' or (ref_vai_tro = 'con_gai' and (v_id_bo = v_id_me or exists (select 1 from public.members f where f.id=v_id_bo and f.vai_tro='con_re') or exists (select 1 from jsonb_array_elements(rows) e where e->>'id'=v_id_bo and e->>'vai_tro'='con_re'))) then
          if ref_doi <> v_doi - 1 then
            v_rule := 'R3';
            v_msg := 'Đời con (' || v_doi || ') khác đời mẹ + 1 (' || (ref_doi + 1) || ').';
          end if;
        else
          v_rule := 'R2';
          v_msg := 'Mẹ "' || v_id_me || '" phải là vo_dau hoặc mẹ con_gai nối theo mẹ.';
        end if;
      end if;
    end if;

    -- R7: vòng lặp bố-con (đi theo id_bo trong đợt ghi + bảng).
    if v_rule is null and v_id_bo <> '' then
      v_seen := array[r_id];
      v_cur := v_id_bo;
      while v_cur <> '' loop
        if v_cur = any(v_seen) then
          v_rule := 'R7';
          v_msg := 'Vòng lặp bố-con qua "' || v_cur || '".';
          exit;
        end if;
        v_seen := v_seen || v_cur;
        select coalesce(e.value ->> 'id_bo', '') into v_next
          from jsonb_array_elements(rows) as e(value)
          where e.value ->> 'id' = v_cur limit 1;
        if not found then
          select coalesce(id_bo, '') into v_next
            from public.members where id = v_cur;
        end if;
        v_cur := coalesce(v_next, '');
        v_next := null;
      end loop;
    end if;

    if v_rule is not null
       and v_note not like '%[Bỏ qua ' || v_rule || ' %' then
      results := results || jsonb_build_object(
        'id', r_id, 'ok', false, 'reason', 'data_rule',
        'rule', v_rule, 'message', v_msg);
      continue;
    end if;

    if r_expected_version is null then
      -- Người mới: trùng id thì ON CONFLICT bỏ qua, không ghi đè.
      insert into public.members (
        id, ho_ten, vai_tro, gioi_tinh, doi, id_bo, id_chong, thu_tu,
        trang_thai, nam_sinh, ngay_mat, ngay_gio_am, thong_tin_chong,
        nghe_nghiep, noi_cong_tac, hoc_vi, hoc_ham, giai_thuong,
        so_dien_thoai, dia_chi, ghi_chu, chua_xac_minh, id_me,
        xac_nhan, xac_nhan_boi, xac_nhan_luc,
        biet_danh, noi_an_tang, link_ban_do,
        last_changed_by, last_change_source, last_change_note,
        last_batch_id, last_request_id,
        version, updated_at
      ) values (
        r_id,
        coalesce(r ->> 'ho_ten', ''),
        coalesce(r ->> 'vai_tro', 'xuat_dinh'),
        coalesce(r ->> 'gioi_tinh', 'Nam'),
        coalesce(nullif(r ->> 'doi', '')::integer, 1),
        coalesce(r ->> 'id_bo', ''),
        coalesce(r ->> 'id_chong', ''),
        coalesce(nullif(r ->> 'thu_tu', '')::integer, 1),
        coalesce(r ->> 'trang_thai', 'con_song'),
        coalesce(r ->> 'nam_sinh', ''),
        coalesce(r ->> 'ngay_mat', ''),
        coalesce(r ->> 'ngay_gio_am', ''),
        coalesce(r ->> 'thong_tin_chong', ''),
        coalesce(r ->> 'nghe_nghiep', ''),
        coalesce(r ->> 'noi_cong_tac', ''),
        coalesce(r ->> 'hoc_vi', ''),
        coalesce(r ->> 'hoc_ham', ''),
        coalesce(r ->> 'giai_thuong', ''),
        coalesce(r ->> 'so_dien_thoai', ''),
        coalesce(r ->> 'dia_chi', ''),
        coalesce(r ->> 'ghi_chu', ''),
        coalesce(lower(r ->> 'chua_xac_minh') in ('true', 't', '1', 'yes'), false),
        coalesce(r ->> 'id_me', ''),
        case when coalesce(r ->> 'xac_nhan', 'chua') in ('chua', 'cho_duyet', 'da_xac_nhan', 'tranh_chap')
             then coalesce(r ->> 'xac_nhan','chua') else 'chua' end,
        coalesce(r ->> 'xac_nhan_boi', ''),
        nullif(r ->> 'xac_nhan_luc', '')::timestamptz,
        left(coalesce(r ->> 'biet_danh',''),200),
        left(coalesce(r ->> 'noi_an_tang',''),500),
        case when r->>'link_ban_do' ~* '^https://[^[:space:]]+$' and length(r->>'link_ban_do')<=1000
             then r->>'link_ban_do' else '' end,
        coalesce(r ->> 'last_changed_by', ''),
        coalesce(r ->> 'last_change_source', ''),
        coalesce(r ->> 'last_change_note', ''),
        coalesce(r ->> 'last_batch_id', ''),
        coalesce(r ->> 'last_request_id', ''),
        1, now()
      )
      on conflict (id) do nothing
      returning version into v_new_version;

      if v_new_version is not null then
        results := results || jsonb_build_object(
          'id', r_id, 'ok', true, 'new_version', v_new_version);
      else
        results := results || jsonb_build_object(
          'id', r_id, 'ok', false, 'reason', 'exists');
      end if;
    else
      -- Người đã có: chỉ cập nhật khi version còn khớp bản app đã đọc.
      update public.members set
        id = r_id,
        ho_ten = coalesce(r ->> 'ho_ten', ''),
        vai_tro = coalesce(r ->> 'vai_tro', 'xuat_dinh'),
        gioi_tinh = coalesce(r ->> 'gioi_tinh', 'Nam'),
        doi = coalesce(nullif(r ->> 'doi', '')::integer, 1),
        id_bo = coalesce(r ->> 'id_bo', ''),
        id_chong = coalesce(r ->> 'id_chong', ''),
        thu_tu = coalesce(nullif(r ->> 'thu_tu', '')::integer, 1),
        trang_thai = coalesce(r ->> 'trang_thai', 'con_song'),
        nam_sinh = coalesce(r ->> 'nam_sinh', ''),
        ngay_mat = coalesce(r ->> 'ngay_mat', ''),
        ngay_gio_am = coalesce(r ->> 'ngay_gio_am', ''),
        thong_tin_chong = coalesce(r ->> 'thong_tin_chong', ''),
        nghe_nghiep = coalesce(r ->> 'nghe_nghiep', ''),
        noi_cong_tac = coalesce(r ->> 'noi_cong_tac', ''),
        hoc_vi = coalesce(r ->> 'hoc_vi', ''),
        hoc_ham = coalesce(r ->> 'hoc_ham', ''),
        giai_thuong = coalesce(r ->> 'giai_thuong', ''),
        so_dien_thoai = coalesce(r ->> 'so_dien_thoai', ''),
        dia_chi = coalesce(r ->> 'dia_chi', ''),
        ghi_chu = coalesce(r ->> 'ghi_chu', ''),
        chua_xac_minh = coalesce(lower(r ->> 'chua_xac_minh') in ('true', 't', '1', 'yes'), false),
        id_me = coalesce(r ->> 'id_me', ''),
        -- Mục 4: giữ trạng thái xác nhận app gửi kèm; app cũ không gửi
        -- 3 cột này thì giữ nguyên giá trị đang có (không xóa xác nhận).
        biet_danh = case when r ? 'biet_danh' then left(coalesce(r->>'biet_danh',''),200) else biet_danh end,
        noi_an_tang = case when r ? 'noi_an_tang' then left(coalesce(r->>'noi_an_tang',''),500) else noi_an_tang end,
        link_ban_do = case when not (r ? 'link_ban_do') then link_ban_do
                           when r->>'link_ban_do' ~* '^https://[^[:space:]]+$' and length(r->>'link_ban_do')<=1000
                           then r->>'link_ban_do' else '' end,
        xac_nhan = case
          when r ? 'xac_nhan' and coalesce(r ->> 'xac_nhan', 'chua') in ('chua', 'cho_duyet', 'da_xac_nhan', 'tranh_chap')
            then coalesce(r ->> 'xac_nhan','chua')
          when r ? 'xac_nhan' then 'chua'
          else xac_nhan end,
        xac_nhan_boi = case when r ? 'xac_nhan_boi' then coalesce(r ->> 'xac_nhan_boi', '') else xac_nhan_boi end,
        xac_nhan_luc = case when r ? 'xac_nhan_luc' then nullif(r ->> 'xac_nhan_luc', '')::timestamptz else xac_nhan_luc end,
        last_changed_by = coalesce(r ->> 'last_changed_by', ''),
        last_change_source = coalesce(r ->> 'last_change_source', ''),
        last_change_note = coalesce(r ->> 'last_change_note', ''),
        last_batch_id = coalesce(r ->> 'last_batch_id', ''),
        last_request_id = coalesce(r ->> 'last_request_id', ''),
        version = version + 1,
        updated_at = now()
      where id = r_id and version = r_expected_version
      returning version into v_new_version;

      if v_new_version is not null then
        results := results || jsonb_build_object(
          'id', r_id, 'ok', true, 'new_version', v_new_version);
      else
        select version into v_current_version
        from public.members where id = r_id;
        if v_current_version is not null then
          results := results || jsonb_build_object(
            'id', r_id, 'ok', false, 'reason', 'version_conflict',
            'current_version', v_current_version);
        else
          results := results || jsonb_build_object(
            'id', r_id, 'ok', false, 'reason', 'missing');
        end if;
      end if;
    end if;
  end loop;

  -- Validate persisted links after optimistic version checks, including partial batches.
  if exists (
    select 1 from public.members h
    left join public.members w on w.id=h.id_chong
    left join public.members c on c.id_bo=h.id
    where h.vai_tro='con_re' and (
      w.vai_tro is distinct from 'con_gai' or w.doi<>h.doi
      or h.gioi_tinh<>'Nam' or h.id_bo<>'' or h.id_me<>''
      or (c.id is not null and (c.id_me is distinct from w.id or c.doi<>h.doi+1)))
  ) or exists (
    select 1 from public.members c join public.members w on w.id=c.id_me
    left join public.members h on h.id=c.id_bo
    where w.vai_tro='con_gai' and c.id_bo<>w.id
      and (h.vai_tro is distinct from 'con_re' or h.id_chong is distinct from w.id)
      and exists (select 1 from jsonb_array_elements(rows) e where e->>'id' in (c.id,w.id,h.id))
  ) then
    raise exception 'Quan hệ vợ chồng hoặc cha mẹ nhánh ngoại không hợp lệ' using errcode='23514';
  end if;
  return results;
end;
$$;
create or replace function public.log_member_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  ctx_changed_by text;
  ctx_source text;
  ctx_confirmed_by text;
  ctx_batch_id text;
  ctx_request_id text;
begin
  if tg_op = 'DELETE' then
    -- Xóa: ngữ cảnh lấy từ dòng cũ (app cập nhật 5 cột last_* ngay trước
    -- khi xóa để dòng cũ mang đúng ai/nguồn/xác nhận của lần xóa).
    insert into public.member_changes
      (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (
      old.id, '*', old.ho_ten, null,
      coalesce(old.last_changed_by, ''),
      coalesce(nullif(old.last_change_source, ''), 'delete'),
      nullif(old.last_request_id, ''),
      coalesce(old.last_change_note, ''),
      nullif(old.last_batch_id, '')
    );
    return old;
  end if;

  ctx_changed_by := coalesce(new.last_changed_by, '');
  ctx_confirmed_by := coalesce(new.last_change_note, '');
  ctx_batch_id := nullif(new.last_batch_id, '');
  ctx_request_id := nullif(new.last_request_id, '');

  if tg_op = 'INSERT' then
    ctx_source := coalesce(nullif(new.last_change_source, ''), 'create');
    insert into public.member_changes
      (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (
      new.id, '*', null, new.ho_ten,
      ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id
    );
    return new;
  end if;

  -- UPDATE: so từng cột trong 23 cột dữ liệu (bỏ qua version, updated_at
  -- và 5 cột ngữ cảnh last_*). Mỗi cột đổi ghi 1 dòng old/new dạng text;
  -- chua_xac_minh ghi '1' khi true, '' khi false (nhất quán với CSV).
  ctx_source := coalesce(nullif(new.last_change_source, ''), 'admin_direct');

  if old.id is distinct from new.id then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'id', old.id, new.id, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.ho_ten is distinct from new.ho_ten then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'ho_ten', old.ho_ten, new.ho_ten, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.vai_tro is distinct from new.vai_tro then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'vai_tro', old.vai_tro, new.vai_tro, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.gioi_tinh is distinct from new.gioi_tinh then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'gioi_tinh', old.gioi_tinh, new.gioi_tinh, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.doi is distinct from new.doi then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'doi', old.doi::text, new.doi::text, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.id_bo is distinct from new.id_bo then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'id_bo', old.id_bo, new.id_bo, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.id_chong is distinct from new.id_chong then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'id_chong', old.id_chong, new.id_chong, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.thu_tu is distinct from new.thu_tu then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'thu_tu', old.thu_tu::text, new.thu_tu::text, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.trang_thai is distinct from new.trang_thai then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'trang_thai', old.trang_thai, new.trang_thai, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.nam_sinh is distinct from new.nam_sinh then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'nam_sinh', old.nam_sinh, new.nam_sinh, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.ngay_mat is distinct from new.ngay_mat then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'ngay_mat', old.ngay_mat, new.ngay_mat, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.ngay_gio_am is distinct from new.ngay_gio_am then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'ngay_gio_am', old.ngay_gio_am, new.ngay_gio_am, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.thong_tin_chong is distinct from new.thong_tin_chong then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'thong_tin_chong', old.thong_tin_chong, new.thong_tin_chong, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.nghe_nghiep is distinct from new.nghe_nghiep then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'nghe_nghiep', old.nghe_nghiep, new.nghe_nghiep, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.noi_cong_tac is distinct from new.noi_cong_tac then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'noi_cong_tac', old.noi_cong_tac, new.noi_cong_tac, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.hoc_vi is distinct from new.hoc_vi then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'hoc_vi', old.hoc_vi, new.hoc_vi, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.hoc_ham is distinct from new.hoc_ham then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'hoc_ham', old.hoc_ham, new.hoc_ham, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.giai_thuong is distinct from new.giai_thuong then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'giai_thuong', old.giai_thuong, new.giai_thuong, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.so_dien_thoai is distinct from new.so_dien_thoai then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'so_dien_thoai', old.so_dien_thoai, new.so_dien_thoai, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.dia_chi is distinct from new.dia_chi then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'dia_chi', old.dia_chi, new.dia_chi, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.ghi_chu is distinct from new.ghi_chu then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'ghi_chu', old.ghi_chu, new.ghi_chu, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.chua_xac_minh is distinct from new.chua_xac_minh then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'chua_xac_minh',
      case when old.chua_xac_minh then '1' else '' end,
      case when new.chua_xac_minh then '1' else '' end,
      ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.id_me is distinct from new.id_me then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'id_me', old.id_me, new.id_me, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;

  -- Lệnh 013: biệt danh, nơi an táng, link bản đồ mộ.
  if old.biet_danh is distinct from new.biet_danh then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'biet_danh', old.biet_danh, new.biet_danh, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.noi_an_tang is distinct from new.noi_an_tang then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'noi_an_tang', old.noi_an_tang, new.noi_an_tang, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.link_ban_do is distinct from new.link_ban_do then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'link_ban_do', old.link_ban_do, new.link_ban_do, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;

  -- Mục 4: theo dõi thêm 3 cột xác nhận cả họ.
  if old.xac_nhan is distinct from new.xac_nhan then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'xac_nhan', old.xac_nhan, new.xac_nhan, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.xac_nhan_boi is distinct from new.xac_nhan_boi then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'xac_nhan_boi', old.xac_nhan_boi, new.xac_nhan_boi, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;
  if old.xac_nhan_luc is distinct from new.xac_nhan_luc then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'xac_nhan_luc', old.xac_nhan_luc::text, new.xac_nhan_luc::text, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;

  -- Mục 4 xuất bản cuối: Admin ghi lý do cho người chưa xác nhận bằng
  -- cách cập nhật riêng 5 cột ngữ cảnh (source='xac_nhan', ghi chú bắt
  -- đầu '[Xuất bản cuối]', batch mới). Không cột dữ liệu nào đổi nên
  -- ghi 1 dòng nhật ký field='xac_nhan' (old = new = trạng thái hiện
  -- tại) để lý do nằm trong member_changes kèm người xuất/thời gian.
  if ctx_source = 'xac_nhan'
     and ctx_confirmed_by like '[Xuất bản cuối]%'
     and old.last_batch_id is distinct from new.last_batch_id then
    insert into public.member_changes (member_id, field, old_value, new_value, changed_by, source, request_id, confirmed_by, batch_id)
    values (new.id, 'xac_nhan', old.xac_nhan, new.xac_nhan, ctx_changed_by, ctx_source, ctx_request_id, ctx_confirmed_by, ctx_batch_id);
  end if;

  return new;
end;
$$;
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

create or replace function public.commit_family_v12(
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
revoke all on function public.commit_family_v12(jsonb,jsonb,jsonb) from public, anon;
grant execute on function public.commit_family_v12(jsonb,jsonb,jsonb) to authenticated;

create or replace function public.record_export_v12(person_id text, context_data jsonb)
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
revoke all on function public.record_export_v12(text,jsonb) from public, anon;
grant execute on function public.record_export_v12(text,jsonb) to authenticated;

do $legacy$
begin
  if to_regprocedure('public.commit_family_v11(jsonb,jsonb,jsonb)') is not null then
    revoke execute on function public.commit_family_v11(jsonb,jsonb,jsonb) from public, anon, authenticated;
  end if;
  if to_regprocedure('public.record_export_v11(text,jsonb)') is not null then
    revoke execute on function public.record_export_v11(text,jsonb) from public, anon, authenticated;
  end if;
end $legacy$;
create or replace function public.add_grave_photo(p_member_id text, p_url text, p_caption text, p_ten_nguoi_tai text)
returns uuid language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare v_count integer; v_id uuid;
begin
  if public.current_role_name() not in ('admin','member') then
    raise exception 'Chua dang nhap';
  end if;
  if coalesce(trim(p_ten_nguoi_tai),'') = '' then
    raise exception 'Phai dien ten nguoi tai anh';
  end if;
  if not exists (
    select 1 from storage.objects
    where bucket_id='gia-pha-media' and name=p_url
      and split_part(name,'/',1)='mo' and split_part(name,'/',2)=p_member_id
  ) then
    raise exception 'Không có tệp ảnh hợp lệ cho hồ sơ này';
  end if;
  if not exists (select 1 from public.members where id = p_member_id) then
    raise exception 'Khong co nguoi nay';
  end if;
  -- Khóa theo người để 2 máy tải cùng lúc không vượt 3 ảnh.
  perform pg_advisory_xact_lock(hashtext('add_grave_photo:' || p_member_id));
  select count(*) into v_count from public.member_media
   where member_media.member_id = p_member_id and kind = 'mo';
  if v_count >= 3 then
    raise exception 'Toi da 3 anh mo moi nguoi';
  end if;
  insert into public.member_media(member_id, kind, url, caption)
  values (p_member_id, 'mo', p_url, left(coalesce(p_caption,''), 200))
  returning id into v_id;
  insert into public.member_changes(member_id, field, old_value, new_value, changed_by, source)
  values (p_member_id, 'anh_mo', null, p_url,
          left(trim(p_ten_nguoi_tai), 80), 'mo-' || public.current_role_name());
  return v_id;
end $$;
revoke execute on function public.add_grave_photo(text,text,text,text) from anon, public;
grant execute on function public.add_grave_photo(text,text,text,text) to authenticated;

-- 6. Storage: Thành viên tải file mới vào mo/ (không sửa, không xóa).
drop policy if exists "gia-pha-media member mo insert" on storage.objects;
create policy "gia-pha-media member mo insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'gia-pha-media'
              and public.current_role_name() in ('admin','member')
              and (storage.foldername(name))[1] = 'mo');


alter table public.member_media add column if not exists xoa_de_xuat_boi text not null default '';
alter table public.member_media add column if not exists xoa_de_xuat_luc timestamptz;

-- 2. Đề xuất xóa ảnh
create or replace function public.de_xuat_xoa_anh(p_media_id uuid, p_ten_nguoi_de_xuat text)
returns void language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare v_row public.member_media%rowtype;
begin
  if public.current_role_name() not in ('admin','member') then
    raise exception 'Chua dang nhap';
  end if;
  if coalesce(trim(p_ten_nguoi_de_xuat),'') = '' then
    raise exception 'Phai dien ten nguoi de xuat';
  end if;
  select * into v_row from public.member_media where id = p_media_id for update;
  if not found then
    raise exception 'Khong co anh nay';
  end if;
  if v_row.kind not in ('mo','avatar') then
    raise exception 'Chi de xuat xoa anh mo va anh dai dien';
  end if;
  if coalesce(v_row.xoa_de_xuat_boi,'') <> '' then
    return; -- đã chờ duyệt xóa rồi
  end if;
  update public.member_media
     set xoa_de_xuat_boi = left(trim(p_ten_nguoi_de_xuat), 80),
         xoa_de_xuat_luc = now()
   where id = p_media_id;
  insert into public.member_changes(member_id, field, old_value, new_value, changed_by, source)
  values (v_row.member_id,
          case when v_row.kind = 'avatar' then 'de_xuat_xoa_anh_dai_dien' else 'de_xuat_xoa_anh_mo' end,
          v_row.url, null, left(trim(p_ten_nguoi_de_xuat), 80),
          'xoa-anh-' || public.current_role_name());
end $$;
revoke execute on function public.de_xuat_xoa_anh(uuid,text) from anon, public;
grant execute on function public.de_xuat_xoa_anh(uuid,text) to authenticated;

-- 3. Thay ảnh mộ (không cần duyệt)
create or replace function public.thay_anh_mo(p_member_id text, p_old_id uuid, p_url text, p_caption text, p_ten_nguoi_tai text)
returns uuid language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare v_old public.member_media%rowtype; v_id uuid;
begin
  if public.current_role_name() not in ('admin','member') then
    raise exception 'Chua dang nhap';
  end if;
  if coalesce(trim(p_ten_nguoi_tai),'') = '' then
    raise exception 'Phai dien ten nguoi tai anh';
  end if;
  if not exists (
    select 1 from storage.objects
    where bucket_id='gia-pha-media' and name=p_url
      and split_part(name,'/',1)='mo' and split_part(name,'/',2)=p_member_id
  ) then
    raise exception 'Không có tệp ảnh hợp lệ cho hồ sơ này';
  end if;
  perform pg_advisory_xact_lock(hashtext('add_grave_photo:' || p_member_id));
  select * into v_old from public.member_media
   where id = p_old_id and member_id = p_member_id and kind = 'mo' for update;
  if not found then
    raise exception 'Khong co anh mo cu nay';
  end if;
  if coalesce(v_old.xoa_de_xuat_boi,'') <> '' then
    raise exception 'Anh dang cho duyet xoa';
  end if;
  delete from public.member_media where id = p_old_id;
  insert into public.member_media(member_id, kind, url, caption)
  values (p_member_id, 'mo', p_url, left(coalesce(p_caption,''), 200))
  returning id into v_id;
  insert into public.member_changes(member_id, field, old_value, new_value, changed_by, source)
  values (p_member_id, 'anh_mo', v_old.url, p_url,
          left(trim(p_ten_nguoi_tai), 80), 'thay-mo-' || public.current_role_name());
  return v_id;
end $$;
revoke execute on function public.thay_anh_mo(text,uuid,text,text,text) from anon, public;
grant execute on function public.thay_anh_mo(text,uuid,text,text,text) to authenticated;

-- 4. Ảnh đại diện: chặn đổi khi đang chờ duyệt xóa (giữ nguyên phần còn lại).
create or replace function public.set_member_avatar(p_member_id text, p_avatar_url text, p_ten_nguoi_tai text)
returns void language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare v_old text;
begin
  if public.current_role_name() not in ('admin','member') then
    raise exception 'Chua dang nhap';
  end if;
  if coalesce(trim(p_ten_nguoi_tai),'') = '' then
    raise exception 'Phai dien ten nguoi tai anh';
  end if;
  if not exists (
    select 1 from storage.objects
    where bucket_id='gia-pha-media' and name=p_avatar_url
      and split_part(name,'/',1)='avatars' and split_part(name,'/',2)=p_member_id
  ) then
    raise exception 'Không có tệp ảnh hợp lệ cho hồ sơ này';
  end if;
  if not exists (select 1 from public.members where id = p_member_id) then
    raise exception 'Khong co nguoi nay';
  end if;
  if exists (select 1 from public.member_media
              where member_media.member_id = p_member_id and kind = 'avatar'
                and coalesce(xoa_de_xuat_boi,'') <> '') then
    raise exception 'Anh dang cho duyet xoa';
  end if;
  select url into v_old from public.member_media
   where member_media.member_id = p_member_id and kind = 'avatar'
   order by created_at desc limit 1;
  delete from public.member_media
   where member_media.member_id = p_member_id and kind = 'avatar';
  insert into public.member_media(member_id, kind, url, caption)
  values (p_member_id, 'avatar', p_avatar_url, '');
  insert into public.member_changes(member_id, field, old_value, new_value, changed_by, source)
  values (p_member_id, 'avatar_url', v_old, p_avatar_url,
          p_ten_nguoi_tai, 'avatar-' || public.current_role_name());
end $$;
revoke execute on function public.set_member_avatar(text,text,text) from anon, public;
grant execute on function public.set_member_avatar(text,text,text) to authenticated;


-- One row per admin, shared across server instances and sessions.
create table if not exists public.password_attempt_v12 (
  user_id uuid primary key,
  window_started timestamptz not null,
  attempts integer not null
);
alter table public.password_attempt_v12 enable row level security;
revoke all on public.password_attempt_v12 from public, anon, authenticated;
create or replace function public.allow_password_attempt_v12()
returns boolean language plpgsql security definer
set search_path = pg_catalog, pg_temp as $$
declare caller uuid := auth.uid(); allowed integer;
begin
  if public.current_role_name() is distinct from 'admin' or caller is null then
    raise insufficient_privilege;
  end if;
  insert into public.password_attempt_v12 as p values (caller, now(), 1)
  on conflict (user_id) do update set
    window_started = case when p.window_started <= now() - interval '15 minutes' then now() else p.window_started end,
    attempts = case when p.window_started <= now() - interval '15 minutes' then 1 else least(6,p.attempts+1) end
  returning attempts into allowed;
  return allowed <= 5;
end $$;
revoke all on function public.allow_password_attempt_v12() from public, anon, authenticated;
grant execute on function public.allow_password_attempt_v12() to authenticated;
commit;
