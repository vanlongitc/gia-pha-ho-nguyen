import type { Member } from '../types/genealogy';

export const inLaw = (m: Member) => m.vai_tro === 'vo_dau' || m.vai_tro === 'con_re';

// id_chong is the partner key on an in-law record. Never rewrite biological IDs.
export function branchParent(m: Member, index: Map<string, Member>): string {
  return index.get(m.id_bo)?.vai_tro === 'con_re' ? m.id_me : m.id_bo;
}

export function maternalIds(members: Member[]) {
  const index = new Map(members.map(m => [m.id, m]));
  const result = new Set<string>();
  for (const m of members) {
    const seen = new Set<string>();
    let cur = inLaw(m) ? index.get(m.id_chong) : m;
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      cur = index.get(branchParent(cur, index));
      if (cur?.vai_tro === 'con_gai') {
        result.add(m.id);
        break;
      }
    }
  }
  return result;
}

export function relativeDraft(
  target: Member,
  action: 'add_child' | 'daughter' | 'sibling' | 'add_spouse',
  members: Member[],
  generateId: (generation: number, role: Member['vai_tro'], partner?: string) => string,
) {
  const partner = action === 'add_spouse';
  const sibling = action === 'sibling';
  const role = partner ? (target.vai_tro === 'con_gai' ? 'con_re' : 'vo_dau')
    : action === 'daughter' ? 'con_gai' : 'xuat_dinh';
  const doi = target.doi + (partner || sibling ? 0 : 1);
  const id_bo = partner ? '' : sibling ? target.id_bo : target.id;
  // Never infer a biological father from a marriage alone.
  const id_me = partner ? '' : sibling ? target.id_me
    : target.vai_tro === 'con_gai' ? target.id
    : target.vai_tro === 'con_re' ? target.id_chong : '';
  const index = new Map(members.map(m => [m.id, m]));
  const parent = index.get(id_bo)?.vai_tro === 'con_re' ? id_me : id_bo;
  const peers = members.filter(m => partner ? inLaw(m) && m.id_chong === target.id
    : !inLaw(m) && branchParent(m,index) === parent);
  return {
    id: generateId(doi, role, partner ? target.id : undefined),
    ho_ten: '', doi, vai_tro: role, id_bo, id_me,
    gioi_tinh: role === 'xuat_dinh' || role === 'con_re' ? 'Nam' : 'Nu',
    id_chong: partner ? target.id : '',
    thu_tu: Math.max(0,...peers.map(m => m.thu_tu)) + 1,
    trang_thai: 'con_song',
  };
}
