import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';

const db = new PGlite();
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const bootstrap = read('./test-gan-me-thanh-vien.mjs').split('await db.exec(`')[1].split('`);')[0];
await db.exec(bootstrap);
await db.exec(read('../supabase/schema.sql'));
await db.exec(`
  create or replace function auth.uid() returns uuid language sql stable as $$
    select (auth.jwt()->>'sub')::uuid
  $$;
  insert into public.members(id,ho_ten,vai_tro,doi,thu_tu) values ('ROOT','CỤ MẪU','xuat_dinh',1,7);
`);
const legacy = async () => (await db.query(`select to_jsonb(m)-array['biet_danh','noi_an_tang','link_ban_do'] as row
  from public.members m order by id`)).rows;
const baseline = await legacy();
const migration = read('../supabase/v1.2-upstream-integration.sql');
await db.exec(migration);
await db.exec(migration);
assert.deepEqual(await legacy(), baseline);

async function role(name) {
  await db.exec('reset role');
  const claims = {sub:'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', app_metadata:{role:name}};
  await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify(claims)]);
  await db.exec(name === 'anon' ? 'set role anon' : 'set role authenticated');
}
const commit = (rows, removals=[]) => db.query("select public.commit_family_v12($1::jsonb,$2::jsonb,'{}')",
  [JSON.stringify(rows), JSON.stringify(removals)]);
const daughter = {id:'W',ho_ten:'CON GÁI MẪU',vai_tro:'con_gai',gioi_tinh:'Nu',doi:2,id_bo:'ROOT',thu_tu:4};
const husband = {id:'H',ho_ten:'CON RỂ MẪU',vai_tro:'con_re',gioi_tinh:'Nam',doi:2,id_chong:'W',thu_tu:1};
const child = {id:'G',ho_ten:'CHÁU MẪU',vai_tro:'xuat_dinh',doi:3,id_bo:'H',id_me:'W',thu_tu:2,
  biet_danh:'Tên thử',noi_an_tang:'Địa điểm giả',link_ban_do:'https://example.invalid/map'};
await role('anon');
await assert.rejects(db.query('select * from members'),{code:'42501'});
await assert.rejects(db.query('select public.allow_password_attempt_v12()'),{code:'42501'});
await role('member');
await assert.rejects(commit([daughter]),{code:'42501'});
await assert.rejects(db.query('select public.allow_password_attempt_v12()'),{code:'42501'});
await role('admin');
await assert.rejects(db.query("select public.save_members('[]')"),{code:'42501'});
await assert.rejects(db.query("update public.members set thu_tu=1"),{code:'42501'});
await commit([daughter,husband,child]);
const after = await legacy();
assert.equal(after.find(r=>r.row.id==='ROOT').row.thu_tu,7);
await assert.rejects(commit([{...child,expected_version:1},{...daughter,expected_version:2}]));
await assert.rejects(commit([{...child,expected_version:1}],[{id:'H',expected_version:1}]));
assert.deepEqual(await legacy(),after);
const profile = async () => (await db.query("select biet_danh,noi_an_tang,link_ban_do from public.members where id='G'")).rows[0];
const fields = await profile();
assert.equal(fields.biet_danh,child.biet_danh);
const oldPayload = {...child,ho_ten:'CHÁU MẪU SỬA',expected_version:1};
for (const k of ['biet_danh','noi_an_tang','link_ban_do']) delete oldPayload[k];
await commit([oldPayload]);
assert.deepEqual(await profile(),fields);
assert.equal((await db.query("select count(*)::int n from public.member_changes where member_id='G'")).rows[0].n>0,true);
for (let attempt=0;attempt<6;attempt++) {
  assert.equal((await db.query('select public.allow_password_attempt_v12() as ok')).rows[0].ok,attempt<5);
}
await db.exec('reset role');
await db.exec(`insert into storage.objects(bucket_id,name) values
  ('gia-pha-media','mo/G/test-1.jpg'), ('gia-pha-media','mo/G/test-2.jpg')`);
await role('member');
const mediaId = (await db.query("select public.add_grave_photo('G','mo/G/test-1.jpg','Ảnh mộ','Người thử') as id")).rows[0].id;
const replacement = (await db.query("select public.thay_anh_mo('G',$1,'mo/G/test-2.jpg','Ảnh mộ','Người thử') as id",[mediaId])).rows[0].id;
await db.query("select public.de_xuat_xoa_anh($1,'Người thử')",[replacement]);
await assert.rejects(db.query("select public.thay_anh_mo('G',$1,'mo/G/test-1.jpg','Ảnh mộ','Người thử')",[replacement]));
assert.equal((await db.query('delete from public.member_media where id=$1 returning id',[replacement])).rowCount,0);
await role('admin');
assert.equal((await db.query('delete from public.member_media where id=$1 returning id',[replacement])).rowCount,1);
await db.exec('reset role');
const snapshot = await db.dumpDataDir('gzip');
const restored = new PGlite({loadDataDir:snapshot});
assert.deepEqual((await restored.query('select * from public.members order by id')).rows,
  (await db.query('select * from public.members order by id')).rows);
await restored.close();
await db.close();
console.log('V1.2 migration, baseline, version, RLS, rate limit and fixture restore passed');
