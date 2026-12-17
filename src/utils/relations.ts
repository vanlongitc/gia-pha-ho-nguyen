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
      const p: Member | undefined = index.get(branchParent(cur, index));
      cur = p ?? (index.get(cur.id_me)?.vai_tro === 'con_gai' ? index.get(cur.id_me) : undefined);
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

/** Presentation only: do not introduce new stored vai_tro values. */
export type DisplayRole = Member['vai_tro'] | 'ngoai_nam' | 'ngoai_nu';
export function displayRole(m: Pick<Member,'id'|'vai_tro'>, maternal: ReadonlySet<string>): DisplayRole {
  if (maternal.has(m.id)) {
    if (m.vai_tro === 'xuat_dinh') return 'ngoai_nam';
    if (m.vai_tro === 'con_gai') return 'ngoai_nu';
  }
  return m.vai_tro;
}
const bloodlineGreen = {label:'', color:'#047857', ink:'#065f46', bg:'#ecfdf5', border:'border-emerald-600', card:'bg-gradient-to-b from-emerald-50 to-white', bar:'bg-emerald-700 text-white', name:'text-emerald-900', badge:'bg-emerald-100 text-emerald-900 border-emerald-200'};
export const DISPLAY_ROLES = {
  xuat_dinh: {label:'Suất đinh', color:'#b91c1c', ink:'#991b1b', bg:'#fef2f2', border:'border-red-700', card:'bg-gradient-to-b from-red-50 to-white', bar:'bg-red-800 text-red-50', name:'text-red-950', badge:'bg-red-100 text-red-900 border-red-200'},
  con_gai: {label:'Con gái dòng họ', color:'#0369a1', ink:'#075985', bg:'#f0f9ff', border:'border-sky-700', card:'bg-gradient-to-b from-sky-50 to-white', bar:'bg-sky-700 text-white', name:'text-sky-950', badge:'bg-sky-100 text-sky-900 border-sky-200'},
  vo_dau: {label:'Vợ / Con dâu', color:'#be185d', ink:'#9d174d', bg:'#fdf2f8', border:'border-pink-600', card:'bg-gradient-to-b from-pink-50 to-white', bar:'bg-pink-700 text-white', name:'text-pink-800', badge:'bg-pink-100 text-pink-900 border-pink-200'},
  con_re: {label:'Chồng / Con rể', color:'#c2410c', ink:'#9a3412', bg:'#fff7ed', border:'border-orange-600', card:'bg-gradient-to-b from-orange-50 to-white', bar:'bg-orange-700 text-white', name:'text-orange-800', badge:'bg-orange-100 text-orange-900 border-orange-200'},
  ngoai_nam: {...bloodlineGreen,label:'Con trai nhánh ngoại'},
  ngoai_nu: {...bloodlineGreen,label:'Con gái nhánh ngoại'},
} satisfies Record<DisplayRole,{label:string;color:string;ink:string;bg:string;border:string;card:string;bar:string;name:string;badge:string}>;

/** Preview the derived branch even before a new record has been saved. */
export function draftIsMaternal(draft: {id_bo?: unknown; id_me?: unknown}, members: Member[], maternal = maternalIds(members)): boolean {
  const father = members.find(m => m.id === String(draft.id_bo ?? ''));
  const mother = members.find(m => m.id === String(draft.id_me ?? ''));
  const anchor = father?.vai_tro === 'con_re' ? mother ?? members.find(m=>m.id===father.id_chong) : father ?? mother;
  return Boolean(anchor && (anchor.vai_tro === 'con_gai' || maternal.has(anchor.id)));
}

export function roleLabel(m: Pick<Member,'id'|'vai_tro'>, maternal: ReadonlySet<string>): string {
  return DISPLAY_ROLES[displayRole(m,maternal)].label;
}
