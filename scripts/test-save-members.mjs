import { auth, version } from './test-schema-parts.mjs';
// Test migration mục 2 (RPC save_members khóa version + bảng exports)
// trên Postgres cục bộ bằng PGlite — KHÔNG đụng Supabase thật.
// Chạy: npm i -D @electric-sql/pglite && node scripts/test-save-members.mjs
// (hoặc trỏ PGLITE_MODULE tới bản PGlite cài ở nơi khác)

let PGlite;
try {
  ({ PGlite } = await import('@electric-sql/pglite'));
} catch {
  if (!process.env.PGLITE_MODULE) throw new Error(
    'Thiếu @electric-sql/pglite: chạy `npm i -D @electric-sql/pglite` ' +
    'hoặc đặt PGLITE_MODULE trỏ tới module PGlite đã cài.');
  ({ PGlite } = await import(process.env.PGLITE_MODULE));
}

const migration = version;
const db = new PGlite();

// Dựng tối thiểu như Supabase: 2 role anon/authenticated, members đủ cột
// (23 cột dữ liệu + 5 cột ngữ cảnh + version + updated_at), member_changes
// tối thiểu (không cần trigger cho test này).
await db.exec(`
  ${auth}
  create role anon;
  create role authenticated;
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
    last_changed_by text not null default '',
    last_change_source text not null default '',
    last_change_note text not null default '',
    last_batch_id text not null default '',
    last_request_id text not null default '',
    version integer not null default 1,
    updated_at timestamptz not null default now()
  );
  create table public.member_changes (
    id uuid primary key default gen_random_uuid(),
    member_id text not null,
    field text not null,
    old_value text,
    new_value text,
    changed_by text not null default '',
    source text not null,
    request_id text,
    confirmed_by text not null default '',
    batch_id text,
    created_at timestamptz not null default now()
  );
`);

// Chạy migration 2 lần: lần 2 phải an toàn (idempotent).
await db.exec(migration);
await db.exec(migration);
console.log('✅ migration chạy 2 lần không lỗi (idempotent)');

let failed = 0;
function check(name, cond, extra = '') {
  console.log(`${cond ? '✅' : '❌'} ${name}${extra ? ' — ' + extra : ''}`);
  if (!cond) failed++;
}

function person(overrides = {}) {
  return {
    id: 'D6_001', ho_ten: 'MẪU VĂN A', vai_tro: 'xuat_dinh',
    gioi_tinh: 'Nam', doi: 6, id_bo: 'D5_001', id_chong: '', thu_tu: 1,
    trang_thai: 'con_song', nam_sinh: '1990', ngay_mat: '', ngay_gio_am: '',
    thong_tin_chong: '', nghe_nghiep: '', noi_cong_tac: '', hoc_vi: '',
    hoc_ham: '', giai_thuong: '', so_dien_thoai: '', dia_chi: '',
    ghi_chu: '', chua_xac_minh: false, id_me: 'D5_002',
    last_changed_by: 'Admin Mẫu', last_change_source: 'admin_direct',
    last_change_note: 'Cụ X xác nhận', last_batch_id: 'batch-1',
    last_request_id: '', expected_version: null,
    ...overrides,
  };
}

async function save(rows) {
  const { rows: out } = await db.query(
    'select public.save_members($1::jsonb) as res', [JSON.stringify(rows)]);
  const res = out[0].res;
  return typeof res === 'string' ? JSON.parse(res) : res;
}
async function getMember(id) {
  const { rows } = await db.query('select * from public.members where id = $1', [id]);
  return rows[0] ?? null;
}

// Mục 3: gieo bố D5_001 + mẹ D5_002 để qua kiểm tra R2/R3 phía máy chủ.
await db.exec(`
  insert into public.members (id, ho_ten, vai_tro, gioi_tinh, doi, trang_thai)
  values ('D5_001', 'MẪU VĂN BỐ', 'xuat_dinh', 'Nam', 5, 'da_mat'),
         ('D5_002', 'MẪU THỊ MẸ', 'vo_dau', 'Nu', 5, 'da_mat');
  update public.members set id_chong = 'D5_001' where id = 'D5_002';
`);

// (a) Insert người mới, expected_version null -> ok, version 1
let res = await save([person()]);
let m = await getMember('D6_001');
check('(a) insert người mới ok, new_version=1',
  res.length === 1 && res[0].id === 'D6_001' && res[0].ok === true && res[0].new_version === 1,
  JSON.stringify(res));
check('(a) dòng trong DB version=1, đủ cột dữ liệu + ngữ cảnh',
  m?.version === 1 && m.ho_ten === 'MẪU VĂN A' && m.doi === 6 &&
  m.id_me === 'D5_002' && m.last_changed_by === 'Admin Mẫu' &&
  m.last_change_note === 'Cụ X xác nhận' && m.updated_at != null);

// (b) Insert trùng id -> ok:false reason exists, không ghi đè
res = await save([person({ ho_ten: 'NGƯỜI KHÁC' })]);
m = await getMember('D6_001');
check('(b) insert trùng id -> exists, dữ liệu cũ nguyên vẹn',
  res[0].ok === false && res[0].reason === 'exists' &&
  m.ho_ten === 'MẪU VĂN A' && m.version === 1,
  JSON.stringify(res));

// (c) Update đúng expected_version -> ok, version tăng, giá trị + ngữ cảnh mới
res = await save([person({
  ho_ten: 'MẪU VĂN A2', nghe_nghiep: 'Giáo viên', chua_xac_minh: true,
  expected_version: 1, last_changed_by: 'Chị Y',
  last_change_source: 'approve_request', last_change_note: 'Ông Z xác nhận',
  last_batch_id: 'batch-2', last_request_id: 'REQ_9',
})]);
m = await getMember('D6_001');
check('(c) update đúng version ok, new_version=2',
  res[0].ok === true && res[0].new_version === 2, JSON.stringify(res));
check('(c) giá trị mới + 5 cột ngữ cảnh đúng trong DB',
  m.version === 2 && m.ho_ten === 'MẪU VĂN A2' &&
  m.nghe_nghiep === 'Giáo viên' && m.chua_xac_minh === true &&
  m.last_changed_by === 'Chị Y' && m.last_change_source === 'approve_request' &&
  m.last_change_note === 'Ông Z xác nhận' && m.last_batch_id === 'batch-2' &&
  m.last_request_id === 'REQ_9');

// (d) Update lệch version -> version_conflict + current_version, dữ liệu không đổi
res = await save([person({ ho_ten: 'GHI ĐÈ LÉN', expected_version: 1 })]);
m = await getMember('D6_001');
check('(d) update lệch version -> version_conflict, current_version=2',
  res[0].ok === false && res[0].reason === 'version_conflict' &&
  res[0].current_version === 2, JSON.stringify(res));
check('(d) dữ liệu không đổi sau xung đột',
  m.ho_ten === 'MẪU VĂN A2' && m.version === 2);

// (e) Update id không tồn tại -> missing
res = await save([person({ id: 'D9_999', expected_version: 3 })]);
check('(e) update id không tồn tại -> missing',
  res[0].ok === false && res[0].reason === 'missing' &&
  (await getMember('D9_999')) === null, JSON.stringify(res));

// Đợt lưu nhiều người: kết quả đúng thứ tự, người xung đột không chặn người khác
res = await save([
  person({ id: 'D6_002', ho_ten: 'MẪU THỊ B', expected_version: null }),
  person({ ho_ten: 'LẠI GHI ĐÈ', expected_version: 1 }),
  person({ ho_ten: 'MẪU VĂN A3', expected_version: 2 }),
]);
check('đợt nhiều người: thứ tự + độc lập từng người',
  res.map(r => `${r.id}:${r.ok}`).join(',') === 'D6_002:true,D6_001:false,D6_001:true' &&
  res[2].new_version === 3, JSON.stringify(res));

// (f) exports: insert + select được; anon không được gọi RPC hoặc đọc exports
await db.query(
  `insert into public.exports (file_name, people_count, changes_count, exported_by)
   values ('gia-pha-2026-12-12.csv', 48, 12, 'Admin Mẫu')`);
const { rows: exps } = await db.query('select * from public.exports');
check('(f) insert/select exports được, đủ cột + mặc định',
  exps.length === 1 && exps[0].file_name === 'gia-pha-2026-12-12.csv' &&
  exps[0].people_count === 48 && exps[0].changes_count === 12 &&
  exps[0].exported_by === 'Admin Mẫu' && exps[0].id != null && exps[0].created_at != null);

await db.exec('set role anon');
try {
  let denied = false;
  try { await save([person({id:'D6_003'})]); } catch (err) { denied = err.code === '42501'; }
  check('Anonymous không được gọi save_members', denied);
  let exportDenied = false;
  try { await db.query('select * from public.exports'); } catch (err) { exportDenied = err.code === '42501'; }
  check('Anonymous không đọc được exports', exportDenied);
  let updateBlocked = false;
  try {
    await db.query(`update public.exports set file_name = 'sua-len'`);
  } catch { updateBlocked = true; }
  check('anon KHÔNG update được exports (RLS + thu quyền)', updateBlocked);
} finally {
  await db.exec('reset role');
}

// (g) Mục 3 máy chủ: lệch đời -> data_rule R3, không ghi.
m = await getMember('D6_001');
res = await save([person({ doi: 7, expected_version: m.version })]);
check('(g) lệch đời bị chặn R3 phía máy chủ',
  res[0].ok === false && res[0].reason === 'data_rule' && res[0].rule === 'R3',
  JSON.stringify(res));
// (h) Bỏ qua có lý do: tiền tố [Bỏ qua R3 ...] cho qua, lý do vào ngữ cảnh.
res = await save([person({
  doi: 7, expected_version: m.version,
  last_change_note: '[Bỏ qua R3 D6_001: phả giấy ghi đời 7] Cụ X xác nhận',
})]);
m = await getMember('D6_001');
check('(h) bỏ qua R3 có lý do được lưu + ghi ngữ cảnh',
  res[0].ok === true && m.doi === 7 &&
  m.last_change_note.includes('[Bỏ qua R3 D6_001:'),
  JSON.stringify(res));
// Khôi phục đời 6 cho các test sau (nếu có).
await save([person({ doi: 6, expected_version: m.version })]);
// (i) id_bo không tồn tại -> R2; trùng id trong đợt -> R1; vòng lặp -> R7.
res = await save([person({ id: 'D6_010', id_bo: 'D5_999', id_me: '' })]);
check('(i) id_bo không tồn tại bị chặn R2',
  res[0].ok === false && res[0].rule === 'R2', JSON.stringify(res));
res = await save([
  person({ id: 'D6_011', ho_ten: 'TRÙNG 1' }),
  person({ id: 'D6_011', ho_ten: 'TRÙNG 2' }),
]);
check('(i) trùng id insert bị chặn (exists), không ghi đè',
  res[0].ok === true && res[1].ok === false && res[1].reason === 'exists',
  JSON.stringify(res));
res = await save([person({ id: 'D6_012', id_bo: 'D6_012', id_me: '' })]);
check('(i) tự làm bố của mình bị chặn R7',
  res[0].ok === false && res[0].rule === 'R7', JSON.stringify(res));

await db.close();
if (failed > 0) {
  console.error(`\n${failed} test FAIL`);
  process.exit(1);
}
console.log('\nTất cả test save_members + exports PASS');
