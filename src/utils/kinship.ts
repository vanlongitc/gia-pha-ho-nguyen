import { inLaw, branchParent } from './relations.ts';
/**
 * Tính xưng hô giữa hai người trong gia phả (lối miền Bắc).
 *
 * Cách làm:
 *  1. Quy vợ (vo_dau) về chồng: vợ gọi và được gọi theo vai của chồng.
 *  2. Tìm tổ chung theo đường máu (id_bo), đếm số đời hai bên.
 *  3. Đường đi qua một con gái (con_gai) thì tính là bên ngoại.
 *  4. Trên/dưới, anh/em xét theo thứ tự nhánh ở cấp con của tổ chung
 *     (con chú con bác), không xét tuổi.
 *  5. Tra tên gọi trong kinshipNames.ts.
 *  6. Đổi tên gọi nếu người được gọi là vợ, hoặc người gọi là vợ (con dâu).
 * Thiếu dữ liệu (thứ tự, giới tính, mẹ) thì trả "Chưa rõ ..." và ghi rõ thiếu gì, không đoán.
 */
import type { Member } from '../types/genealogy';
import { KINSHIP_NAMES as N } from './kinshipNames.ts';

export interface KinshipResult {
  relation: string;
  aCallsB: string;
  bCallsA: string;
  explanation: string;
  path?: string[];
}

interface Term {
  name: string;
  why: string;
}

interface Ctx {
  byId: Map<string, Member>;
  wivesOf: Map<string, Member[]>;
}

type Gender = 'male' | 'female' | 'unknown';

function genderOf(m: Member): Gender {
  if (m.vai_tro === 'con_gai' || m.vai_tro === 'vo_dau') return 'female';
  if (m.gioi_tinh === 'Nam') return 'male';
  if (m.gioi_tinh === 'Nu') return 'female';
  return 'unknown';
}

/** -1: x là nhánh trên (thứ tự nhỏ hơn), 1: nhánh dưới, 0: bằng nhau hoặc thiếu thứ tự. */
function compareOrder(x: Member, y: Member): -1 | 0 | 1 {
  const a = Number(x.thu_tu);
  const b = Number(y.thu_tu);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0 || a === b) return 0;
  return a < b ? -1 : 1;
}

/** Chuỗi đường máu [người, cha/mẹ trong họ, ông/bà, ...] theo bố/mẹ. */
function bloodChain(m: Member, ctx: Ctx): { chain: Member[]; brokenAt: Member | null } {
  const chain: Member[] = [m];
  const seen = new Set([m.id]);
  let cur = m;
  while (cur.id_bo) {
    const parent = ctx.byId.get(branchParent(cur,ctx.byId));
    if (!parent) return { chain, brokenAt: cur };
    if (seen.has(parent.id)) break;
    seen.add(parent.id);
    chain.push(parent);
    cur = parent;
  }
  return { chain, brokenAt: null };
}

/** Người đứng trong đường máu thay cho m: vợ thì là chồng, còn lại là chính m. */
function anchorOf(m: Member, ctx: Ctx): Member | null {
  if (!inLaw(m)) return m;
  const h = m.id_chong ? ctx.byId.get(m.id_chong) : undefined;
  return h && !inLaw(h) ? h : null;
}

const pickByGender = (g: Gender, male: string, female: string, unknown: string) =>
  g === 'male' ? male : g === 'female' ? female : unknown;

function ancestorTerm(n: number, q: Member, side: 'noi' | 'ngoai'): string {
  const g = genderOf(q);
  if (n === 1) return pickByGender(g, N.father, N.mother, `${N.father}/${N.mother}`);
  if (n === 2)
    return pickByGender(g, N.grandfather[side], N.grandmother[side], `${N.grandfather[side]}/${N.grandmother[side]}`);
  if (n === 3) return N.up3;
  if (n === 4) return N.up4;
  const doi = Number(q.doi);
  return N.upFar(n, Number.isFinite(doi) ? doi : undefined);
}

function descendantTerm(n: number, q: Member, side: 'noi' | 'ngoai'): string {
  if (n === 1) return pickByGender(genderOf(q), N.son, N.daughter, N.child);
  if (n === 2) return N.grandchild[side];
  if (n === 3) return N.down3;
  if (n === 4) return N.down4;
  if (n === 5) return N.down5;
  return N.downFar(n);
}

/** P gọi Q là gì, cả hai đều là người trong đường máu (không phải vợ). */
function bloodTerm(p: Member, q: Member, ctx: Ctx): Term {
  const cp = bloodChain(p, ctx);
  const cq = bloodChain(q, ctx);
  const idxQ = new Map(cq.chain.map((m, i) => [m.id, i]));
  let dP = -1;
  let dQ = -1;
  for (let i = 0; i < cp.chain.length; i++) {
    const j = idxQ.get(cp.chain[i].id);
    if (j !== undefined) {
      dP = i;
      dQ = j;
      break;
    }
  }
  if (dP < 0) {
    const broken = cp.brokenAt ?? cq.brokenAt;
    return {
      name: N.notConnected,
      why: broken
        ? `đường nối bị đứt ở ${broken.ho_ten} (mã bố/mẹ "${broken.id_bo}" không có trong gia phả), cần Admin nối lại.`
        : 'chưa tìm thấy tổ chung của hai người.',
    };
  }
  const lca = cp.chain[dP];
  const crossP = cp.chain.slice(1, dP).some((m) => m.vai_tro === 'con_gai');
  const crossQ = cq.chain.slice(1, dQ).some((m) => m.vai_tro === 'con_gai');
  const sideP = crossP ? 'ngoai' : 'noi';
  const sideQ = crossQ ? 'ngoai' : 'noi';
  const gQ = genderOf(q);

  if (dQ === 0) {
    return {
      name: ancestorTerm(dP, q, sideP),
      why: `${q.ho_ten} là bề trên trực hệ, hơn ${dP} đời${crossP ? ', qua đường mẹ (bên ngoại)' : ''}.`,
    };
  }
  if (dP === 0) {
    return {
      name: descendantTerm(dQ, q, sideQ),
      why: `${q.ho_ten} là con cháu trực hệ, kém ${dQ} đời${crossQ ? ', qua đường con gái (bên ngoại)' : ''}.`,
    };
  }

  const branchP = cp.chain[dP - 1];
  const branchQ = cq.chain[dQ - 1];
  const cmp = compareOrder(branchQ, branchP); // -1: nhánh của Q trên nhánh của P
  const orderNote = `tổ chung ${lca.ho_ten}; nhánh ${branchQ.ho_ten} (thứ ${branchQ.thu_tu ?? '?'}) so với nhánh ${branchP.ho_ten} (thứ ${branchP.thu_tu ?? '?'})`;
  const unknownOrder: Term = {
    name: N.unknownOrder,
    why: `${orderNote} trùng hoặc thiếu thứ tự, cần Admin ghi thứ tự con để biết trên dưới.`,
  };

  if (dP === dQ) {
    if (cmp === 0) return unknownOrder;
    if (dP === 1) {
      const name =
        cmp < 0
          ? pickByGender(gQ, N.elderBrother, N.elderSister, N.elderUnknownGender)
          : pickByGender(gQ, N.youngerBrother, N.youngerSister, N.youngerUnknownGender);
      return { name, why: `anh chị em ruột, cùng ${lca.ho_ten}; ${q.ho_ten} thứ ${q.thu_tu}, ${p.ho_ten} thứ ${p.thu_tu}.${gQ === 'unknown' ? ' Thiếu giới tính.' : ''}` };
    }
    const name = cmp < 0 ? pickByGender(gQ, N.elderCousin.male, N.elderCousin.female, N.elderCousin.unknown) : N.youngerCousin;
    return { name, why: `anh em họ cùng đời (${orderNote}): vai theo nhánh, không theo tuổi.` };
  }

  if (dP > dQ) {
    const diff = dP - dQ;
    if (diff <= 2) {
      if (cmp === 0) return unknownOrder;
      const table =
        diff === 1 ? (crossP ? N.maternal : N.paternal) : crossP ? N.maternal2 : N.paternal2;
      const name =
        cmp < 0
          ? gQ === 'female' ? table.elderFemale : table.elderMale
          : pickByGender(gQ, table.youngerMale, table.youngerFemale, `${table.youngerMale}/${table.youngerFemale}`);
      return {
        name,
        why: `${q.ho_ten} trên ${diff} đời, ${crossP ? 'bên ngoại (qua mẹ)' : 'bên nội'}; ${orderNote}, nhánh ${q.ho_ten} ${cmp < 0 ? 'trên' : 'dưới'}.`,
      };
    }
    return { name: ancestorTerm(diff, q, sideP), why: `${q.ho_ten} trên ${diff} đời (${orderNote}).` };
  }

  const diff = dQ - dP;
  const name = diff <= 2 ? N.nephew : descendantTerm(diff, q, sideQ);
  return { name, why: `${q.ho_ten} dưới ${diff} đời (${orderNote}).` };
}

/** Người được gọi là vợ của người PB trong họ: đổi tên gọi theo chồng. */
function forTargetWife(t: Term, pa: Member, b: Member, pb: Member, ctx: Ctx): Term {
  if (t.name === N.father) {
    // b là vợ của bố của pa
    const wives = ctx.wivesOf.get(pb.id) ?? [];
    if (pa.id_me === b.id) return { name: N.mother, why: `${b.ho_ten} là mẹ đẻ.` };
    const own = pa.id_me ? ctx.byId.get(pa.id_me) : undefined;
    if (own && own.vai_tro === 'vo_dau' && own.id_chong === pb.id) {
      const cmp = compareOrder(b, own);
      if (cmp === 0)
        return { name: N.unknown, why: `${b.ho_ten} và mẹ đẻ ${own.ho_ten} đều là vợ của ${pb.ho_ten} nhưng trùng hoặc thiếu thứ tự vợ.` };
      const order = Number(b.thu_tu);
      return {
        name: Number.isFinite(order) && order > 0 ? N.wifeByOrder(order, cmp > 0) : cmp < 0 ? N.seniorWife : N.juniorWife,
        why: `${b.ho_ten} là vợ ${cmp < 0 ? 'trước' : 'sau'} của bố ${pb.ho_ten}; mẹ đẻ là ${own.ho_ten}.`,
      };
    }
    if (wives.length <= 1) return { name: N.mother, why: `${b.ho_ten} là vợ duy nhất của bố ${pb.ho_ten}.` };
    return {
      name: N.unknown,
      why: `bố ${pb.ho_ten} có ${wives.length} vợ nhưng chưa ghi mẹ đẻ: có thể gọi ${N.mother}, ${N.seniorWife} hoặc ${N.juniorWife}.`,
    };
  }
  const mapped = N.wifeOf[t.name];
  if (mapped) return { name: mapped, why: `${b.ho_ten} là vợ của ${pb.ho_ten} (${t.name}); ${t.why}` };
  return { name: t.name, why: `${b.ho_ten} là vợ của ${pb.ho_ten}, gọi theo chồng; ${t.why}` };
}

/** Người gọi là vợ (con dâu): gọi theo chồng, trừ vài vai riêng. */
function forSelfWife(t: Term, a: Member, pa: Member, b: Member, pb: Member, bIsWife: boolean, ctx: Ctx): Term {
  const via = `${a.ho_ten} gọi theo chồng ${pa.ho_ten}`;
  // Bố mẹ chồng
  if (pa.id_bo && pa.id_bo === pb.id) {
    if (bIsWife) return { name: N.motherInLaw, why: `${b.ho_ten} là vợ của bố chồng.` };
    return { name: genderOf(pb) === 'female' ? N.motherInLaw : N.fatherInLaw, why: `${b.ho_ten} là bố/mẹ của chồng.` };
  }
  if (!bIsWife) {
    const siblingMap: Record<string, string> = {
      [N.elderBrother]: N.husbandElderBrother,
      [N.elderSister]: N.husbandElderSister,
      [N.youngerBrother]: N.husbandYoungerBrother,
      [N.youngerSister]: N.husbandYoungerSister,
    };
    if (siblingMap[t.name]) return { name: siblingMap[t.name], why: `${b.ho_ten} là ${t.name.toLowerCase()} của chồng.` };
    if (t.name === N.son || t.name === N.daughter || t.name === N.child) {
      if (b.id_me === a.id) return { name: t.name, why: `${b.ho_ten} là con đẻ.` };
      if (b.id_me) return { name: N.stepChild, why: `${b.ho_ten} là con của chồng với vợ khác.` };
      const wives = ctx.wivesOf.get(pa.id) ?? [];
      if (wives.length <= 1) return { name: t.name, why: `${b.ho_ten} là con của chồng, chồng chỉ có một vợ.` };
      return { name: N.unknown, why: `chồng ${pa.ho_ten} có ${wives.length} vợ nhưng ${b.ho_ten} chưa ghi mẹ.` };
    }
  }
  return { name: t.name, why: `${via}; ${t.why}` };
}

function callTerm(a: Member, b: Member, ctx: Ctx): Term {
  const pa = anchorOf(a, ctx);
  const pb = anchorOf(b, ctx);
  if (!pa || !pb) {
    const w = !pa ? a : b;
    return { name: N.notConnected, why: `${w.ho_ten} chưa nối vợ/chồng.` };
  }
  if (a.vai_tro === 'con_re' || b.vai_tro === 'con_re') {
    const husband = a.vai_tro === 'con_re' ? a : b;
    const other = husband === a ? b : a;
    const wife = ctx.byId.get(husband.id_chong)!;
    const reverse = husband === b;
    if (other === wife || other.id === wife.id)
      return {name: reverse ? N.husband : N.wife, why: 'Hai người là vợ chồng.'};
    if (other.vai_tro === 'vo_dau' && ctx.byId.get(other.id_chong)?.id_bo === husband.id)
      return {name: reverse ? N.fatherInLaw : 'Con dâu', why: 'Vợ của con trai.'};
    if (other.id_bo === husband.id)
      return {name: reverse ? N.father : descendantTerm(1, other, 'noi'), why: 'Quan hệ cha con.'};
    if (other.id_bo === wife.id || other.id_me === wife.id)
      return {name: N.unknown, why: 'Chưa xác nhận quan hệ cha con với người chồng này.'};
    if (wife.id_bo === other.id || wife.id_me === other.id)
      return {name: reverse ? 'Con rể' : genderOf(other) === 'female' ? 'Mẹ vợ' : 'Bố vợ', why: 'Cha mẹ của vợ.'};
    if (pa.id === pb.id) return {name: N.unknownOrder, why: 'Cùng liên kết với một người vợ.'};
    const term = bloodTerm(pa,pb,ctx);
    if (reverse && term.name === N.grandmother.noi) return {name:N.grandfather.noi,why:term.why};
    if (reverse && term.name === N.grandmother.ngoai) return {name:N.grandfather.ngoai,why:term.why};
    if (reverse && term.name === N.elderSister) return {name:'Anh rể',why:term.why};
    if (reverse && term.name === N.youngerSister) return {name:'Em rể',why:term.why};
    return term;
  }
  const aWife = a.vai_tro === 'vo_dau';
  const bWife = b.vai_tro === 'vo_dau';
  if (pa.id === pb.id) {
    if (!aWife && bWife) return { name: N.wife, why: `${b.ho_ten} là vợ của ${a.ho_ten}.` };
    if (aWife && !bWife) return { name: N.husband, why: `${b.ho_ten} là chồng của ${a.ho_ten}.` };
    const cmp = compareOrder(b, a);
    if (cmp === 0) return { name: N.unknownOrder, why: `hai người cùng là vợ của ${pa.ho_ten} nhưng trùng hoặc thiếu thứ tự vợ.` };
    return { name: cmp < 0 ? N.seniorCoWife : N.juniorCoWife, why: `cùng là vợ của ${pa.ho_ten}, ${b.ho_ten} là vợ ${cmp < 0 ? 'trước' : 'sau'}.` };
  }
  let t = bloodTerm(pa, pb, ctx);
  if (t.name === N.notConnected) return t;
  if (aWife) {
    // Con dâu gọi vợ của bố chồng / gọi bố chồng: xử lý trong forSelfWife trước khi đổi theo vợ.
    if (pa.id_bo && pa.id_bo === pb.id) return forSelfWife(t, a, pa, b, pb, bWife, ctx);
  }
  if (bWife) t = forTargetWife(t, pa, b, pb, ctx);
  if (aWife) t = forSelfWife(t, a, pa, b, pb, bWife, ctx);
  return t;
}

/**
 * Xưng hô hai chiều giữa hai người.
 * aCallsB: A gọi B là gì. bCallsA: B gọi A là gì.
 */
export function calculateVietnameseKinship(
  self: Member,
  target: Member,
  members: Member[],
): KinshipResult | null {
  const byId = new Map(members.map((m) => [m.id, m]));
  if (!byId.get(self.id) || !byId.get(target.id)) return null;
  if (self.id === target.id) {
    return { relation: N.self, aCallsB: N.self, bCallsA: N.self, explanation: 'Bạn đã chọn chính mình.' };
  }
  const wivesOf = new Map<string, Member[]>();
  for (const m of members) {
    if (m.vai_tro === 'vo_dau' && m.id_chong) {
      const list = wivesOf.get(m.id_chong) ?? [];
      list.push(m);
      wivesOf.set(m.id_chong, list);
    }
  }
  const ctx: Ctx = { byId, wivesOf };
  const ab = callTerm(self, target, ctx);
  const ba = callTerm(target, self, ctx);
  return {
    relation: ab.name,
    aCallsB: ab.name,
    bCallsA: ba.name,
    explanation: `${self.ho_ten} gọi ${target.ho_ten} là "${ab.name}": ${ab.why} ${target.ho_ten} gọi ${self.ho_ten} là "${ba.name}": ${ba.why}`,
  };
}
