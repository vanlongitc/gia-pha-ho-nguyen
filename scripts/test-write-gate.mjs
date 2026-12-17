import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import { memberFixture, extended } from './test-schema-parts.mjs';
const db=new PGlite();
await db.exec(`create role anon; create role authenticated; create schema auth;
create function auth.jwt() returns jsonb language sql stable as $$ select current_setting('request.jwt.claims',true)::jsonb $$;
grant usage on schema auth to authenticated;create publication supabase_realtime;`);
await db.exec(memberFixture);
await db.exec(extended);
const gate=readFileSync(new URL('../supabase/v1.1-write-gate.sql',import.meta.url),'utf8');
await db.exec(gate);
await db.exec(gate);
const login=async role=>{
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({app_metadata:{role},user_metadata:{role:'admin'}})]);
  await db.exec(role==='anon'?'set role anon':'set role authenticated');
};
const commit=(changes,remove=[])=>db.query("select public.commit_family_v11($1::jsonb,$2::jsonb,'{}')",[JSON.stringify(changes),JSON.stringify(remove)]);
const root={id:'A',ho_ten:'A',doi:1,vai_tro:'xuat_dinh'};
const daughter={...root,id:'B',doi:2,id_bo:'A',vai_tro:'con_gai',gioi_tinh:'Nu'};
const husband={...root,id:'C',doi:2,id_chong:'B',vai_tro:'con_re'};
for (const role of ['anon','member','admin']) {
  await login(role);
  if(role==='anon') await assert.rejects(db.query('select * from members'),{code:'42501'});
  if(role!=='admin') await assert.rejects(commit([root]),{code:'42501'});
  await assert.rejects(db.query("select public.save_members('[]')"),{code:'42501'});
  for (const q of ["insert into members(id) values('X')","update members set vai_tro='xuat_dinh'","delete from members"])
    await assert.rejects(db.query(q),{code:'42501'});
}
await commit([root,daughter,husband]);
const snapshot=async()=> (await db.query('select * from members order by id')).rows;
const before=await snapshot();
assert.equal(before.length,3);
const updated={...root,ho_ten:'Changed',expected_version:1};
for(const [writes,deletes] of [
  [[updated,{...daughter,expected_version:99}],[]],
  [[updated,{...daughter,id:'Z',id_bo:'missing'}],[]],
  [[updated],[{id:'B',expected_version:1}]],
  [[updated],[{id:'C',expected_version:99}]],
  [[updated,updated],[]],
]) {
  await assert.rejects(commit(writes,deletes));
  assert.deepEqual(await snapshot(),before);
}
await commit([updated],[{id:'C',expected_version:1}]);
assert.equal((await snapshot()).length,2);
await login('member');
assert.equal((await snapshot())[0].ho_ten,'Changed');
await db.close();
console.log('Gate, roles, stale clients and atomic batches passed');
