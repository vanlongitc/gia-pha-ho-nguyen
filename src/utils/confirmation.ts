import { inLaw, branchParent } from './relations.ts';
// Mục 4 cải tiến 12/12/2026 — LUỒNG XÁC NHẬN CẢ HỌ (logic thuần, test được).
//
// Quy tắc trạng thái xac_nhan của một người:
//   * 'tranh_chap': có từ 2 đề xuất đang chờ (pending_requests PENDING) cho
//     cùng một ô (cùng member + cùng field) với giá trị new khác nhau.
//     Admin chọn một giá trị + ghi lý do mới duyệt được (xem ApprovalQueue).
//   * 'cho_duyet': trạng thái CŨ (2 lượt "Đúng") — lệnh 016 bỏ khỏi giao
//     diện, chỉ còn đọc dữ liệu cũ, xếp vào "Chưa xác nhận".
//   * 'da_xac_nhan': lệnh 016 — Thành viên/Admin gõ tên bấm "Xác nhận"
//     là tích xanh ngay (kèm xac_nhan_boi / xac_nhan_luc), Admin gỡ được.
//   * còn lại 'chua'.
// Tên người xác nhận là TỰ KHAI: lượt "Đúng" là gợi ý cho Admin, không
// phải bằng chứng — giao diện Admin phải ghi rõ điều này.
import type {
  Member,
  MemberConfirmation,
  PendingRequest,
  XacNhanStatus,
} from '../types/genealogy';

/** Chuẩn hóa tên tự khai để đếm "2 người khác nhau" (bỏ khoảng trắng thừa, không phân biệt hoa/thường). */
export function normalizeConfirmerName(name: string): string {
  return (name ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi-VN');
}

/** Các tên (đã chuẩn hóa) đã bấm "Đúng" cho một người, không trùng. */
export function distinctDungNames(
  confirmations: MemberConfirmation[],
  memberId: string,
): string[] {
  const names = new Set<string>();
  for (const c of confirmations) {
    if (c.member_id !== memberId || c.verdict !== 'dung') continue;
    const key = normalizeConfirmerName(c.by_name);
    if (key) names.add(key);
  }
  return [...names];
}

export interface DisputeCell {
  field: string;
  /** Các giá trị new khác nhau đang tranh nhau ở ô này. */
  values: { reqId: string; by: string; value: string }[];
}

/**
 * Tranh chấp của một người: các ô có từ 2 đề xuất đang chờ với giá trị
 * new khác nhau. Đề xuất thêm người mới (_action) không tính.
 */
export function disputesForMember(
  pendingRequests: PendingRequest[],
  memberId: string,
): DisputeCell[] {
  const byField = new Map<string, { reqId: string; by: string; value: string }[]>();
  for (const req of pendingRequests) {
    if (req.status !== 'PENDING' || req.target_id !== memberId) continue;
    for (const [field, delta] of Object.entries(req.changes ?? {})) {
      if (field === '_action') continue;
      const value = String(delta?.new ?? '').trim();
      const list = byField.get(field) ?? [];
      list.push({ reqId: req.req_id, by: req.by, value });
      byField.set(field, list);
    }
  }
  const out: DisputeCell[] = [];
  for (const [field, values] of byField) {
    const distinct = new Set(values.map((v) => v.value));
    if (values.length >= 2 && distinct.size >= 2) out.push({ field, values });
  }
  return out;
}

/** Mọi người đang tranh chấp: memberId -> các ô tranh chấp. */
export function allDisputes(
  pendingRequests: PendingRequest[],
): Map<string, DisputeCell[]> {
  const memberIds = new Set(
    pendingRequests.filter((r) => r.status === 'PENDING').map((r) => r.target_id),
  );
  const out = new Map<string, DisputeCell[]>();
  for (const id of memberIds) {
    const cells = disputesForMember(pendingRequests, id);
    if (cells.length > 0) out.set(id, cells);
  }
  return out;
}

/**
 * Trạng thái xac_nhan suy ra từ lượt "Đúng" + đề xuất đang chờ.
 * 'da_xac_nhan' (Admin đã duyệt) giữ nguyên, trừ khi phát sinh tranh chấp
 * mới thì chuyển 'tranh_chap' để Admin phân xử lại.
 */
export function evaluateConfirmationState(params: {
  current: XacNhanStatus;
  confirmations: MemberConfirmation[];
  pendingRequests: PendingRequest[];
  memberId: string;
}): XacNhanStatus {
  const { current, confirmations, pendingRequests, memberId } = params;
  if (disputesForMember(pendingRequests, memberId).length > 0) return 'tranh_chap';
  if (current === 'da_xac_nhan') return 'da_xac_nhan';
  const hasPending = pendingRequests.some(
    (r) => r.status === 'PENDING' && r.target_id === memberId,
  );
  if (!hasPending && distinctDungNames(confirmations, memberId).length >= 2) {
    return 'cho_duyet';
  }
  return 'chua';
}

/**
 * Con cháu của một người theo bố/mẹ (gồm chính người đó + vợ của họ và vợ
 * của mọi con cháu xuat_dinh/con_gai trong nhánh). Dùng cho link theo chi
 * /xac-nhan/<id> và đếm tiến độ theo chi.
 */
export function descendantIds(
  members: Member[],
  rootId: string,
  includeWives = true,
): Set<string> {
  const index = new Map(members.map(m => [m.id,m]));
  const childrenByFather = new Map<string, Member[]>();
  for (const m of members) {
    if (!m.id_bo) continue;
    const list = childrenByFather.get(branchParent(m,index)) ?? [];
    list.push(m);
    childrenByFather.set(branchParent(m,index), list);
  }
  const ids = new Set<string>();
  const stack = [rootId];
  while (stack.length > 0) {
    const id = stack.pop() as string;
    if (ids.has(id)) continue;
    ids.add(id);
    for (const child of childrenByFather.get(id) ?? []) stack.push(child.id);
  }
  if (includeWives) {
    for (const m of members) {
      if (inLaw(m) && m.id_chong && ids.has(m.id_chong)) ids.add(m.id);
    }
  }
  return ids;
}

/** Danh sách con cháu (đã sắp theo đời rồi thứ tự) cho trang xác nhận theo chi. */
export function branchMembers(members: Member[], rootId: string): Member[] {
  const ids = descendantIds(members, rootId, true);
  return members
    .filter((m) => ids.has(m.id))
    .sort((a, b) => a.doi - b.doi || a.thu_tu - b.thu_tu || a.ho_ten.localeCompare(b.ho_ten, 'vi'));
}

export interface BranchHead {
  head: Member;
  memberIds: Set<string>;
  total: number;
  confirmed: number;
  waiting: number;
  disputed: number;
}

export interface BranchProgress {
  /** Đời của các đầu chi (2, hoặc 3 khi đời 2 chỉ có 1–2 chi). */
  headDoi: number;
  /** Câu giải thích cách chia chi để hiện trong UI/báo cáo. */
  note: string;
  branches: BranchHead[];
  /** Người ở đời trên đầu chi (Cụ Tổ, vợ Cụ Tổ, đời 2 khi chia theo đời 3…). */
  ancestors: { memberIds: Set<string>; total: number; confirmed: number };
}

/**
 * Chia chi cho bảng Tiến độ xác nhận: chi = nhánh con của Cụ Tổ — lấy các
 * con đời 2 (không phải vợ) làm đầu chi; nếu chỉ có 1–2 chi thì xuống
 * đời 3. Với dữ liệu dòng tộc hiện tại đời 2 có 2 con nên chia theo
 * đời 3. Người đời trên đầu chi gom vào nhóm "đời trên" để tổng khớp.
 */
export function branchProgress(members: Member[]): BranchProgress {
  const doi2Heads = members
    .filter((m) => m.doi === 2 && !inLaw(m))
    .sort((a, b) => a.thu_tu - b.thu_tu);
  const headDoi = doi2Heads.length >= 3 ? 2 : 3;
  const heads = members
    .filter((m) => m.doi === headDoi && !inLaw(m))
    .sort((a, b) => a.thu_tu - b.thu_tu || a.ho_ten.localeCompare(b.ho_ten, 'vi'));
  const byId = new Map(members.map((m) => [m.id, m]));
  const branches: BranchHead[] = heads.map((head) => {
    const memberIds = descendantIds(members, head.id, true);
    let confirmed = 0;
    let waiting = 0;
    let disputed = 0;
    for (const id of memberIds) {
      const st = byId.get(id)?.xac_nhan ?? 'chua';
      if (st === 'da_xac_nhan') confirmed += 1;
      else if (st === 'cho_duyet') waiting += 1;
      else if (st === 'tranh_chap') disputed += 1;
    }
    return { head, memberIds, total: memberIds.size, confirmed, waiting, disputed };
  });
  const inBranch = new Set<string>();
  for (const b of branches) for (const id of b.memberIds) inBranch.add(id);
  const ancestorIds = new Set(members.filter((m) => !inBranch.has(m.id)).map((m) => m.id));
  const ancestorConfirmed = [...ancestorIds].filter(
    (id) => byId.get(id)?.xac_nhan === 'da_xac_nhan',
  ).length;
  const note =
    headDoi === 2
      ? `Chi = nhánh con của Cụ Tổ: lấy ${heads.length} người đời 2 làm đầu chi (gồm vợ của họ và toàn bộ con cháu theo bố/mẹ).`
      : `Đời 2 chỉ có ${doi2Heads.length} chi nên chia nhỏ theo đời 3: lấy ${heads.length} người đời 3 (không phải vợ) làm đầu chi, gồm vợ của họ và toàn bộ con cháu theo bố/mẹ. Cụ Tổ và đời trên đầu chi gom riêng ở dòng đầu bảng.`;
  return {
    headDoi,
    note,
    branches,
    ancestors: {
      memberIds: ancestorIds,
      total: ancestorIds.size,
      confirmed: ancestorConfirmed,
    },
  };
}

/** Tiến độ theo đời: đời -> đã xác nhận / tổng. */
export function progressByGeneration(
  members: Member[],
): { doi: number; total: number; confirmed: number; waiting: number; disputed: number }[] {
  const map = new Map<number, { doi: number; total: number; confirmed: number; waiting: number; disputed: number }>();
  for (const m of members) {
    const row = map.get(m.doi) ?? { doi: m.doi, total: 0, confirmed: 0, waiting: 0, disputed: 0 };
    row.total += 1;
    if (m.xac_nhan === 'da_xac_nhan') row.confirmed += 1;
    else if (m.xac_nhan === 'cho_duyet') row.waiting += 1;
    else if (m.xac_nhan === 'tranh_chap') row.disputed += 1;
    map.set(m.doi, row);
  }
  return [...map.values()].sort((a, b) => a.doi - b.doi);
}

export function confirmationCounts(members: Member[]): Record<XacNhanStatus, number> {
  const counts: Record<XacNhanStatus, number> = {
    chua: 0,
    cho_duyet: 0,
    da_xac_nhan: 0,
    tranh_chap: 0,
  };
  for (const m of members) counts[m.xac_nhan ?? 'chua'] += 1;
  return counts;
}

// ===== Lệnh 016 phần 2 (14/12/2026): nút "Xác nhận thông tin đúng" =====
// Thành viên (hoặc Admin) mở hồ sơ, gõ TÊN mình, bấm nút: người đó chuyển
// ngay 'da_xac_nhan' (tích xanh), không cần Admin duyệt. App tự ghi tên +
// giờ vào xac_nhan_boi / xac_nhan_luc và nhật ký member_changes (trigger
// có sẵn). Không cần cột mới.
//   * xac_nhan_boi dạng mới: "Thành viên xác nhận – <tên>" hoặc
//     "Admin xác nhận – <tên>". Dữ liệu cũ (Admin duyệt) chỉ có tên Admin
//     -> hiển thị "Admin xác nhận – <tên>".
//   * Admin gỡ: xac_nhan 'chua', boi "Admin gỡ xác nhận – <tên>", luc = giờ gỡ.
//   * Sửa thông tin người đã xác nhận: tự về 'chua', boi
//     "Bỏ tích xanh – đã sửa sau xác nhận", luc = giờ sửa.

export const BOI_THANH_VIEN = 'Thành viên xác nhận';
export const BOI_ADMIN = 'Admin xác nhận';
export const BOI_ADMIN_GO = 'Admin gỡ xác nhận';
export const LY_DO_SUA_SAU_XAC_NHAN = 'đã sửa sau xác nhận';
export const BOI_SUA_SAU_XAC_NHAN = `Bỏ tích xanh – ${LY_DO_SUA_SAU_XAC_NHAN}`;

/** Chuỗi lưu vào xac_nhan_boi khi bấm nút xác nhận. */
export function confirmBoi(role: 'member' | 'admin', name: string): string {
  const clean = (name ?? '').trim().replace(/\s+/g, ' ');
  return `${role === 'admin' ? BOI_ADMIN : BOI_THANH_VIEN} – ${clean}`;
}

/** Chuỗi lưu vào xac_nhan_boi khi Admin gỡ xác nhận. */
export function revokeBoi(adminName: string): string {
  return `${BOI_ADMIN_GO} – ${(adminName ?? '').trim().replace(/\s+/g, ' ')}`;
}

/**
 * Người đã xác nhận, để hiển thị. Dữ liệu cũ (Admin duyệt, boi chỉ là tên)
 * -> "Admin xác nhận – <tên>". Không phải da_xac_nhan -> ''.
 */
export function confirmerLabel(m: Pick<Member, 'xac_nhan' | 'xac_nhan_boi'>): string {
  if (m.xac_nhan !== 'da_xac_nhan') return '';
  const boi = (m.xac_nhan_boi ?? '').trim();
  if (!boi) return BOI_ADMIN;
  if (boi.startsWith(BOI_THANH_VIEN) || boi.startsWith(BOI_ADMIN)) return boi;
  return `${BOI_ADMIN} – ${boi}`;
}

/**
 * Ghi chú gỡ tích (Admin gỡ / sửa sau xác nhận) cho người đang KHÔNG
 * da_xac_nhan, để hồ sơ cho biết vì sao mất tích xanh. '' nếu không có.
 */
export function untickNote(m: Pick<Member, 'xac_nhan' | 'xac_nhan_boi'>): string {
  if (m.xac_nhan === 'da_xac_nhan') return '';
  const boi = (m.xac_nhan_boi ?? '').trim();
  if (boi.startsWith(BOI_ADMIN_GO) || boi.startsWith(BOI_SUA_SAU_XAC_NHAN)) return boi;
  return '';
}

/**
 * Các trường dữ liệu mà sửa vào thì bỏ tích xanh. Không gồm thu_tu (app tự
 * dịch thứ tự anh chị em khi thêm/sửa người khác), version, updated_at và
 * 3 cột xac_nhan.
 */
export const CONFIRMED_DATA_FIELDS = [
  'ho_ten', 'vai_tro', 'gioi_tinh', 'doi', 'id_bo', 'id_chong', 'trang_thai',
  'nam_sinh', 'ngay_mat', 'ngay_gio_am', 'thong_tin_chong', 'nghe_nghiep',
  'noi_cong_tac', 'hoc_vi', 'hoc_ham', 'giai_thuong', 'so_dien_thoai',
  'dia_chi', 'ghi_chu', 'chua_xac_minh', 'id_me',
] as const;

function normField(v: unknown): string {
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

/** Các trường dữ liệu khác nhau giữa bản cũ và bản mới. */
export function changedDataFields(prev: Member, next: Member): string[] {
  return CONFIRMED_DATA_FIELDS.filter(
    (f) => normField((prev as unknown as Record<string, unknown>)[f]) !== normField((next as unknown as Record<string, unknown>)[f]),
  );
}

/**
 * Sửa sau xác nhận: nếu bản cũ đang da_xac_nhan và có trường dữ liệu đổi,
 * trả về bản mới đã bỏ tích (xac_nhan 'chua' + ghi lý do). Ngược lại null.
 */
export function untickIfEditedAfterConfirm(prev: Member | undefined, next: Member, nowIso: string): Member | null {
  if (!prev || prev.xac_nhan !== 'da_xac_nhan') return null;
  if (changedDataFields(prev, next).length === 0) return null;
  return { ...next, xac_nhan: 'chua', xac_nhan_boi: BOI_SUA_SAU_XAC_NHAN, xac_nhan_luc: nowIso };
}
