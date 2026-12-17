import { maternalIds, displayRole, type DisplayRole } from '../utils/relations';
import { useMemo } from 'react';
import { X, BarChart3 } from 'lucide-react';
import type { Member } from '../types/genealogy';

interface Props {
  open: boolean;
  onClose: () => void;
  members: Member[];
}

function isMartyr(m: Member): boolean {
  return (m.ghi_chu || '').includes('LIỆT SỸ');
}

function martyrYears(m: Member): string {
  const birth = m.nam_sinh || '—';
  const death = m.ngay_mat || '';
  // ngay_mat may be a full date (27/9/1950) or a year; take the year part.
  const deathYear = death ? death.split('/').pop() : '';
  if (deathYear) return `${birth} – ${deathYear}`;
  return `${birth} – chưa rõ năm hi sinh`;
}

export function StatisticsModal({ open, onClose, members }: Props) {
  const stats = useMemo(() => {
    const byGeneration = new Map<number, Record<DisplayRole,number>>();
    const maternal = maternalIds(members);
    let total = 0;
    let alive = 0;
    let deceased = 0;
    const martyrs: Member[] = [];
    for (const m of members) {
      total++;
      if (m.trang_thai === 'con_song') alive++;
      else deceased++;
      if (isMartyr(m)) martyrs.push(m);
      if (!byGeneration.has(m.doi)) {
        byGeneration.set(m.doi, { xuat_dinh: 0, vo_dau: 0, con_re: 0, con_gai: 0, ngoai_nam:0, ngoai_nu:0 });
      }
      const g = byGeneration.get(m.doi)!;
      g[displayRole(m,maternal)]++;
    }
    martyrs.sort((a, b) => a.doi - b.doi || (a.nam_sinh || '').localeCompare(b.nam_sinh || ''));
    return {
      external: members.filter(m=>displayRole(m,maternal)==='ngoai_nam'||displayRole(m,maternal)==='ngoai_nu').length,
      blood: members.filter(m => m.vai_tro === 'con_gai' || m.vai_tro === 'xuat_dinh').length,
      total,
      alive,
      deceased,
      martyrs,
      byGeneration: [...byGeneration.entries()].sort((a, b) => a[0] - b[0]),
    };
  }, [members]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[88vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3 border-b border-stone-200 sticky top-0 bg-white rounded-t-2xl">
          <h2 className="flex items-center gap-2 font-bold text-lg text-red-900">
            <BarChart3 className="w-5 h-5" /> Thống kê gia phả
          </h2>
          <button
            type="button"
            className="p-1.5 rounded-lg hover:bg-stone-100 text-stone-600 cursor-pointer"
            onClick={onClose}
            aria-label="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl border border-stone-200 bg-stone-50 p-3 text-center">
              <div className="text-2xl font-extrabold text-stone-900">{stats.total}</div>
              <div className="text-xs font-medium text-stone-600">Tổng người · {stats.blood} cùng huyết thống</div>
            </div>
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-center">
              <div className="text-2xl font-extrabold text-emerald-800">{stats.alive}</div>
              <div className="text-xs font-medium text-emerald-700">Còn sống</div>
            </div>
            <div className="rounded-xl border border-stone-300 bg-stone-100 p-3 text-center">
              <div className="text-2xl font-extrabold text-stone-800">{stats.deceased}</div>
              <div className="text-xs font-medium text-stone-600">Đã mất</div>
            </div>
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-center">
              <div className="text-2xl font-extrabold text-red-800">{stats.martyrs.length}</div>
              <div className="text-xs font-medium text-red-700">Liệt sỹ</div>
            </div>
          </div>

          {stats.martyrs.length > 0 && (
            <div className="mt-4 rounded-xl border border-red-200 bg-red-50/60 p-3">
              <div className="font-bold text-sm text-red-900 mb-1.5">
                Liệt sỹ ({stats.martyrs.length})
              </div>
              <ul className="space-y-1 text-sm">
                {stats.martyrs.map((m) => (
                  <li key={m.id} className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-semibold text-stone-900">{m.ho_ten}</span>
                    <span className="text-stone-600">Đời {m.doi}</span>
                    <span className="text-stone-600">{martyrYears(m)}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-1.5 text-[11px] text-stone-500">
                Năm hi sinh còn thiếu sẽ được bổ sung sau khi gia đình xác nhận.
              </p>
            </div>
          )}

          <div className="mt-4 text-sm text-emerald-800 font-semibold">Con cháu nhánh ngoại: {stats.external} (không tính suất đinh)</div>
          <div className="overflow-x-auto"><table className="mt-4 w-full text-sm border border-stone-200 rounded-xl overflow-hidden">
            <thead>
              <tr className="bg-red-900 text-amber-50">
                <th className="px-2 py-2 text-left font-semibold">Đời</th>
                <th className="px-2 py-2 text-right font-semibold">Tổng</th>
                <th className="px-2 py-2 text-right font-semibold">Suất đinh (Đỏ)</th>
                <th className="px-2 py-2 text-right font-semibold">Vợ / Con dâu (Hồng)</th>
                <th className="px-2 py-2 text-right font-semibold">Con gái (Xanh dương)</th>
                <th>Con rể (Cam)</th><th>Trai ngoại</th><th>Gái ngoại</th><th>Huyết thống</th>
              </tr>
            </thead>
            <tbody>
              {stats.byGeneration.map(([doi, g]) => (
                <tr key={doi} className="border-t border-stone-200 odd:bg-white even:bg-stone-50">
                  <td className="px-2 py-1.5">
                    <strong>Đời {doi}</strong>
                  </td>
                  <td className="px-2 py-1.5 text-right">{g.xuat_dinh + g.vo_dau + g.con_re + g.con_gai + g.ngoai_nam + g.ngoai_nu}</td>
                  <td className="px-2 py-1.5 text-right">
                    <span className="inline-block w-2.5 h-2.5 rounded-sm bg-red-700 mr-1.5 align-middle" />
                    {g.xuat_dinh}
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    <span className="inline-block w-2.5 h-2.5 rounded-sm bg-pink-600 mr-1.5 align-middle" />
                    {g.vo_dau}
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    <span className="inline-block w-2.5 h-2.5 rounded-sm bg-sky-700 mr-1.5 align-middle" />
                    {g.con_gai}
                  </td>
                  <td className="text-center text-orange-800">{g.con_re}</td><td className="text-center text-emerald-800">{g.ngoai_nam}</td><td className="text-center text-emerald-800">{g.ngoai_nu}</td><td className="text-center">{g.con_gai + g.xuat_dinh + g.ngoai_nam + g.ngoai_nu}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
          <p className="mt-3 text-xs text-stone-500">
            Thống kê tính trên toàn bộ dữ liệu hiện tại (kể cả thẻ đã mất).
          </p>
        </div>
      </div>
    </div>
  );
}
