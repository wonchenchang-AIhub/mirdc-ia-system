import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
const owner='10000000-0000-4000-8000-000000000001'
const outsider='10000000-0000-4000-8000-000000000002'
const manager='10000000-0000-4000-8000-000000000003'
test('transactional assessment migration against PostgreSQL with RLS', async t => {
  const db=new PGlite()
  await db.exec(`
    create role authenticated;
    create role anon;
    alter default privileges in schema public grant execute on functions to anon;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated;
    create table profiles(id uuid primary key,role text);
    create table submissions(id uuid primary key default gen_random_uuid(),user_id uuid not null,status text not null default 'draft' check(status in ('draft','ai_reviewing','pending_revision','pending_manager','manager_reviewing','approved','returned','archived')),period_start date,period_end date,table2_scope text check(table2_scope in ('top_third','all')),submitted_at timestamptz,manager_reviewed_at timestamptz);
    create table table1_risk_assessment(id uuid primary key default gen_random_uuid(),submission_id uuid references submissions(id),sort_order integer,control_point text,is_compliance_review boolean,score_a_external integer,score_a_internal integer,score_b integer,score_c integer,score_d integer,score_e integer,score_f integer,notes text,included_in_table2 boolean,
      comprehensive_score integer generated always as (greatest(coalesce(score_a_external,0),coalesce(score_a_internal,0))+coalesce(score_b,0)+coalesce(score_c,0)+coalesce(score_d,0)+coalesce(score_e,0)+coalesce(score_f,0)) stored);
    create table table2_self_assessment(id uuid primary key default gen_random_uuid(),submission_id uuid references submissions(id) on delete cascade,table1_id uuid references table1_risk_assessment(id) on delete set null,sort_order integer,control_point text,risk_score integer,result text check(result in ('pending','fulfilled','partial','not_fulfilled','not_applicable','other')),improvement_measures text,population_count integer);
    create table table3_deficiency(id uuid primary key default gen_random_uuid(),submission_id uuid references submissions(id) on delete cascade,table2_id uuid references table2_self_assessment(id) on delete cascade,category text check(category in ('deficiency','suggestion')),description_a text,cause_b text,improvement_c text,target_date_c date,suggestion_d text,target_date_d date);
    create table attachments(id uuid primary key default gen_random_uuid(),submission_id uuid references submissions(id) on delete cascade,table2_id uuid references table2_self_assessment(id) on delete cascade,file_name text);
    create table manager_review_records(id uuid primary key default gen_random_uuid(),submission_id uuid not null references submissions(id) on delete cascade,reviewer_id uuid not null references profiles(id),table1_comments text,table2_comments text,table3_comments text,decision text not null check(decision in ('approved','returned')),return_reason text,notified_at timestamptz,reviewed_at timestamptz not null default now());
    alter table manager_review_records enable row level security;
    alter table submissions enable row level security;
    create policy own_submission on submissions to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
    ${['table1_risk_assessment','table2_self_assessment','table3_deficiency','attachments'].map(name=>`alter table ${name} enable row level security; create policy own_rows on ${name} to authenticated using(exists(select 1 from submissions s where s.id=submission_id and s.user_id=auth.uid())) with check(exists(select 1 from submissions s where s.id=submission_id and s.user_id=auth.uid()));`).join('\n')}
    grant select,insert,update,delete on all tables in schema public to authenticated;
  `)
  await db.exec(await readFile(new URL('../supabase/migrations/202612040001_stable_assessment_saves.sql',import.meta.url),'utf8'))
  await db.exec(await readFile(new URL('../supabase/migrations/202612040002_atomic_manager_review.sql',import.meta.url),'utf8'))
  await db.query(`insert into profiles(id,role) values($1,'user'),($2,'user'),($3,'manager')`,[owner,outsider,manager])
  await db.exec(await readFile(new URL('../supabase/migrations/202612040003_protect_profile_roles.sql',import.meta.url),'utf8'))
  await db.exec(await readFile(new URL('../supabase/migrations/202612040004_revoke_anonymous_rpc.sql',import.meta.url),'utf8'))
  await t.test('anonymous default grants are removed from all new functions',async()=>{
    const privileges=await db.query("select has_function_privilege('anon',p.oid,'EXECUTE') as allowed from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and proname in ('save_assessment_section','submit_assessment','review_assessment','protect_profile_role')")
    assert.equal(privileges.rows.length,4)
    assert.ok(privileges.rows.every(row=>!row.allowed))
  })
  await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[owner])
  const sub=randomUUID(),foreign=randomUUID()
  await db.query(`insert into submissions(id,user_id,period_start,period_end) values($1,$2,'2026-01-01','2026-11-30'),($3,$4,'2026-01-01','2026-11-30')`,[sub,owner,foreign,outsider])
  await db.exec('set role authenticated')
  await t.test('profile role cannot be promoted by application clients',async()=>{
    await assert.rejects(db.query("update profiles set role='admin' where id=$1",[owner]),/PROFILE_ROLE_CHANGE_FORBIDDEN/)
    await assert.rejects(db.query("insert into profiles(id,role) values($1,'manager')",[randomUUID()]),/PROFILE_ROLE_CHANGE_FORBIDDEN/)
    await db.query("update profiles set role='user' where id=$1",[owner])
    assert.equal((await db.query('select role from profiles where id=$1',[owner])).rows[0].role,'user')
  })
  const risk=id=>({id,sort_order:0,control_point:'規章適法性之檢視',score_a_external:1,score_a_internal:1,score_b:1,score_c:1,score_d:1,score_e:1,score_f:1})
  const r1=risk(randomUUID()),a1={id:randomUUID(),table1_id:r1.id,control_point:r1.control_point,risk_score:6,result:'partial',population_count:51,sample_count:5,improvement_measures:'改善措施',evidence_list:'原始清單'}
  const plan={id:randomUUID(),table2_id:a1.id,category:'deficiency',description_a:'說明',cause_b:'原因',improvement_c:'措施',target_date_c:'2026-12-31'}
  let revision=0
  const save=async(section,rows,rev=revision,scope=null,target=sub)=>{
    const result=await db.query('select save_assessment_section($1,$2,$3::jsonb,$4,$5) as saved',[target,section,JSON.stringify(rows),rev,scope])
    return result.rows[0].saved
  }
  const remember=async(section,rows,scope=null)=>{const result=await save(section,rows,revision,scope);revision=result.edit_revision;return result}
  await t.test('saves, repeated saves retain stable IDs, attachments and plans',async()=>{
    await remember('table1',[r1],'all')
    await remember('table2',[a1])
    await remember('table3',[plan])
    await db.query('insert into attachments(submission_id,table2_id,file_name) values($1,$2,$3)',[sub,a1.id,'proof.pdf'])
    await remember('table2',[{...a1,improvement_measures:'更新措施'}])
    assert.equal((await db.query('select count(*) as n from attachments where table2_id=$1',[a1.id])).rows[0].n,1)
    assert.equal((await db.query('select id from table3_deficiency where table2_id=$1',[a1.id])).rows[0].id,plan.id)
  })
  await t.test('rejects stale versions without overwriting the newer data',async()=>{
    await assert.rejects(save('table1',[{...r1,notes:'stale'}],0),/STALE_REVISION/)
    assert.equal((await db.query('select notes from table1_risk_assessment where id=$1',[r1.id])).rows[0].notes,null)
  })
  await t.test('rolls back earlier row writes if a later row fails',async()=>{
    await assert.rejects(save('table1',[{...r1,notes:'must rollback'},{...risk(randomUUID()),score_b:'invalid'}]),/integer/)
    assert.equal((await db.query('select notes from table1_risk_assessment where id=$1',[r1.id])).rows[0].notes,null)
    assert.equal(Number((await db.query('select edit_revision from submissions where id=$1',[sub])).rows[0].edit_revision),revision)
  })
  await t.test('protects rows referenced by downstream assessments',async()=>{
    await assert.rejects(save('table1',[]),/LINKED_ROWS/)
    assert.equal((await db.query('select count(*) as n from table1_risk_assessment where id=$1',[r1.id])).rows[0].n,1)
  })
  await t.test('recomputes ties on the server instead of trusting client selected flags',async()=>{
    const r2={...risk(randomUUID()),sort_order:1,score_a_external:3}
    const r3={...risk(randomUUID()),sort_order:2,score_b:3}
    const low={...r1,score_c:3,included_in_table2:true}
    const result=await remember('table1',[low,{...r2,included_in_table2:false},r3],'all')
    assert.deepEqual(result.rows.filter(row=>row.included_in_table2).map(row=>row.id),[r2.id])
    await remember('table1',[r1],'all')
  })
  await t.test('rejects unauthorized and anonymous submissions, including foreign parents',async()=>{
    await assert.rejects(save('table1',[],0,null,foreign),/NOT_AUTHORIZED/)
    await assert.rejects(save('table2',[{...a1,table1_id:randomUUID()}]),/INVALID_PARENT/)
    await db.query(`select set_config('request.jwt.claim.sub','',false)`)
    await assert.rejects(save('table1',[r1]),/NOT_AUTHORIZED/)
    await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[owner])
  })
  await t.test('checks sample sufficiency on the server and submits without an AI result',async()=>{
    await remember('table2',[{...a1,sample_count:4}])
    await assert.rejects(db.query('select submit_assessment($1,$2)',[sub,revision]),/CHECK_SAMPLES/)
    assert.equal((await db.query('select status from submissions where id=$1',[sub])).rows[0].status,'draft')
    await remember('table2',[a1])
    const result=await db.query('select submit_assessment($1,$2) as submitted',[sub,revision])
    assert.equal(result.rows[0].submitted.status,'pending_manager')
    assert.ok((await db.query('select submitted_at from submissions where id=$1',[sub])).rows[0].submitted_at)
    await assert.rejects(save('table1',[r1],revision+1),/NOT_EDITABLE/)
  })
  const review=(decision='returned',expected=revision+1,reason='請補正',comments={})=>db.query('select review_assessment($1,$2,$3,$4::jsonb,$5) as reviewed',[sub,expected,decision,JSON.stringify(comments),reason])
  await t.test('manager review rejects regular users, anonymous requests and invalid decisions',async()=>{
    await assert.rejects(review(),/NOT_AUTHORIZED/)
    await db.query(`select set_config('request.jwt.claim.sub','',false)`)
    await assert.rejects(review(),/NOT_AUTHORIZED/)
    await db.query(`select set_config('request.jwt.claim.sub',$1,false)`,[manager])
    await assert.rejects(review('archived'),/INVALID_DECISION/)
    await assert.rejects(review('returned',revision+1,'   '),/RETURN_REASON_REQUIRED/)
    await assert.rejects(review('returned',revision),/STALE_REVISION/)
  })
  await t.test('manager decision and record are atomic, attributed to the actor, without fake notification',async()=>{
    await db.exec(`reset role; create function reject_review_test() returns trigger language plpgsql as $$begin if new.table1_comments='reject' then raise exception 'TEST_RECORD_FAILURE'; end if; return new; end$$; create trigger reject_review_test before insert on manager_review_records for each row execute function reject_review_test(); set role authenticated;`)
    await assert.rejects(review('returned',revision+1,'請補正',{table1:'reject'}),/TEST_RECORD_FAILURE/)
    await db.exec('reset role')
    assert.equal((await db.query('select status from submissions where id=$1',[sub])).rows[0].status,'pending_manager')
    assert.equal((await db.query('select count(*) as n from manager_review_records')).rows[0].n,0)
    await db.exec('set role authenticated')
    const result=await review()
    assert.equal(result.rows[0].reviewed.status,'returned')
    await assert.rejects(review(),/NOT_REVIEWABLE/)
    await db.exec('reset role')
    const records=(await db.query('select * from manager_review_records')).rows
    assert.equal(records.length,1)
    assert.equal(records[0].reviewer_id,manager)
    assert.equal(records[0].notified_at,null)
    assert.equal((await db.query('select status from submissions where id=$1',[foreign])).rows[0].status,'draft')
  })
  await db.close()
})
