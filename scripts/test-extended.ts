import { duongToIds } from '../src/utils/duongTo';
import assert from 'node:assert/strict';
import { CSV_COLUMNS, type Member } from '../src/types/genealogy';
import { parseCSVToMembers,parseMembersCsv,serializeMembersCsv,parseBackupJson,serializeBackupJson } from '../src/utils/csv';
import { computeEldestSonIds, normalizeHoTen, getFamilyRelations,buildLunarAnniversaryCalendar } from '../src/utils/genealogyRules';
import { buildOrgTreeLayout, familyCardHeight, CARD_HEADER_H, EDIT_ROW_H, WIFE_ROW_H } from '../src/utils/treeLayout';
import { buildPosterTree } from '../src/utils/posterLayout';
import { calculateVietnameseKinship } from '../src/utils/kinship';
import { maternalIds,relativeDraft,displayRole,draftIsMaternal,roleLabel,DISPLAY_ROLES } from '../src/utils/relations';
import { checkDataRules,blockingIssues } from '../src/utils/dataRules.mjs';

const make = (id:string,doi:number,role:Member['vai_tro'],id_bo='',id_me='',id_chong='') => ({
  ...Object.fromEntries(CSV_COLUMNS.map(k => [k,''])),id,doi,ho_ten:id.toUpperCase(),vai_tro:role,id_bo,id_me,id_chong,
  thu_tu:1,gioi_tinh:role==='con_gai'?'Nu':'Nam',trang_thai:'con_song',chua_xac_minh:false,
} as Member);
const root=make('A',1,'xuat_dinh');
const daughter=make('B',2,'con_gai','A');
const legacy=make('C',3,'xuat_dinh','B','B');
const old=[root,daughter,legacy];
const snapshot=JSON.stringify(old);
const husband={...make('H',2,'con_re','','','B'),trang_thai:'da_mat' as const,ngay_gio_am:'12/03'};
const child={...make('D',3,'con_gai','H','B'),thu_tu:2};
const family=[...old,husband,child];
for(let i=4;i<=15;i++) family.push(make('G'+i,i,'con_gai',family.at(-1)!.id,family.at(-1)!.id));
const rel=(id:string)=>getFamilyRelations(family,id);
assert.equal(rel('D').father?.id,'H');
assert.equal(rel('C').father,null);
assert.equal(rel('D').mother?.id,'B');
assert.equal(rel('B').spouse?.id,'H');
assert.equal(rel('H').spouse?.id,'B');
assert.equal(rel('H').children.length,1);
assert.equal(rel('B').children.length,2);
assert.equal(rel('D').siblings[0].id,'C');
assert.ok(maternalIds(family).has('G15'));
const kin=(a:Member,b:Member)=>calculateVietnameseKinship(a,b,family)!;
assert.equal(kin(child,root).aCallsB,'Ông ngoại');
assert.equal(kin(child,root).bCallsA,'Cháu ngoại');
assert.equal(kin(daughter,husband).aCallsB,'Chồng');
assert.equal(kin(husband,daughter).aCallsB,'Vợ');
assert.equal(kin(child,husband).aCallsB,'Bố');
assert.equal(kin(legacy,husband).aCallsB,'Chưa rõ');
assert.equal(kin(family[5],husband).aCallsB,'Ông ngoại');
assert.equal(kin(root,husband).aCallsB,'Con rể');
assert.equal(buildLunarAnniversaryCalendar(family).byMonth[3].length,1);
const layout=buildOrgTreeLayout(family,new Set());
const cards=layout.cards;
assert.deepEqual(duongToIds(layout.cardById,'D'),['A','B','D']);
assert.deepEqual(duongToIds(layout.cardById,'H'),['A','B']);
assert.ok([1,2,3,4].every(doi=>family.some(member=>member.doi===doi && member.trang_thai==='con_song')));
assert.equal(cards.length,family.length-1);
assert.equal(cards.find(c=>c.member.id==='B')?.wives[0].id,'H');
assert.equal(buildPosterTree(family).childrenOf.get('B')?.length,2);
assert.equal(buildPosterTree(family).roots.length,1);
assert.equal(CSV_COLUMNS.length,26);
assert.deepEqual(parseBackupJson(serializeBackupJson(family,[])).members,family);
assert.deepEqual(parseMembersCsv(serializeMembersCsv(family)).map(m=>[m.id,m.vai_tro,m.id_bo,m.id_me,m.id_chong]),
 family.map(m=>[m.id,m.vai_tro,m.id_bo,m.id_me,m.id_chong]));
assert.deepEqual(blockingIssues(checkDataRules(family).issues),[]);
const draft=(m:Member,a:Parameters<typeof relativeDraft>[1])=>relativeDraft(m,a,family,()=> 'NEW');
assert.equal(draft(husband,'daughter').id_me,'B');
assert.equal(draft(daughter,'add_spouse').vai_tro,'con_re');
assert.equal(draft(root,'add_spouse').vai_tro,'vo_dau');
assert.equal(draft(child,'sibling').doi,3);
assert.equal(draft(child,'add_child').doi,4);
assert.equal(JSON.stringify(old),snapshot);
console.log('V1.1 — gia đình giả lập 15 đời đạt');

const csv=serializeMembersCsv(family);
assert.equal(parseCSVToMembers(csv+'\n'+csv.split('\n')[1]).members.length,0);
assert.equal(parseCSVToMembers(csv.replace('con_re','unknown_role')).members.length,0);
assert.throws(()=>parseBackupJson(serializeBackupJson([...family,root],[])));
assert.throws(()=>parseBackupJson('{"members":[]}'));

 // V1.2 hotfix: siblings are independent, each spouse belongs to exactly one card.
 assert.equal(normalizeHoTen('  NGUYỄN   THỊ DUNG  '), 'Nguyễn Thị Dung');
 assert.equal(normalizeHoTen('Phan Hữu Tuấn'.normalize('NFD')), 'Phan Hữu Tuấn');
 const sisterA={...make('S1',2,'con_gai','A'),ho_ten:'Nguyễn Thị Dung',thu_tu:3};
 const sisterB={...make('S2',2,'con_gai','A'),ho_ten:'Nguyễn Thị Nga',thu_tu:4};
 const sonInLaw={...make('S1H',2,'con_re','','','S1'),ho_ten:'Phan Hữu Tuấn'};
 const sisters=[root,sisterA,sisterB,sonInLaw];
 for (const onlyDoi of [undefined,2]) {
   for (const edit of [false,true]) {
     const tree=buildOrgTreeLayout(sisters,new Set(),null,edit,undefined,undefined,onlyDoi);
     const a=tree.cardById.get('S1')!, b=tree.cardById.get('S2')!;
     assert.notEqual(a,b);
     assert.equal(tree.cardById.get('S1H'),a);
     assert.deepEqual(a.wives.map(w=>w.id),['S1H']);
     assert.equal(b.wives.length,0);
     assert.ok(a.x+a.width<b.x);
     assert.ok(a.height >= CARD_HEADER_H+35+WIFE_ROW_H+(edit?EDIT_ROW_H:0)+12);
     assert.equal(a.height, familyCardHeight(sisterA,[sonInLaw],edit));
   }
 }
 console.log('Hotfix: hai chị em hai khung, con rể đúng vợ, không chồng khung, tên viết thường đạt');

const outside = maternalIds(family);
assert.equal(displayRole(root,outside),'xuat_dinh');
assert.equal(displayRole(daughter,outside),'con_gai');
assert.equal(displayRole(husband,outside),'con_re');
assert.equal(displayRole(legacy,outside),'ngoai_nam');
assert.equal(displayRole(child,outside),'ngoai_nu');
assert.equal(displayRole(family.at(-1)!,outside),'ngoai_nu');
assert.equal(roleLabel(legacy,outside),'Con trai nhánh ngoại');
assert.ok(draftIsMaternal({id_bo:husband.id,id_me:daughter.id},family));
assert.ok(draftIsMaternal({id_bo:daughter.id},family));
assert.ok(draftIsMaternal({id_bo:legacy.id},family));
assert.equal(draftIsMaternal({id_bo:root.id},family),false);
assert.equal(computeEldestSonIds(family).eldestSonIds.has(legacy.id),false);
assert.notEqual(DISPLAY_ROLES.con_re.color,DISPLAY_ROLES.vo_dau.color);
assert.equal(DISPLAY_ROLES.ngoai_nam.color,DISPLAY_ROLES.ngoai_nu.color);
assert.equal(JSON.stringify(old),snapshot);
console.log('V1.3: tự nhận diện nhánh ngoại qua nhiều đời, suất đinh và màu phối ngẫu đạt');
