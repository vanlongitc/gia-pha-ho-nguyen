import { inLaw, branchParent } from './relations.ts';
import { DataWarning, Member } from '../types/genealogy';

const OCR_KEYWORDS = ['MỜ', 'CHƯA CHẮC', 'KIỂM TRA'];

/**
 * Chuẩn viết hoa họ tên: thành viên cập nhật chỉ cần đánh tên thường,
 * app nhận dạng lên phả đồ/bản in thì viết hoa hoàn toàn cả họ và tên.
 * Chuẩn hoá NFC, gộp khoảng trắng thừa, hoa toàn bộ theo locale vi-VN
 * (giữ nguyên dấu).
 */
export function normalizeHoTen(value: unknown): string {
  return String(value ?? '')
    .normalize('NFC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleUpperCase('vi-VN');
}

/** Con dâu chưa rõ chồng: vo_dau chưa gắn id_chong nhưng có id_bo (nhánh riêng). */
export function isStandaloneDaughterInLaw(m: Member): boolean {
  return m.vai_tro === 'vo_dau' && !String(m.id_chong || '').trim() && Boolean(String(m.id_bo || '').trim());
}

export function hasOcrWarningText(ghiChu: string): boolean {
  if (!ghiChu) return false;
  const upper = ghiChu.toLocaleUpperCase('vi-VN');
  return OCR_KEYWORDS.some((kw) => upper.includes(kw));
}

/**
 * A parent (id_bo) is normally an xuat_dinh father. Documented exception:
 * a con_gai mother may be the parent (e.g. D6_069 con nối theo mẹ).
 * Mother-links are valid: no broken-link warning, only the generation check.
 */
export function isMotherLink(parent: Member | undefined): boolean {
  return parent?.vai_tro === 'con_gai';
}

// ---------------------------------------------------------------------------
// Ký hiệu gia phả (chốt 11/12/2026, theo đề xuất của cháu trong họ; anh sửa
// 11/12 13:45: bỏ chữ "Đã mất" trên thẻ, thay bằng M cho mọi người đã mất;
// hoa con gái đổi trắng → xanh):
//   M  = đã mất (mọi người đã mất, 74 người)
//   ✿ đỏ  = con dâu (vo_dau, 92 người)   |   ✿ xanh = con gái (con_gai, 135 người)
//   ★ đỏ  = con trưởng (con trai có thu_tu nhỏ nhất trong các con trai của bố, 79 người)
//   ★ viền vàng = đích tôn (con trưởng mà bố cũng là con trưởng, 32 người)
//   ?  = chưa xác minh (cột chua_xac_minh; mặc định đời 1–3)
// M / hoa / sao tính tự động từ dữ liệu sẵn có; chỉ "?" là cờ nhập tay.
// ---------------------------------------------------------------------------

export interface PersonSymbols {
  /** Đã mất → ký hiệu M (thay chữ "Đã mất" trên thẻ, theo yêu cầu anh 11/12 13:45). */
  isDeceased: boolean;
  /** 'red' = con dâu (vo_dau), 'blue' = con gái (con_gai), null = không phải. */
  flower: 'red' | 'blue' | null;
  /** Con trưởng (con trai đầu của bố). */
  isEldestSon: boolean;
  /** Đích tôn (con trưởng của một con trưởng). */
  isDirectGrandson: boolean;
  /** Chưa xác minh → dấu "?". */
  needsVerification: boolean;
}

/** Tính 1 lần cho cả cây: tập ID con trưởng + tập ID đích tôn. */
export function computeEldestSonIds(members: Member[]): {
  eldestSonIds: Set<string>;
  directGrandsonIds: Set<string>;
} {
  const kidsByFather = new Map<string, Member[]>();
  for (const m of members) {
    if (!m.id_bo) continue;
    const list = kidsByFather.get(m.id_bo);
    if (list) list.push(m);
    else kidsByFather.set(m.id_bo, [m]);
  }
  const eldestSonIds = new Set<string>();
  for (const kids of kidsByFather.values()) {
    const sons = kids
      .filter((k) => k.gioi_tinh === 'Nam')
      .sort((a, b) => (a.thu_tu || 99) - (b.thu_tu || 99));
    if (sons.length > 0) eldestSonIds.add(sons[0].id);
  }
  const directGrandsonIds = new Set<string>();
  for (const id of eldestSonIds) {
    const m = members.find((x) => x.id === id);
    if (m && m.id_bo && eldestSonIds.has(m.id_bo)) directGrandsonIds.add(id);
  }
  return { eldestSonIds, directGrandsonIds };
}

export function getPersonSymbols(
  member: Member,
  eldestSonIds: Set<string>,
  directGrandsonIds: Set<string>,
): PersonSymbols {
  return {
    isDeceased: member.trang_thai === 'da_mat',
    flower:
      member.vai_tro === 'vo_dau' ? 'red' : member.vai_tro === 'con_gai' ? 'blue' : null,
    isEldestSon: eldestSonIds.has(member.id),
    isDirectGrandson: directGrandsonIds.has(member.id),
    needsVerification: member.chua_xac_minh === true,
  };
}

/** Dòng năm gọn (chỉ năm, không ngày/tháng) cho hàng vợ trên ô cây: dòng dưới
 *  của vợ đã có huy hiệu ký hiệu nên khoảng năm đầy đủ (vd "1946–6/8/1979")
 *  không còn chỗ và bị cắt "...". Ngày/tháng đầy đủ vẫn xem được trong bảng
 *  chi tiết. Chuẩn hiển thị của anh: "dưới là năm sinh năm mất" (11/12).
 *  Người đã mất chỉ có năm sinh thì hiện "YYYY–" (dấu gạch ngang mở); trạng
 *  thái đã mất đã có huy hiệu M trên dòng tên nên không ghi thêm chữ. */
export function lifeTextYearsOnly(m: Member, withAge = false): string {
  const yearOf = (v: string): string => {
    const match = String(v || '').match(/\b(1[6-9]\d{2}|20\d{2})\b/);
    return match ? match[1] : '';
  };
  const yB = yearOf(m.nam_sinh);
  const yM = yearOf(m.ngay_mat);
  if (yB && yM) return `${yB}–${yM}`;
  if (yB) {
    if (m.trang_thai === 'da_mat') return `${yB}–`;
    const age = new Date().getFullYear() - Number(yB);
    return withAge && age >= 0 ? `Sinh: ${yB} (${age} tuổi)` : `Sinh: ${yB}`;
  }
  if (yM) return `Mất: ${yM}`;
  return '';
}
/** Chú giải ký hiệu dùng chung cho cây + bản in. */
export const SYMBOL_LEGEND: { symbol: string; label: string; cls?: string }[] = [
  { symbol: 'M', label: 'Đã mất', cls: 'text-amber-300' },
  { symbol: '★', label: 'Sao đỏ — Con trưởng / Đích tôn (đích tôn: viền vàng)', cls: 'text-red-400' },
  { symbol: '✿', label: 'Hoa đỏ — Con dâu', cls: 'text-red-400' },
  { symbol: '✿', label: 'Hoa xanh — Con gái', cls: 'text-sky-400' },
  { symbol: '?', label: 'Chưa xác minh — cần các cụ xác nhận', cls: 'text-amber-300' },
];

export function detectDataWarnings(members: Member[]): DataWarning[] {
  const byId = new Map(members.map((m) => [m.id, m]));
  const warnings: DataWarning[] = [];

  for (const m of members) {
    if (m.vai_tro === 'con_re') {
      const wife = byId.get(m.id_chong);
      if (wife?.vai_tro !== 'con_gai' || wife.doi !== m.doi) warnings.push({
        id: 'partner-' + m.id, category: 'broken_link', memberId: m.id,
        memberName: m.ho_ten, doi: m.doi, vaiTro: m.vai_tro,
        message: 'Con rể cần nối với hồ sơ vợ cùng đời.',
      });
    }
    // 1. Đứt đường dẫn (Broken links)
    if (m.vai_tro === 'vo_dau') {
      if (!m.id_chong) {
        warnings.push({
          id: `missing-husband-${m.id}`,
          category: 'broken_link',
          memberId: m.id,
          memberName: m.ho_ten,
          doi: m.doi,
          vaiTro: m.vai_tro,
          message: `Thẻ Vợ / Con dâu chưa nối chồng.`,
        });
      } else {
        const husband = byId.get(m.id_chong);
        if (!husband) {
          warnings.push({
            id: `broken-husband-${m.id}`,
            category: 'broken_link',
            memberId: m.id,
            memberName: m.ho_ten,
            doi: m.doi,
            vaiTro: m.vai_tro,
            message: `Mã chồng "người thân" không tồn tại trong danh sách.`,
          });
        } else if (husband.vai_tro !== 'xuat_dinh') {
          warnings.push({
            id: `wrong-husband-${m.id}`,
            category: 'broken_link',
            memberId: m.id,
            memberName: m.ho_ten,
            doi: m.doi,
            vaiTro: m.vai_tro,
            message: `Mã chồng "người thân" (người thân) không phải thẻ Suất đinh.`,
          });
        } else if (husband.doi !== m.doi) {
          warnings.push({
            id: `generation-wife-${m.id}`,
            category: 'generation_mismatch',
            memberId: m.id,
            memberName: m.ho_ten,
            doi: m.doi,
            vaiTro: m.vai_tro,
            message: `Đời vợ (Đời ${m.doi}) lệch với Đời chồng ${husband.ho_ten} (Đời ${husband.doi}).`,
          });
        }
      }
    }

    if (!inLaw(m)) {
      if (m.id_bo) {
        const father = byId.get(m.id_bo);
        if (!father) {
          warnings.push({
            id: `broken-father-${m.id}`,
            category: 'broken_link',
            memberId: m.id,
            memberName: m.ho_ten,
            doi: m.doi,
            vaiTro: m.vai_tro,
            message: `Người thân đã chọn không tồn tại hoặc không đúng vai trò.`,
          });
        } else if (father.vai_tro !== 'xuat_dinh' && father.vai_tro !== 'con_re' && !isMotherLink(father)) {
          warnings.push({
            id: `wrong-father-${m.id}`,
            category: 'broken_link',
            memberId: m.id,
            memberName: m.ho_ten,
            doi: m.doi,
            vaiTro: m.vai_tro,
            message: `Người thân đã chọn không tồn tại hoặc không đúng vai trò.`,
          });
        } else if (father.doi !== m.doi - 1) {
          warnings.push({
            id: `generation-father-${m.id}`,
            category: 'generation_mismatch',
            memberId: m.id,
            memberName: m.ho_ten,
            doi: m.doi,
            vaiTro: m.vai_tro,
            message: `Đời con (Đời ${m.doi}) ≠ Đời bố ${father.ho_ten} + 1 (chuẩn là Đời ${father.doi + 1}).`,
          });
        }
      }
    }

    // 1b. Mẹ (id_me): sai mã / sai vai trò / lệch đời = cảnh báo đứt đường dẫn;
    // mẹ không phải vợ của bố chỉ cảnh báo (không chặn lưu).
    if (m.id_me) {
      const mother = byId.get(m.id_me);
      if (!mother) {
        warnings.push({
          id: `broken-mother-${m.id}`,
          category: 'broken_link',
          memberId: m.id,
          memberName: m.ho_ten,
          doi: m.doi,
          vaiTro: m.vai_tro,
          message: `Người thân đã chọn không tồn tại hoặc không đúng vai trò.`,
        });
      } else if (mother.vai_tro === 'vo_dau') {
        if (mother.doi !== m.doi - 1) {
          warnings.push({
            id: `generation-mother-${m.id}`,
            category: 'generation_mismatch',
            memberId: m.id,
            memberName: m.ho_ten,
            doi: m.doi,
            vaiTro: m.vai_tro,
            message: `Đời con (Đời ${m.doi}) ≠ Đời mẹ ${mother.ho_ten} + 1 (chuẩn là Đời ${mother.doi + 1}).`,
          });
        } else if (!m.id_bo || mother.id_chong !== m.id_bo) {
          warnings.push({
            id: `mother-not-father-wife-${m.id}`,
            category: 'broken_link',
            memberId: m.id,
            memberName: m.ho_ten,
            doi: m.doi,
            vaiTro: m.vai_tro,
            message: `Mẹ ${mother.ho_ten} không phải vợ của bố — kiểm tra lại gán mẹ.`,
          });
        }
      } else if (!(mother.vai_tro === 'con_gai' && (m.id_bo === mother.id || byId.get(m.id_bo)?.id_chong === mother.id))) {
        warnings.push({
          id: `wrong-mother-${m.id}`,
          category: 'broken_link',
          memberId: m.id,
          memberName: m.ho_ten,
          doi: m.doi,
          vaiTro: m.vai_tro,
          message: `Người thân đã chọn không tồn tại hoặc không đúng vai trò.`,
        });
      }
    }

    // 2. Cảnh báo OCR
    if (hasOcrWarningText(m.ghi_chu)) {
      warnings.push({
        id: `ocr-${m.id}`,
        category: 'ocr_warning',
        memberId: m.id,
        memberName: m.ho_ten,
        doi: m.doi,
        vaiTro: m.vai_tro,
        message: `Ghi chú chứa từ khóa cảnh báo OCR ("MỜ" / "CHƯA CHẮC" / "KIỂM TRA"), cần xác minh lại.`,
      });
    }
  }

  return warnings;
}

export function validateNewMember(
  members: Member[],
  data: {
    ho_ten: string;
    vai_tro: string;
    gioi_tinh: string;
    doi: number;
    id_bo: string;
    id_chong: string;
    thu_tu: number | null;
  },
): { ok: boolean; error?: string } {
  const byId = new Map(members.map((m) => [m.id, m]));
  if (!data.ho_ten.trim()) return { ok: false, error: 'Họ và tên không được để trống.' };
  if (data.vai_tro === 'con_re') {
    const wife = byId.get(data.id_chong);
    if (wife?.vai_tro !== 'con_gai' || wife.doi !== data.doi || data.gioi_tinh !== 'Nam')
      return {ok:false,error:'Con rể phải nối với vợ cùng đời.'};
  } else if (data.vai_tro === 'vo_dau') {
    if (!data.id_chong.trim()) {
      return { ok: false, error: 'Vợ / Con dâu bắt buộc phải có Mã Chồng (id_chong).' };
    }
    const husband = byId.get(data.id_chong.trim());
    if (!husband) {
      return { ok: false, error: `Người thân đã chọn không tồn tại.` };
    }
    if (husband.vai_tro !== 'xuat_dinh') {
      return { ok: false, error: 'Chồng phải là suất đinh.' };
    }
    if (husband.doi !== data.doi) {
      return {
        ok: false,
        error: `Đời của vợ phải bằng Đời của chồng (${husband.ho_ten}, Đời ${husband.doi}).`,
      };
    }
  } else {
    if (!data.id_bo.trim()) {
      return { ok: false, error: 'Suất đinh / Con gái bắt buộc phải nối bố/mẹ.' };
    }
    const father = byId.get(data.id_bo.trim());
    if (!father) {
      return { ok: false, error: `Người thân đã chọn không tồn tại.` };
    }
    if (father.vai_tro !== 'xuat_dinh' && father.vai_tro !== 'con_re' && !isMotherLink(father)) {
      return { ok: false, error: 'Bố phải là suất đinh (hoặc mẹ, trong trường hợp nối theo mẹ đã xác nhận).' };
    }
    if (father.doi !== data.doi - 1) {
      return {
        ok: false,
        error: `Đời của con phải bằng Đời bố + 1 (${father.ho_ten}, Đời ${father.doi} → con phải là Đời ${father.doi + 1}).`,
      };
    }
  }
  if (data.vai_tro === 'xuat_dinh' && data.gioi_tinh !== 'Nam') {
    return { ok: false, error: 'Suất đinh bắt buộc là Nam.' };
  }
  if (data.vai_tro === 'vo_dau' && data.gioi_tinh !== 'Nu') {
    return { ok: false, error: 'Vợ / Con dâu bắt buộc là Nữ.' };
  }
  if (data.vai_tro === 'con_gai' && data.gioi_tinh !== 'Nu') {
    return { ok: false, error: 'Con gái bắt buộc là Nữ.' };
  }
  return { ok: true };
}

export function canAddMember(
  members: Member[],
  current: Member,
  targetType: Member['vai_tro'],
): boolean {
  if (targetType === 'con_re') return current.vai_tro === 'con_gai';
  if (targetType === 'vo_dau') return current.vai_tro === 'xuat_dinh';
  return current.vai_tro !== 'vo_dau';
}

/** Extract the birth year from nam_sinh ("1947" or a date starting with a year). */
function birthYearOf(m: Member): number | null {
  const match = /(\d{4})/.exec(m.nam_sinh ?? '');
  return match ? parseInt(match[1], 10) : null;
}

/**
 * Auto-sort siblings by age (back-end formula for the family rule "anh chị em
 * cùng bố mẹ xếp thứ tự theo tuổi"): within each father's children, thu_tu is
 * assigned by birth year ascending (oldest first, leftmost on the tree).
 * Children without a known birth year go last, keeping their current relative
 * order; same birth year keeps current order (stable sort). thu_tu is
 * renumbered 1..n contiguously. Returns the same array reference when nothing
 * changes, otherwise a new array with only the changed members replaced.
 */
export function reassignThuTuByAge(members: Member[]): Member[] {
  const byFather = new Map<string, Member[]>();
  for (const m of members) {
    if ((m.vai_tro === 'xuat_dinh' || m.vai_tro === 'con_gai') && m.id_bo) {
      const list = byFather.get(m.id_bo) ?? [];
      list.push(m);
      byFather.set(m.id_bo, list);
    }
  }
  const newThuTu = new Map<string, number>();
  for (const kids of byFather.values()) {
    if (kids.length < 2) continue;
    // A single known birth year cannot order siblings — it would promote
    // that child to #1 with no evidence (BÌNH 1868 is the only dated child
    // of THƠ, BẦU 1899 the only dated child of THƯ; the paper order puts
    // them #3 and #5). Keep the paper order until at least 2 years are known.
    const knownCount = kids.filter((m) => birthYearOf(m) !== null).length;
    if (knownCount < 2) continue;
    const current = [...kids].sort(
      (a, b) => (a.thu_tu || 999) - (b.thu_tu || 999) || a.id.localeCompare(b.id),
    );
    // Stable sort: known years ascending first, unknown years last.
    const sorted = [...current].sort((a, b) => {
      const ya = birthYearOf(a);
      const yb = birthYearOf(b);
      if (ya !== null && yb !== null) return ya - yb;
      if (ya !== null) return -1;
      if (yb !== null) return 1;
      return 0;
    });
    sorted.forEach((m, i) => newThuTu.set(m.id, i + 1));
  }
  if (newThuTu.size === 0) return members;
  let changed = false;
  const next = members.map((m) => {
    const t = newThuTu.get(m.id);
    if (t !== undefined && t !== m.thu_tu) {
      changed = true;
      return { ...m, thu_tu: t };
    }
    return m;
  });
  return changed ? next : members;
}

export interface FamilyRelations {
  /** Bố suất đinh (id_bo). Null nếu nối theo mẹ / chưa nối. */
  father: Member | null;
  /** Mẹ theo id_me; trường hợp nối theo mẹ thì là mẹ con_gai ở id_bo. */
  mother: Member | null;
  /** Người trong họ dùng để nối nhánh, có thể khác cha ruột. */
  parentLink: Member | null;
  /** Các vợ của bố (để Admin chọn mẹ khi id_me còn trống). */
  fatherWives: Member[];
  spouse: Member | null;
  children: Member[];
  siblings: Member[];
  daughters: Member[];
}

export function getFamilyRelations(members: Member[], memberId: string): FamilyRelations {
  const byId = new Map(members.map((m) => [m.id, m]));
  const member = byId.get(memberId);
  if (!member) {
    return {
      father: null,
      mother: null,
      parentLink: null,
      fatherWives: [],
      spouse: null,
      children: [],
      siblings: [],
      daughters: [],
    };
  }
  const parentLink = byId.get(branchParent(member, byId)) ?? null;
  const biological = byId.get(member.id_bo);
  const father = biological?.vai_tro === 'con_re' ? biological : parentLink && parentLink.vai_tro === 'xuat_dinh' ? parentLink : null;
  // Mẹ: ưu tiên id_me; nối theo mẹ (id_bo trỏ về mẹ con_gai) thì mẹ chính là
  // hàng id_bo — không hiện trùng một người ở cả dòng Bố lẫn dòng Mẹ.
  const mother =
    (member.id_me ? (byId.get(member.id_me) ?? null) : null) ??
    (parentLink && isMotherLink(parentLink) ? parentLink : null);
  const fatherWives = father
    ? members
        .filter((m) => m.vai_tro === 'vo_dau' && m.id_chong === father.id)
        .sort((a, b) => (a.thu_tu ?? 999) - (b.thu_tu ?? 999))
    : [];
  let spouse: Member | null = null;
  if (!inLaw(member)) {
    spouse = members.find((m) => inLaw(m) && m.id_chong === member.id) ?? null;
  } else if (inLaw(member) && member.id_chong) {
    spouse = byId.get(member.id_chong) ?? null;
  }
  // Con của một người: suất đinh/con_gai theo bố/mẹ (cây vẫn nhóm theo bố);
  // vợ/con dâu theo id_me (các con đã gán mẹ là người này).
  const children = members
    .filter((m) => (member.vai_tro === 'vo_dau' ? m.id_me === member.id : m.id_bo === member.id || m.id_me === member.id))
    .sort((a, b) => (a.thu_tu ?? 999) - (b.thu_tu ?? 999));
  const siblings = parentLink
    ? members
        .filter((m) => m.id !== member.id && branchParent(m,byId) === parentLink.id)
        .sort((a, b) => (a.thu_tu ?? 999) - (b.thu_tu ?? 999))
    : [];
  const daughters = children.filter((c) => c.vai_tro === 'con_gai');
  return { father, mother, parentLink, fatherWives, spouse, children, siblings, daughters };
}

/**
 * Dạng Title Case của họ tên (vd "MẪU VĂN THANH" -> "Mẫu Văn Thanh"),
 * để khớp ghi chú viết kiểu "Vợ của Mẫu Văn Thanh".
 */
export function titleCaseName(name: string): string {
  return String(name ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => {
      const lower = w.toLocaleLowerCase('vi-VN');
      return lower.charAt(0).toLocaleUpperCase('vi-VN') + lower.slice(1);
    })
    .join(' ');
}

/**
 * Đồng bộ ghi chú phối ngẫu khi đổi tên: thay tên cũ -> tên mới trong ghi_chu
 * của vợ/chồng, gồm cả dạng Title Case của tên cũ (thay bằng Title Case của
 * tên mới). Chỉ gọi cho ghi chú của người phối ngẫu, không đụng người khác.
 */
export function syncSpouseNoteName(note: string, oldName: string, newName: string): string {
  const oldClean = String(oldName ?? '').trim();
  const newClean = String(newName ?? '').trim();
  if (!note || !oldClean || !newClean || oldClean === newClean) return note;
  let next = note.split(oldClean).join(newClean);
  const oldTitle = titleCaseName(oldClean);
  const newTitle = titleCaseName(newClean);
  if (oldTitle && oldTitle !== oldClean) {
    next = next.split(oldTitle).join(newTitle);
  }
  return next;
}

/**
 * Chuẩn hoá đoạn "vợ của X" trong ghi chú theo tên chồng đúng (theo id_chong),
 * bất kể X đang ghi tên cũ/sai nào (ca D3_003_V1 14/12/2026: khôi phục tên
 * chồng nhưng ghi chú vợ còn tên trung gian sai nên thay tên cũ->mới không
 * chữa được). Giữ phần đuôi sau tên đúng (vd năm sinh chồng "… 1999").
 */
export function canonicalWifeOfNote(note: string, husbandName: string): string {
  const husband = normalizeHoTen(husbandName);
  if (!note || !husband) return note;
  const variants = [...new Set([husband, titleCaseName(husband), husband.toLocaleLowerCase('vi-VN')])];
  return note.replace(/(vợ của\s+)([^;.\n,]+)/gi, (whole, prefix: string, segment: string) => {
    const seg = segment.trim();
    for (const v of variants) {
      if (seg === v) return prefix + husband;
      if (seg.startsWith(v + ' ') || seg.startsWith(v + '(')) {
        return prefix + husband + seg.slice(v.length);
      }
    }
    const year = seg.match(/\s+((?:1[6-9]|20)\d{2})$/);
    return prefix + husband + (year ? ' ' + year[1] : '');
  });
}

/** Chuẩn hoá đoạn "Chồng: X" / "Vợ: X" trong ghi chú theo tên phối ngẫu đúng. */
export function canonicalSpouseLabelNote(note: string, label: 'Chồng' | 'Vợ', spouseName: string): string {
  const spouse = normalizeHoTen(spouseName);
  if (!note || !spouse) return note;
  const re = new RegExp('(' + label + ':\\s*)([^;.\\n,]+)', 'gi');
  return note.replace(re, (_whole, prefix: string, segment: string) => {
    const seg = segment.trim();
    const year = seg.match(/\s+((?:1[6-9]|20)\d{2})$/);
    const startsRight = [spouse, titleCaseName(spouse)].some(
      (v) => seg === v || seg.startsWith(v + ' ') || seg.startsWith(v + '('),
    );
    return prefix + spouse + (startsRight ? seg.slice(spouse.length) : year ? ' ' + year[1] : '');
  });
}

export { calculateVietnameseKinship } from './kinship';
export type { KinshipResult } from './kinship';

export const LUNAR_MONTH_NAMES: string[] = [
  '',
  'Tháng Giêng',
  'Tháng Hai',
  'Tháng Ba',
  'Tháng Tư',
  'Tháng Năm',
  'Tháng Sáu',
  'Tháng Bảy',
  'Tháng Tám',
  'Tháng Chín',
  'Tháng Mười',
  'Tháng Mười Một',
  'Tháng Chạp',
];

export interface LunarAnniversaryItem {
  member: Member;
  day: number;
  month: number;
  rawText: string;
  spouseOrFatherInfo: string;
}

/**
 * Group death anniversaries by lunar month from ngay_gio_am (DD/MM).
 * Members who are deceased without a valid lunar date are listed separately.
 */
export function buildLunarAnniversaryCalendar(members: Member[]): {
  byMonth: Record<number, LunarAnniversaryItem[]>;
  missingLunarDate: Member[];
} {
  const byId = new Map(members.map((m) => [m.id, m]));
  const spouseOrFatherInfo = (m: Member): string => {
    if (m.vai_tro === 'con_re' && m.id_chong) return 'Vợ: ' + (byId.get(m.id_chong)?.ho_ten ?? '');
    if (m.vai_tro === 'con_gai') {
      const husband = members.find(x => x.vai_tro === 'con_re' && x.id_chong === m.id);
      if (husband) return 'Chồng: ' + husband.ho_ten;
    }
    if (m.vai_tro === 'vo_dau' && m.id_chong) {
      const h = byId.get(m.id_chong);
      if (h) return `Chồng: ${h.ho_ten}`;
    }
    if (m.vai_tro === 'xuat_dinh') {
      const w = members.find((x) => x.vai_tro === 'vo_dau' && x.id_chong === m.id);
      if (w) return `Vợ: ${w.ho_ten}`;
    }
    if (m.id_bo) {
      const p = byId.get(m.id_bo);
      if (p) return `${p.vai_tro === 'con_gai' ? 'Mẹ' : 'Bố'}: ${p.ho_ten}`;
    }
    return '';
  };
  const byMonth: Record<number, LunarAnniversaryItem[]> = {};
  for (let m = 1; m <= 12; m++) byMonth[m] = [];
  const missingLunarDate: Member[] = [];
  for (const m of members) {
    const raw = (m.ngay_gio_am || '').trim();
    const match = raw.match(/^(\d{1,2})\/(\d{1,2})$/);
    if (match) {
      const day = parseInt(match[1], 10);
      const month = parseInt(match[2], 10);
      if (month >= 1 && month <= 12 && day >= 1 && day <= 30) {
        byMonth[month].push({ member: m, day, month, rawText: raw, spouseOrFatherInfo: spouseOrFatherInfo(m) });
        continue;
      }
    }
    if (m.trang_thai === 'da_mat') missingLunarDate.push(m);
  }
  for (let m = 1; m <= 12; m++) {
    byMonth[m].sort(
      (a, b) => a.day - b.day || a.member.ho_ten.localeCompare(b.member.ho_ten, 'vi'),
    );
  }
  return { byMonth, missingLunarDate };
}
