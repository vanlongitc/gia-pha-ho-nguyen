import { relativeDraft } from '../utils/relations';
import React, { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Lock, Send, X } from 'lucide-react';
import { PasswordInput } from './PasswordInput';
import {
  CSV_COLUMNS,
  CsvColumnKey,
  FIELD_LABELS,
  FieldDelta,
  Member,
  PendingRequest,
  REQUEST_TYPE_LABELS,
  RequestType,
  UserRole,
} from '../types/genealogy';

interface ProposalModalProps {
  open: boolean;
  targetMember: Member | null;
  initialMode?: 'edit' | 'add_child' | 'add_spouse' | 'daughter' | 'sibling';
  allMembers: Member[];
  pendingRequests: PendingRequest[];
  role: UserRole;
  onLoginPassword: (password: string, asAdmin?: boolean) => Promise<UserRole | null>;
  generateNextMemberId: (doi: number, vaiTro: Member['vai_tro'], husbandId?: string) => string;
  onSubmitProposal: (params: {
    targetId: string;
    baseVersion: number;
    type: string;
    note: string;
    by: string;
    changes: Record<string, FieldDelta>;
  }) => Promise<unknown>;
  onClose: () => void;
  /** Mục 4: gửi từ trang xác nhận theo chi -> pending_requests type='xac_nhan'. */
  requestTypeOverride?: string;
  /** Trang xác nhận: không hiện số điện thoại/địa chỉ trong form sửa. */
  hidePrivateFields?: boolean;
  /** Chỉ sửa hồ sơ hiện tại (ẩn tab thêm con/vợ). */
  editOnly?: boolean;
  /** Điền sẵn tên người gửi (tên tự khai ở trang xác nhận). */
  initialSenderName?: string;
  /** Ghi chú điền sẵn (vd quan hệ tự khai ở trang xác nhận). */
  initialNote?: string;
}

const EDITABLE_PROFILE_FIELDS: CsvColumnKey[] = [
  'ho_ten',
  'trang_thai',
  'nam_sinh',
  'ngay_mat',
  'ngay_gio_am',
  'thong_tin_chong',
  'nghe_nghiep',
  'noi_cong_tac',
  'hoc_vi',
  'hoc_ham',
  'giai_thuong',
  'so_dien_thoai',
  'dia_chi',
  'ghi_chu',
];

export const ProposalModal: React.FC<ProposalModalProps> = ({
  open,
  targetMember,
  initialMode = 'edit',
  allMembers,
  pendingRequests,
  role,
  onLoginPassword,
  generateNextMemberId,
  onSubmitProposal,
  onClose,
  requestTypeOverride,
  hidePrivateFields = false,
  editOnly = false,
  initialSenderName,
  initialNote,
}) => {
  const [passwordInput, setPasswordInput] = useState('');
  const [authError, setAuthError] = useState('');

  const [mode, setMode] = useState<'edit' | 'add_child' | 'add_spouse' | 'daughter' | 'sibling'>(initialMode);
  const [reqType, setReqType] = useState<RequestType>('CAP_NHAT_MOI');
  const [senderName, setSenderName] = useState(() => {
    try {
      return localStorage.getItem('gia_pha_sender_name') || '';
    } catch {
      return '';
    }
  });
  const [note, setNote] = useState('');
  const [draft, setDraft] = useState<Record<string, string | number>>({});
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!open || !targetMember) return;

    setErrorMsg('');
    setNote(initialNote?.trim() ?? '');
    if (initialSenderName?.trim()) setSenderName(initialSenderName.trim());

    switchMode(editOnly ? 'edit' : initialMode);
  }, [open, targetMember, initialMode, allMembers, generateNextMemberId]);

  const existingPendingForTarget = useMemo(() => {
    if (!targetMember) return [];
    return pendingRequests.filter(
      (r) => r.status === 'PENDING' && r.target_id === targetMember.id
    );
  }, [pendingRequests, targetMember]);

  const editableFields = hidePrivateFields
    ? EDITABLE_PROFILE_FIELDS.filter((c) => c !== 'so_dien_thoai' && c !== 'dia_chi')
    : EDITABLE_PROFILE_FIELDS;

  // Compute field-level delta in real-time
  const computedChanges = useMemo(() => {
    if (!targetMember) return {};
    const changes: Record<string, FieldDelta> = {};

    if (mode === 'add_child' || mode === 'add_spouse') {
      changes._action = { old: '', new: 'CREATE_MEMBER' };
      for (const col of CSV_COLUMNS) {
        if (col === 'chua_xac_minh') continue;
        const val = draft[col];
        if (val !== undefined && String(val).trim() !== '') {
          changes[col] = {
            old: '',
            new: col === 'doi' || col === 'thu_tu' ? Number(val) || 1 : String(val).trim(),
          };
        }
      }
      return changes;
    }

    for (const col of editableFields) {
      const oldVal = String(targetMember[col] ?? '').trim();
      const newVal = String(draft[col] ?? '').trim();
      if (oldVal !== newVal) {
        changes[col] = { old: oldVal, new: newVal };
      }
    }
    return changes;
  }, [draft, editableFields, mode, targetMember]);

  if (!open || !targetMember) return null;

  const handleUnlockMember = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await onLoginPassword(passwordInput);
    if (!res) {
      setAuthError('Mật khẩu chưa đúng. Vui lòng nhập mật khẩu Thành viên (hoặc Admin).');
    } else {
      setAuthError('');
      setPasswordInput('');
    }
  };

  const switchMode = (nextMode: 'edit' | 'add_child' | 'add_spouse' | 'daughter' | 'sibling') => {
    setMode(nextMode === 'daughter' || nextMode === 'sibling' ? 'add_child' : nextMode);
    setErrorMsg('');
    if (nextMode !== 'edit') {
      setReqType('THEM_NGUOI');
      setDraft(relativeDraft(targetMember, nextMode, allMembers, generateNextMemberId));
    } else {
      setReqType('CAP_NHAT_MOI');
      const init: Record<string, string | number> = {};
      for (const col of CSV_COLUMNS) {
        // "Chưa xác minh" + mẹ (id_me) là Admin-only, không đưa vào đề xuất.
        if (col === 'chua_xac_minh' || col === 'id_me') continue;
        init[col] = targetMember[col];
      }
      setDraft(init);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!senderName.trim()) {
      setErrorMsg('Vui lòng nhập Họ tên người gửi đề xuất.');
      return;
    }
    if (!note.trim()) {
      setErrorMsg('Vui lòng nhập Ghi chú (Note) mô tả nội dung/nguồn thông tin.');
      return;
    }
    if ((mode === 'add_child' || mode === 'add_spouse') && !String(draft.ho_ten ?? '').trim()) {
      setErrorMsg('Vui lòng nhập Họ và tên thành viên mới.');
      return;
    }
    if (Object.keys(computedChanges).length === 0) {
      setErrorMsg('Bạn chưa thay đổi trường thông tin nào so với hồ sơ hiện tại.');
      return;
    }

    setSubmitting(true);
    try {
      try {
        localStorage.setItem('gia_pha_sender_name', senderName.trim());
      } catch {
        // ignore
      }

      const finalTargetId =
        mode === 'add_child' || mode === 'add_spouse'
          ? String(draft.id)
          : targetMember.id;

      await onSubmitProposal({
        targetId: finalTargetId,
        baseVersion: mode === 'edit' ? targetMember.version : 0,
        type: requestTypeOverride ?? reqType,
        note: note.trim(),
        by: senderName.trim(),
        changes: computedChanges,
      });
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Không thể gửi đề xuất.');
    } finally {
      setSubmitting(false);
    }
  };

  const deltaFieldCount = Object.keys(computedChanges).filter((k) => k !== '_action').length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-5 backdrop-blur-[1px]">
      <div className="bg-[#fdfaf3] w-full max-w-2xl max-h-[92vh] rounded-2xl shadow-2xl border border-amber-900/20 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-red-900 to-red-800 text-white flex items-center justify-between">
          <div>
            <h2 className="text-base sm:text-lg font-bold">
              Gửi Đề Xuất Cập Nhật Thông Tin Gia Phả
            </h2>
            <p className="text-xs text-red-100/90">
              Đối tượng gốc: <strong>{targetMember.ho_ten}</strong> (Đời {targetMember.doi})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full bg-white/15 hover:bg-white/25 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* If currently Guest -> Prompt for Member Password */}
        {role === 'guest' ? (
          <form onSubmit={handleUnlockMember} className="p-6 space-y-4">
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-sm flex items-start gap-3">
              <Lock className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">Yêu cầu xác thực Thành viên dòng họ</div>
                <p className="text-xs mt-1 text-amber-900/90">
                  Để tránh người lạ gửi dữ liệu rác, vui lòng nhập mật khẩu <strong>Thành viên</strong>{' '}
                  (hoặc mật khẩu Admin) trước khi gửi đề xuất vào hàng chờ phê duyệt.
                </p>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-stone-700 mb-1">
                Mật khẩu Thành viên
              </label>
              <PasswordInput
                value={passwordInput}
                onChange={setPasswordInput}
                placeholder="Nhập mật khẩu thành viên..."
                autoFocus
                className="py-2"
              />
              {authError && <p className="text-xs text-red-700 font-semibold mt-1.5">{authError}</p>}
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl border border-stone-300 text-xs font-semibold text-stone-700 hover:bg-stone-100 cursor-pointer"
              >
                Đóng
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-red-800 hover:bg-red-900 text-white text-xs font-bold cursor-pointer"
              >
                Xác nhận mật khẩu
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
            {/* Notice if target already has pending requests in FIFO queue */}
            {mode === 'edit' && existingPendingForTarget.length > 0 && (
              <div className="p-3 rounded-xl bg-amber-100 border border-amber-400 text-amber-950 flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <strong>Lưu ý:</strong> Thành viên <strong>{targetMember.ho_ten}</strong> hiện đang
                  có <strong>{existingPendingForTarget.length} đề xuất chờ Admin duyệt</strong> (gửi
                  bởi: {existingPendingForTarget.map((r) => r.by).join(', ')}). Đề xuất mới của bạn
                  vẫn sẽ được xếp hàng FIFO và gộp trường (Delta Merge) an toàn không mất dữ liệu!
                </div>
              </div>
            )}

            {/* Mode Tabs (Edit current vs Add child vs Add spouse) */}
            {!editOnly && (targetMember.vai_tro === 'xuat_dinh' || targetMember.vai_tro === 'con_gai') && (
              <div className="flex flex-wrap gap-1.5 p-1 bg-stone-200/70 rounded-xl">
                <button
                  type="button"
                  onClick={() => switchMode('edit')}
                  className={`flex-1 py-1.5 px-2.5 rounded-lg font-bold transition cursor-pointer ${
                    mode === 'edit'
                      ? 'bg-white text-red-900 shadow-2xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  ✏️ Sửa hồ sơ {targetMember.ho_ten}
                </button>
                <button
                  type="button"
                  onClick={() => switchMode(initialMode === 'sibling' ? 'sibling' : 'add_child')}
                  className={`flex-1 py-1.5 px-2.5 rounded-lg font-bold transition cursor-pointer ${
                    mode === 'add_child'
                      ? 'bg-white text-red-900 shadow-2xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  {initialMode === 'sibling' && mode === 'add_child' ? 'Anh chị em' : 'Thêm con'} (Đời {mode === 'add_child' ? draft.doi : targetMember.doi + 1})
                </button>
                <button
                  type="button"
                  onClick={() => switchMode('add_spouse')}
                  className={`flex-1 py-1.5 px-2.5 rounded-lg font-bold transition cursor-pointer ${
                    mode === 'add_spouse'
                      ? 'bg-white text-red-900 shadow-2xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  💍 {targetMember.vai_tro === 'con_gai' ? 'Thêm chồng' : 'Thêm vợ'}
                </button>
              </div>
            )}

            {/* Required Sender Metadata: Sender Name + Update Type + Mandatory Note */}
            <div className="bg-white rounded-xl border border-amber-300 p-3.5 space-y-3 shadow-2xs">
              <div className="font-bold text-red-900 uppercase tracking-wider text-[11px]">
                1. Thông tin người gửi đề xuất (Bắt buộc)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">
                    Họ tên người gửi <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={senderName}
                    onChange={(e) => setSenderName(e.target.value)}
                    placeholder="VD: Mẫu Văn An (chi 2, Đời 7)"
                    className="w-full px-3 py-1.5 border border-stone-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-stone-700 mb-1">
                    Loại cập nhật <span className="text-red-600">*</span>
                  </label>
                  <select
                    value={requestTypeOverride ?? reqType}
                    onChange={(e) => setReqType(e.target.value as RequestType)}
                    disabled={mode !== 'edit' || Boolean(requestTypeOverride)}
                    className="w-full px-3 py-1.5 border border-stone-300 rounded-lg bg-white font-semibold"
                  >
                    {Object.entries(REQUEST_TYPE_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-semibold text-stone-700 mb-1">
                  Ghi chú / Lý do cập nhật (Note bắt buộc) <span className="text-red-600">*</span>
                </label>
                <textarea
                  rows={2}
                  required
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="VD: Bổ sung ngày giỗ âm lịch theo bia mộ tại nghĩa trang dòng họ / Thêm cháu mới sinh năm 2026..."
                  className="w-full px-3 py-1.5 border border-stone-300 rounded-lg bg-white"
                />
              </div>
            </div>

            {/* Profile Fields */}
            <div className="bg-white rounded-xl border border-stone-200 p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-bold text-red-900 uppercase tracking-wider text-[11px]">
                  2. Nội dung thông tin {mode === 'edit' ? 'chỉnh sửa' : 'thành viên mới'}
                </span>
                {mode === 'edit' && (
                  <span className="text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                    Đã sửa {deltaFieldCount} trường
                  </span>
                )}
              </div>

              {mode === 'add_child' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 bg-red-50/50 p-2.5 rounded-lg border border-red-200">
                  <div>
                    <label className="block font-semibold text-stone-700 mb-1">Vai trò con</label>
                    <select
                      value={String(draft.vai_tro)}
                      onChange={(e) => {
                        const vt = e.target.value as Member['vai_tro'];
                        setDraft((prev) => ({
                          ...prev,
                          vai_tro: vt,
                          gioi_tinh: vt === 'xuat_dinh' ? 'Nam' : 'Nu',
                        }));
                      }}
                      className="w-full px-2.5 py-1.5 border border-stone-300 rounded-lg bg-white font-semibold"
                    >
                      <option value="xuat_dinh">Con trai (Suất đinh - Đỏ)</option>
                      <option value="con_gai">Con gái (Xanh)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-stone-700 mb-1">
                      Thứ tự con (trái → phải)
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={Number(draft.thu_tu) || 1}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, thu_tu: Number(e.target.value) || 1 }))
                      }
                      className="w-full px-2.5 py-1.5 border border-stone-300 rounded-lg bg-white"
                    />
                  </div>
                </div>
              )}

              {mode === 'add_spouse' && (
                <div className="grid grid-cols-2 gap-2.5 bg-stone-100 p-2.5 rounded-lg border border-stone-300">
                  <div>
                    <label className="block font-semibold text-stone-700 mb-1">
                      Thứ tự vợ/chồng (1, 2, 3...)
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={Number(draft.thu_tu) || 1}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, thu_tu: Number(e.target.value) || 1 }))
                      }
                      className="w-full px-2.5 py-1.5 border border-stone-300 rounded-lg bg-white"
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {editableFields.map((col) => {
                  if (col === 'thong_tin_chong' && draft.vai_tro !== 'con_gai') return null;

                  const isChanged =
                    mode === 'edit' &&
                    String(targetMember[col] ?? '').trim() !== String(draft[col] ?? '').trim();

                  return (
                    <div
                      key={col}
                      className={col === 'ghi_chu' || col === 'dia_chi' ? 'sm:col-span-2' : ''}
                    >
                      <label className="block font-semibold text-stone-700 mb-1">
                        {FIELD_LABELS[col]}
                        {isChanged && (
                          <span className="ml-1.5 text-[10px] text-amber-800 bg-amber-100 px-1.5 py-0.2 rounded font-bold">
                            Đã thay đổi
                          </span>
                        )}
                      </label>
                      {col === 'trang_thai' ? (
                        <select
                          value={String(draft.trang_thai ?? 'con_song')}
                          onChange={(e) =>
                            setDraft((prev) => ({ ...prev, trang_thai: e.target.value }))
                          }
                          className={`w-full px-3 py-1.5 border rounded-lg bg-white font-semibold ${
                            isChanged ? 'border-amber-500 bg-amber-50/40' : 'border-stone-300'
                          }`}
                        >
                          <option value="con_song">Còn sống</option>
                          <option value="da_mat">Đã mất</option>
                        </select>
                      ) : col === 'ghi_chu' ? (
                        <textarea
                          rows={2}
                          value={String(draft[col] ?? '')}
                          onChange={(e) => setDraft((prev) => ({ ...prev, [col]: e.target.value }))}
                          className={`w-full px-3 py-1.5 border rounded-lg bg-white ${
                            isChanged ? 'border-amber-500 bg-amber-50/40' : 'border-stone-300'
                          }`}
                        />
                      ) : (
                        <input
                          type="text"
                          value={String(draft[col] ?? '')}
                          onChange={(e) => setDraft((prev) => ({ ...prev, [col]: e.target.value }))}
                          placeholder={
                            col === 'ngay_gio_am'
                              ? 'VD: 24/01'
                              : col === 'ho_ten'
                              ? 'VD: MẪU VĂN AN'
                              : ''
                          }
                          className={`w-full px-3 py-1.5 border rounded-lg bg-white ${
                            isChanged ? 'border-amber-500 bg-amber-50/40' : 'border-stone-300'
                          }`}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {errorMsg && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-300 text-red-800 font-semibold">
                ❌ {errorMsg}
              </div>
            )}

            <div className="flex items-center justify-between pt-2 border-t border-stone-200">
              <span className="text-[11px] text-stone-500 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                Đề xuất sẽ vào hàng chờ FIFO để Admin xét duyệt, không ghi đè trực tiếp.
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-xl border border-stone-300 font-semibold text-stone-700 hover:bg-stone-100 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 rounded-xl bg-red-800 hover:bg-red-900 disabled:opacity-50 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  {submitting ? 'Đang gửi...' : 'Gửi vào hàng chờ'}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
