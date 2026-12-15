import React, { useEffect, useState } from 'react';
import { Save, Trash2, X } from 'lucide-react';
import { CSV_COLUMNS, FIELD_LABELS, Member } from '../types/genealogy';
import { ChangeContextFields } from './ChangeContextFields';
import { canSaveWithChangeContext } from '../utils/changeLog';
import { newBlockingIssues } from '../utils/dataRules.mjs';
import { DataRuleGate, allBypassed, bypassNoteFromReasons } from './DataRuleGate';

interface AdminDirectEditModalProps {
  open: boolean;
  member: Member | null;
  allMembers: Member[];
  isNew?: boolean;
  editorName: string;
  onEditorNameChange: (name: string) => void;
  onSave: (
    updated: Member,
    label: string,
    ctx: { confirmedBy: string; changedBy: string },
  ) => Promise<void>;
  onDelete?: (
    memberId: string,
    ctx: { confirmedBy: string; changedBy: string },
  ) => Promise<void>;
  onClose: () => void;
}

export const AdminDirectEditModal: React.FC<AdminDirectEditModalProps> = ({
  open,
  member,
  allMembers,
  isNew = false,
  editorName,
  onEditorNameChange,
  onSave,
  onDelete,
  onClose,
}) => {
  const [draft, setDraft] = useState<Member | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmedBy, setConfirmedBy] = useState('');
  const [bypassReasons, setBypassReasons] = useState<Record<string, string>>({});

  useEffect(() => {
    if (open && member) {
      setDraft({ ...member });
      setConfirmDelete(false);
      setConfirmedBy('');
      setBypassReasons({});
    }
  }, [open, member]);

  if (!open || !draft) return null;

  const xuatDinhCandidates = allMembers
    .filter((m) => m.vai_tro === (draft.vai_tro === 'con_re' ? 'con_gai' : 'xuat_dinh') && m.id !== draft.id)
    .sort((a, b) => a.doi - b.doi || a.ho_ten.localeCompare(b.ho_ten, 'vi'));
  // Ứng viên Bố gồm cả mẹ con_gai (nối theo mẹ, vd con nối theo mẹ).
  const fatherCandidates = allMembers
    .filter((m) => m.vai_tro !== 'vo_dau' && m.id !== draft.id)
    .sort((a, b) => a.doi - b.doi || a.ho_ten.localeCompare(b.ho_ten, 'vi'));
  // Ứng viên Mẹ: các vợ của bố hiện tại; nối theo mẹ thì chính mẹ con_gai đó.
  const draftFather = draft.id_bo ? allMembers.find((m) => m.id === draft.id_bo) : undefined;
  const motherCandidates =
    draftFather?.vai_tro === 'con_re' ? allMembers.filter(m => m.id === draftFather.id_chong) : draftFather?.vai_tro === 'con_gai'
      ? [draftFather]
      : draftFather
        ? allMembers
            .filter((m) => m.vai_tro === 'vo_dau' && m.id_chong === draftFather.id)
            .sort((a, b) => a.thu_tu - b.thu_tu)
        : [];
  const currentMother =
    draft.id_me && !motherCandidates.some((m) => m.id === draft.id_me)
      ? allMembers.find((m) => m.id === draft.id_me)
      : undefined;

  // Mục 3: lỗi mức Chặn MỚI phát sinh từ bản sửa này khóa nút Lưu,
  // trừ khi Admin điền lý do bỏ qua từng trường hợp (ghi vào nhật ký).
  const proposedMembers = isNew
    ? [...allMembers, draft]
    : allMembers.map((m) => (m.id === draft.id ? draft : m));
  const gateIssues = newBlockingIssues(allMembers, proposedMembers);
  const gateOk = allBypassed(gateIssues, bypassReasons);
  const confirmedByWithBypass =
    gateIssues.length > 0
      ? `${bypassNoteFromReasons(gateIssues, bypassReasons)} ${confirmedBy.trim()}`
      : confirmedBy.trim();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.id.trim() || !draft.ho_ten.trim()) return;
    if (!canSaveWithChangeContext(editorName, confirmedBy) || !gateOk) return;
    setSaving(true);
    try {
      await onSave(
        draft,
        isNew ? `Thêm mới ${draft.ho_ten}` : `Sửa trực tiếp ${draft.ho_ten}`,
        { confirmedBy: confirmedByWithBypass, changedBy: editorName.trim() },
      );
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-5 backdrop-blur-[1px]">
      <div className="bg-[#fdfaf3] w-full max-w-3xl max-h-[92vh] rounded-2xl shadow-2xl border border-amber-900/20 flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 bg-gradient-to-r from-stone-900 to-red-900 text-white flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold">
              {isNew ? '➕ Thêm Thành Viên Mới (Admin)' : `🛠️ Admin Sửa Trực Tiếp: ${draft.ho_ten}`}
            </h2>
            <p className="text-xs text-amber-200/90">
              Chỉnh sửa toàn bộ 23 cột chuẩn CSV • Hỗ trợ nút Hoàn tác (Undo)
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

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          <ChangeContextFields
            editorName={editorName}
            onEditorNameChange={onEditorNameChange}
            confirmedBy={confirmedBy}
            onConfirmedByChange={setConfirmedBy}
          />
          <DataRuleGate
            issues={gateIssues}
            reasons={bypassReasons}
            onReasonsChange={setBypassReasons}
          />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {CSV_COLUMNS.filter((col) => col !== 'id').map((col) => {
              const label = FIELD_LABELS[col];
              const spanFull = col === 'ghi_chu' || col === 'dia_chi';

              if (col === 'vai_tro') {
                return (
                  <div key={col}>
                    <label className="block font-bold text-stone-700 mb-1">{label}</label>
                    <select
                      value={draft.vai_tro}
                      onChange={(e) => {
                        const vt = e.target.value as Member['vai_tro'];
                        setDraft((prev) =>
                          prev
                            ? {
                                ...prev,
                                vai_tro: vt,
                                gioi_tinh: vt === 'xuat_dinh' || vt === 'con_re' ? 'Nam' : 'Nu',
                                id_bo: vt === 'vo_dau' || vt === 'con_re' ? '' : prev.id_bo,
                                id_chong: vt === 'vo_dau' || vt === 'con_re' ? prev.id_chong : '',
                                id_me: vt === 'vo_dau' || vt === 'con_re' ? '' : prev.id_me,
                              }
                            : prev
                        );
                      }}
                      className="w-full px-2.5 py-1.5 border border-stone-300 rounded-lg bg-white font-semibold"
                    >
                      <option value="xuat_dinh">Suất đinh</option>
                      <option value="vo_dau">Vợ / Con dâu</option>
                      <option value="con_gai">Con gái</option>
                      <option value="con_re">Chồng / Con rể</option>
                    </select>
                  </div>
                );
              }

              if (col === 'gioi_tinh') {
                return (
                  <div key={col}>
                    <label className="block font-bold text-stone-700 mb-1">{label}</label>
                    <select
                      value={draft.gioi_tinh}
                      onChange={(e) =>
                        setDraft((prev) =>
                          prev ? { ...prev, gioi_tinh: e.target.value as Member['gioi_tinh'] } : prev
                        )
                      }
                      className="w-full px-2.5 py-1.5 border border-stone-300 rounded-lg bg-white font-semibold"
                    >
                      <option value="Nam">Nam</option>
                      <option value="Nu">Nữ (Nu)</option>
                    </select>
                  </div>
                );
              }

              if (col === 'trang_thai') {
                return (
                  <div key={col}>
                    <label className="block font-bold text-stone-700 mb-1">{label}</label>
                    <select
                      value={draft.trang_thai}
                      onChange={(e) =>
                        setDraft((prev) =>
                          prev
                            ? { ...prev, trang_thai: e.target.value as Member['trang_thai'] }
                            : prev
                        )
                      }
                      className="w-full px-2.5 py-1.5 border border-stone-300 rounded-lg bg-white font-semibold"
                    >
                      <option value="con_song">con_song (Còn sống)</option>
                      <option value="da_mat">da_mat (Đã mất)</option>
                    </select>
                  </div>
                );
              }

              if (col === 'id_me') {
                return (
                  <div key={col}>
                    <label className="block font-bold text-stone-700 mb-1">{label}</label>
                    <select
                      value={draft.id_me}
                      disabled={draft.vai_tro === 'vo_dau' || draft.vai_tro === 'con_re'}
                      onChange={(e) =>
                        setDraft((prev) => (prev ? { ...prev, id_me: e.target.value } : prev))
                      }
                      className="w-full px-2.5 py-1.5 border border-stone-300 rounded-lg bg-white disabled:bg-stone-100 disabled:text-stone-400"
                    >
                      <option value="">-- Chưa rõ / chưa gán mẹ --</option>
                      {currentMother && (
                        <option value={currentMother.id}>
                          {currentMother.ho_ten} — hiện tại, không phải vợ của bố
                        </option>
                      )}
                      {motherCandidates.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.ho_ten}{c.nam_sinh ? ` • sinh ${c.nam_sinh}` : ''}
                        </option>
                      ))}
                    </select>
                    <p className="mt-1 text-stone-500">
                      {draft.vai_tro === 'vo_dau'
                        ? 'Vợ/con dâu không ghi mẹ (để trống).'
                        : motherCandidates.length === 0
                          ? 'Bố chưa có vợ trong dữ liệu nên chưa chọn được mẹ.'
                          : 'Chọn trong các vợ của bố; bố nhiều vợ cần chọn đúng mẹ.'}
                    </p>
                  </div>
                );
              }

              if (col === 'id_bo' || col === 'id_chong') {
                if ((col === 'id_chong') !== (draft.vai_tro === 'con_re' || draft.vai_tro === 'vo_dau')) return null;
                const candidates = col === 'id_bo' ? fatherCandidates : xuatDinhCandidates;
                return (
                  <div key={col}>
                    <label className="block font-bold text-stone-700 mb-1">{label}</label>
                    <select
                      value={draft[col]}
                      onChange={(e) => {
                        const chosenId = e.target.value;
                        const refMember = allMembers.find((m) => m.id === chosenId);
                        setDraft((prev) => {
                          if (!prev) return prev;
                          const next = { ...prev, [col]: chosenId };
                          if (refMember) {
                            next.doi = col === 'id_bo' ? refMember.doi + 1 : refMember.doi;
                          }
                          if (col === 'id_bo' && prev.vai_tro !== 'vo_dau') {
                            // Đổi bố thì gán lại mẹ: nối theo mẹ -> chính mẹ;
                            // bố đúng 1 vợ -> vợ đó; nhiều vợ/chưa có vợ -> trống
                            // (trừ khi mẹ hiện tại vẫn là vợ của bố mới).
                            if (refMember?.vai_tro === 'con_re') next.id_me = refMember.id_chong;
                            else if (refMember?.vai_tro === 'con_gai') {
                              next.id_me = refMember.id;
                            } else if (refMember) {
                              const wives = allMembers.filter(
                                (m) => m.vai_tro === 'vo_dau' && m.id_chong === refMember.id,
                              );
                              next.id_me =
                                wives.length === 1
                                  ? wives[0].id
                                  : wives.some((w) => w.id === prev.id_me)
                                    ? prev.id_me
                                    : '';
                            } else {
                              next.id_me = '';
                            }
                          }
                          return next;
                        });
                      }}
                      className="w-full px-2.5 py-1.5 border border-stone-300 rounded-lg bg-white"
                    >
                      <option value="">-- Chưa nối / Trống --</option>
                      {candidates.map((c) => (
                        <option key={c.id} value={c.id}>
                          [Đời {c.doi}] {c.ho_ten}
                          {col === 'id_bo' && c.vai_tro === 'con_gai' ? ' — mẹ (nối theo mẹ)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              }

              if (col === 'doi' || col === 'thu_tu') {
                return (
                  <div key={col}>
                    <label className="block font-bold text-stone-700 mb-1">{label}</label>
                    <input
                      type="number"
                      min={1}
                      value={draft[col]}
                      onChange={(e) =>
                        setDraft((prev) =>
                          prev ? { ...prev, [col]: Math.max(1, Number(e.target.value) || 1) } : prev
                        )
                      }
                      className="w-full px-2.5 py-1.5 border border-stone-300 rounded-lg bg-white"
                    />
                  </div>
                );
              }

              if (col === 'chua_xac_minh') {
                return (
                  <div key={col} className="sm:col-span-3">
                    <label className="flex items-center gap-2 font-bold text-stone-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.chua_xac_minh === true}
                        onChange={(e) =>
                          setDraft((prev) =>
                            prev ? { ...prev, chua_xac_minh: e.target.checked } : prev
                          )
                        }
                        className="w-4 h-4 accent-amber-700 cursor-pointer"
                      />
                      {label}
                      <span className="font-normal text-stone-500">
                        — tick khi thông tin người này còn cần các cụ xác nhận (đời 1–3 mặc định tick sẵn)
                      </span>
                    </label>
                  </div>
                );
              }

              return (
                <div key={col} className={spanFull ? 'sm:col-span-3' : ''}>
                  <label className="block font-bold text-stone-700 mb-1">{label}</label>
                  <input
                    type="text"
                    value={String(draft[col] ?? '')}
                    onChange={(e) =>
                      setDraft((prev) => (prev ? { ...prev, [col]: e.target.value } : prev))
                    }
                    className="w-full px-2.5 py-1.5 border rounded-lg bg-white border-stone-300"
                  />
                </div>
              );
            })}
          </div>

          <div className="pt-3 border-t border-stone-200 flex flex-wrap items-center justify-between gap-2">
            {!isNew && onDelete ? (
              confirmDelete ? (
                <div className="flex items-center gap-2">
                  <span className="text-rose-800 font-bold">Xác nhận xóa thẻ này?</span>
                  <button
                    type="button"
                    disabled={!canSaveWithChangeContext(editorName, confirmedBy)}
                    title={
                      canSaveWithChangeContext(editorName, confirmedBy)
                        ? undefined
                        : 'Cần điền "Bạn là ai" và "Người xác nhận / nguồn" để ghi nhật ký xóa'
                    }
                    onClick={async () => {
                      await onDelete(draft.id, {
                        confirmedBy: confirmedBy.trim(),
                        changedBy: editorName.trim(),
                      });
                      onClose();
                    }}
                    className="px-3 py-1.5 rounded-lg bg-rose-700 text-white font-bold disabled:opacity-40 cursor-pointer"
                  >
                    Xóa ngay
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="px-2.5 py-1.5 rounded-lg border border-stone-300 cursor-pointer"
                  >
                    Hủy
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="px-3 py-1.5 rounded-xl border border-rose-300 text-rose-800 hover:bg-rose-50 font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Xóa thẻ
                </button>
              )
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl border border-stone-300 font-semibold text-stone-700 hover:bg-stone-100 cursor-pointer"
              >
                Đóng
              </button>
              <button
                type="submit"
                disabled={saving || !canSaveWithChangeContext(editorName, confirmedBy) || !gateOk}
                title={
                  canSaveWithChangeContext(editorName, confirmedBy)
                    ? undefined
                    : 'Cần điền "Bạn là ai" và "Người xác nhận / nguồn" để ghi nhật ký sửa'
                }
                className="px-4 py-2 rounded-xl bg-red-800 hover:bg-red-900 disabled:opacity-40 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Save className="w-4 h-4" />
                {saving ? 'Đang lưu...' : 'Lưu thay đổi'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
