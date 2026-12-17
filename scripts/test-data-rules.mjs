// Kiểm tra CSV mẫu, ca chặn R3 và cảnh báo tuổi R5b.
// Chạy: node scripts/test-data-rules.mjs [đường dẫn CSV]
import fs from 'node:fs';
import path from 'node:path';
import { checkDataRules, newBlockingIssues, bypassNoteFor } from '../src/utils/dataRules.mjs';

const csvPath =
  process.argv[2] ??
  path.resolve(process.cwd(), 'data/gia-pha-mau.csv');

function parseCSV(text) {
  const clean = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [], cell = '', inQuotes = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i], next = clean[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') { cell += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else cell += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(cell.trim()); cell = ''; }
    else if (ch === '\r' && next === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; i++; }
    else if (ch === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell.length > 0 || row.length > 0) { row.push(cell.trim()); rows.push(row); }
  return rows.filter((r) => r.some((c) => c !== ''));
}

const rows = parseCSV(fs.readFileSync(csvPath, 'utf8'));
const headers = rows[0];
const members = rows.slice(1).map((r) => {
  const o = {};
  headers.forEach((h, i) => (o[h] = (r[i] ?? '').trim()));
  o.doi = Number(o.doi);
  o.thu_tu = Number(o.thu_tu);
  o.chua_xac_minh = o.chua_xac_minh === '1';
  return o;
});

let failures = 0;
const assert = (cond, label) => {
  console.log(`${cond ? 'PASS' : 'FAIL'} ${label}`);
  if (!cond) failures++;
};

const { issues, counts, stats } = checkDataRules(members, { nowYear: 2026 });
console.log('CSV:', csvPath);
console.log('Counts:', counts, 'Stats:', stats);
assert(members.length === 44, 'seed mẫu 44 người');
assert(counts.R1 === 0 && counts.R2 === 0 && counts.R3 === 0, 'R1/R2/R3 = 0');
assert(counts.R7 === 0, 'R7 = 0');
assert(counts.R4 === 0, `R4 = 0 (thực tế ${counts.R4})`);
assert(counts.R5b === 0, `R5b = 0 (thực tế ${counts.R5b})`);
const r5bIds = issues.filter((i) => i.rule === 'R5b').map((i) => i.memberId).sort();
assert(r5bIds.length === 0, 'R5b không có người');
console.log('R6 issues:', issues.filter((i) => i.rule === 'R6').map((i) => `${i.memberId} ${i.message}`));
assert(stats.total === 44 && stats.alive === 10 && stats.dead === 34, 'R8 stats seed 44/10/34');

// Ca chặn: sửa đời một người con thành sai -> R3 mới phát sinh.
const child = members.find((m) => m.id === 'D6_059') ?? members.find((m) => m.doi === 6 && m.id_bo);
const wrongDoi = members.map((m) => (m.id === child.id ? { ...m, doi: m.doi + 1 } : m));
const r3 = newBlockingIssues(members, wrongDoi, { nowYear: 2026 });
assert(r3.some((i) => i.rule === 'R3' && i.memberId === child.id), `Sửa đời ${child.id} sai -> chặn R3`);

// Đời 3 còn sống ở đúng ngưỡng 100 tuổi không bị chặn hoặc cảnh báo.
const gen3 = members.find((m) => m.doi === 3);
const aliveGen3 = members.map((m) =>
  m.id === gen3.id ? { ...m, trang_thai: 'con_song', nam_sinh: '1926', ngay_mat: '' } : m,
);
assert(newBlockingIssues(members, aliveGen3, { nowYear: 2026 }).length === 0,
  'Đời 3 còn sống không tạo lỗi chặn');
assert(checkDataRules(aliveGen3, { nowYear: 2026 }).counts.R5b === 0,
  'Đúng 100 tuổi không phát cảnh báo R5b');

const aliveOver100 = aliveGen3.map((m) =>
  m.id === gen3.id ? { ...m, nam_sinh: '1925' } : m,
);
const ageIssues = checkDataRules(aliveOver100, { nowYear: 2026 }).issues;
assert(ageIssues.some((i) => i.rule === 'R5b' && i.level === 'warn' && i.memberId === gen3.id),
  'Đời 3 còn sống trên 100 tuổi phát cảnh báo R5b');

// Đời 4 cũng không bị cảnh báo chỉ vì số đời.
const gen4 = members.find((m) => m.doi === 4);
const aliveGen4 = members.map((m) =>
  m.id === gen4.id ? { ...m, trang_thai: 'con_song', nam_sinh: '1930', ngay_mat: '' } : m,
);
assert(checkDataRules(aliveGen4, { nowYear: 2026 }).counts.R5b === 0,
  'Đời 4 còn sống dưới 100 tuổi không phát cảnh báo R5b');

// Bỏ qua có lý do: tiền tố máy chủ nhận diện.
assert(
  bypassNoteFor(r3[0], 'phả giấy ghi vậy').startsWith('[Bỏ qua R3 '),
  'bypassNoteFor tiền tố [Bỏ qua R3 ...]',
);

if (failures) {
  console.error(`❌ ${failures} test FAIL`);
  process.exit(1);
}
console.log('✅ Tất cả test quy tắc R1–R8 PASS');
