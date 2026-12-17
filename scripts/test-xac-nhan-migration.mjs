import { auth, audit, version, confirmation, extended } from './test-schema-parts.mjs';
// Test migration mục 4 (xác nhận cả họ) trên Postgres cục bộ bằng PGlite
// — KHÔNG đụng Supabase thật. Chạy theo đúng thứ tự kích hoạt:
// mục 1 nhật ký -> mục 2+3 so sánh/khóa version -> mục 4 xác nhận (2 lần).
// Chạy: node scripts/test-xac-nhan-migration.mjs

let PGlite;
try {
  ({ PGlite } = await import('@electric-sql/pglite'));
} catch {
  if (!process.env.PGLITE_MODULE) throw new Error(
    'Thiếu @electric-sql/pglite: chạy `npm i -D @electric-sql/pglite` ' +
    'hoặc đặt PGLITE_MODULE trỏ tới module PGlite đã cài.');
  ({ PGlite } = await import(process.env.PGLITE_MODULE));
}


const db = new PGlite();
await db.exec(`
  ${auth}
  create role anon;
  create role authenticated;
  create publication supabase_realtime;
  create table public.members (
    id text primary key,
    ho_ten text not null default '',
    vai_tro text not null default 'xuat_dinh',
    gioi_tinh text not null default 'Nam',
    doi integer not null default 1,
    id_bo text not null default '',
    id_chong text not null default '',
    thu_tu integer not null default 1,
    trang_thai text not null default 'con_song',
    nam_sinh text not null default '',
    ngay_mat text not null default '',
    ngay_gio_am text not null default '',
    thong_tin_chong text not null default '',
    nghe_nghiep text not null default '',
    noi_cong_tac text not null default '',
    hoc_vi text not null default '',
    hoc_ham text not null default '',
    giai_thuong text not null default '',
    so_dien_thoai text not null default '',
    dia_chi text not null default '',
    ghi_chu text not null default '',
    chua_xac_minh boolean not null default false,
    id_me text not null default '',
    version integer not null default 1,
    updated_at timestamptz not null default now()
  );
  insert into public.members (id, ho_ten, vai_tro, doi, trang_thai, ngay_gio_am)
  values ('D1_001', 'MẪU VĂN CHÍNH 01', 'xuat_dinh', 1, 'da_mat', '24/01'),
         ('D2_001', 'MẪU VĂN CHÍNH 02', 'xuat_dinh', 2, 'da_mat', '');
  update public.members set id_bo = 'D1_001' where id = 'D2_001';
`);

await db.exec(audit);
await db.exec(version);
await db.exec(confirmation);
await db.exec(confirmation);
await db.exec(extended);
await db.exec(extended);
console.log('✅ migration mục 1 -> 2+3 -> 4 (chạy mục 4 hai lần) không lỗi');

let failed = 0;
function check(name, cond, extra = '') {
  console.log(`${cond ? '✅' : '❌'} ${name}${extra ? ' — ' + extra : ''}`);
  if (!cond) failed++;
}
async function q(sql, params = []) {
  const { rows } = await db.query(sql, params);
  return rows;
}

// Mọi người bắt đầu 'chua', chua_xac_minh không đổi.
let rows = await q(`select xac_nhan, xac_nhan_boi, xac_nhan_luc from public.members where id='D1_001'`);
check('mặc định xac_nhan=chua', rows[0].xac_nhan === 'chua' && rows[0].xac_nhan_boi === '' && rows[0].xac_nhan_luc === null);

// Lượt Đúng vào member_confirmations.
await db.exec(`
  insert into public.member_confirmations (member_id, by_name, relation, verdict)
  values ('D1_001', 'Mẫu Văn An', 'cháu nội', 'dung'),
         ('D1_001', 'Mẫu Thị Bình', 'cháu ngoại', 'dung');
`);
rows = await q(`select count(*)::int as n from public.member_confirmations where member_id='D1_001' and verdict='dung'`);
check('lưu 2 lượt Đúng', rows[0].n === 2);

// Đổi trạng thái qua đường ghi members thường + ngữ cảnh -> nhật ký 3 cột.
await db.exec(`
  update public.members set
    xac_nhan = 'da_xac_nhan', xac_nhan_boi = 'Admin Mẫu', xac_nhan_luc = now(),
    version = version + 1,
    last_changed_by = 'Admin Mẫu', last_change_source = 'xac_nhan',
    last_change_note = 'Admin duyệt Đã xác nhận', last_batch_id = 'batch-xn-1',
    last_request_id = ''
  where id = 'D1_001';
`);
rows = await q(
  `select field, old_value, new_value, source from public.member_changes
   where member_id='D1_001' and field like 'xac_nhan%' order by field`,
);
check(
  'nhật ký ghi xac_nhan/xac_nhan_boi/xac_nhan_luc',
  rows.length === 3 &&
    rows[0].field === 'xac_nhan' && rows[0].old_value === 'chua' &&
    rows[0].new_value === 'da_xac_nhan' && rows[0].source === 'xac_nhan',
  JSON.stringify(rows),
);

// Lý do xuất bản cuối: chỉ cập nhật ngữ cảnh -> vẫn có dòng nhật ký.
await db.exec(`
  update public.members set
    last_changed_by = 'Admin Mẫu', last_change_source = 'xac_nhan',
    last_change_note = '[Xuất bản cuối] MẪU VĂN CHÍNH 02 chưa xác nhận — lý do Admin ghi: chi chưa phản hồi',
    last_batch_id = 'batch-final-1', last_request_id = ''
  where id = 'D2_001';
`);
rows = await q(
  `select field, confirmed_by from public.member_changes
   where member_id='D2_001' and confirmed_by like '[Xuất bản cuối]%'`,
);
check('lý do xuất bản cuối vào nhật ký', rows.length === 1 && rows[0].field === 'xac_nhan', JSON.stringify(rows));

// save_members kèm xac_nhan; app cũ không gửi 3 cột thì giữ nguyên.
async function save(rowObj) {
  const out = await q('select public.save_members($1::jsonb) as res', [JSON.stringify([rowObj])]);
  const res = out[0].res;
  return typeof res === 'string' ? JSON.parse(res) : res;
}
const base = {
  id: 'D2_001', ho_ten: 'MẪU VĂN CHÍNH 02', vai_tro: 'xuat_dinh', gioi_tinh: 'Nam',
  doi: 2, id_bo: 'D1_001', id_chong: '', thu_tu: 1, trang_thai: 'da_mat',
  nam_sinh: '', ngay_mat: '', ngay_gio_am: '', thong_tin_chong: '',
  nghe_nghiep: '', noi_cong_tac: '', hoc_vi: '', hoc_ham: '', giai_thuong: '',
  so_dien_thoai: '', dia_chi: '', ghi_chu: '', chua_xac_minh: false, id_me: '',
  last_changed_by: 'Admin Mẫu', last_change_source: 'xac_nhan',
  last_change_note: 'Chờ duyệt', last_batch_id: 'batch-xn-2', last_request_id: '',
  expected_version: 1,
};
let res = await save({ ...base, xac_nhan: 'cho_duyet', xac_nhan_boi: '', xac_nhan_luc: null });
rows = await q(`select xac_nhan, version from public.members where id='D2_001'`);
check('save_members ghi xac_nhan=cho_duyet', res[0].ok === true && rows[0].xac_nhan === 'cho_duyet', JSON.stringify(res));

res = await save({ ...base, expected_version: 2, nghe_nghiep: 'Làm ruộng' });
rows = await q(`select xac_nhan, nghe_nghiep, version from public.members where id='D2_001'`);
check(
  'save_members không gửi xac_nhan thì giữ nguyên cho_duyet',
  res[0].ok === true && rows[0].xac_nhan === 'cho_duyet' && rows[0].nghe_nghiep === 'Làm ruộng',
  JSON.stringify(rows),
);

// exports.note
await db.exec(`
  insert into public.exports (file_name, people_count, changes_count, exported_by, note)
  values ('gia-pha-mau-ban-cuoi.csv', 48, 0, 'Admin Mẫu', 'Xuất bản cuối, lý do: …');
`);
rows = await q(`select note from public.exports order by created_at desc limit 1`);
check('exports.note lưu lý do bản cuối', rows[0].note.includes('bản cuối'));

// Check constraint chặn trạng thái lạ.
let blocked = false;
try {
  await db.exec(`update public.members set xac_nhan = 'sai_trang_thai' where id='D1_001'`);
} catch {
  blocked = true;
}
check('check constraint chặn xac_nhan lạ', blocked);

console.log(failed === 0 ? '\n✅ Tất cả test migration mục 4 PASS' : `\n❌ ${failed} test hỏng`);
if (failed > 0) process.exit(1);
