-- Additive migration. Apply only after schema/RLS review and a verified backup.
begin;
alter table public.submissions add column if not exists edit_revision bigint not null default 0;
alter table public.table2_self_assessment add column if not exists sample_count integer;
alter table public.table2_self_assessment add column if not exists evidence_list text;

create or replace function public.save_assessment_section(
  p_submission_id uuid, p_section text, p_rows jsonb, p_expected_revision bigint, p_scope text default null
) returns jsonb language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  s public.submissions%rowtype;
  item jsonb;
  row_id uuid;
  affected integer;
  saved_ids uuid[] := '{}';
  result_rows jsonb;
begin
  select * into s from public.submissions where id = p_submission_id for update;
  if not found or auth.uid() is null or s.user_id is distinct from auth.uid() then
    raise exception 'NOT_AUTHORIZED';
  end if;
  if s.status is null or s.status not in ('draft','pending_revision','returned') then raise exception 'NOT_EDITABLE'; end if;
  if p_expected_revision is distinct from s.edit_revision then raise exception 'STALE_REVISION'; end if;
  if p_scope is not null and (p_section <> 'table1' or p_scope not in ('top_third','all')) then raise exception 'INVALID_SCOPE'; end if;
  if p_section is null or p_section not in ('table1','table2','table3') or jsonb_typeof(p_rows) is distinct from 'array'
    or jsonb_array_length(p_rows) > 500 then raise exception 'INVALID_INPUT'; end if;

  for item in select value from jsonb_array_elements(p_rows) loop
    row_id := coalesce(nullif(item->>'id','')::uuid, gen_random_uuid());
    if row_id = any(saved_ids) then raise exception 'DUPLICATE_ROW'; end if;
    saved_ids := array_append(saved_ids, row_id);
    if p_section = 'table1' then
      insert into public.table1_risk_assessment as t
        (id,submission_id,sort_order,control_point,is_compliance_review,score_a_external,score_a_internal,score_b,score_c,score_d,score_e,score_f,notes,included_in_table2)
      values (row_id,p_submission_id,coalesce((item->>'sort_order')::integer,0),coalesce(item->>'control_point',''),
        coalesce((item->>'is_compliance_review')::boolean,false),nullif(item->>'score_a_external','')::integer,
        nullif(item->>'score_a_internal','')::integer,nullif(item->>'score_b','')::integer,
        nullif(item->>'score_c','')::integer,nullif(item->>'score_d','')::integer,
        nullif(item->>'score_e','')::integer,nullif(item->>'score_f','')::integer,
        item->>'notes',coalesce((item->>'included_in_table2')::boolean,false))
      on conflict(id) do update set sort_order=excluded.sort_order,control_point=excluded.control_point,
        is_compliance_review=excluded.is_compliance_review,score_a_external=excluded.score_a_external,
        score_a_internal=excluded.score_a_internal,score_b=excluded.score_b,score_c=excluded.score_c,
        score_d=excluded.score_d,score_e=excluded.score_e,score_f=excluded.score_f,notes=excluded.notes,
        included_in_table2=excluded.included_in_table2 where t.submission_id=p_submission_id;
    elsif p_section = 'table2' then
      if not exists(select 1 from public.table1_risk_assessment where id=(item->>'table1_id')::uuid and submission_id=p_submission_id) then
        raise exception 'INVALID_PARENT';
      end if;
      if exists(select 1 from public.table2_self_assessment where submission_id=p_submission_id and table1_id=(item->>'table1_id')::uuid and id<>row_id) then raise exception 'DUPLICATE_CONTROL'; end if;
      insert into public.table2_self_assessment as t
        (id,submission_id,table1_id,sort_order,control_point,risk_score,result,improvement_measures,population_count,sample_count,evidence_list)
      values (row_id,p_submission_id,(item->>'table1_id')::uuid,coalesce((item->>'sort_order')::integer,0),
        coalesce(item->>'control_point',''),nullif(item->>'risk_score','')::integer,coalesce(item->>'result','pending'),
        item->>'improvement_measures',nullif(item->>'population_count','')::integer,
        nullif(item->>'sample_count','')::integer,item->>'evidence_list')
      on conflict(id) do update set table1_id=excluded.table1_id,sort_order=excluded.sort_order,
        control_point=excluded.control_point,risk_score=excluded.risk_score,result=excluded.result,
        improvement_measures=excluded.improvement_measures,population_count=excluded.population_count,
        sample_count=excluded.sample_count,evidence_list=excluded.evidence_list
      where t.submission_id=p_submission_id and t.table1_id=excluded.table1_id;
    else
      if not exists(select 1 from public.table2_self_assessment where id=(item->>'table2_id')::uuid and submission_id=p_submission_id) then
        raise exception 'INVALID_PARENT';
      end if;
      if exists(select 1 from public.table3_deficiency where submission_id=p_submission_id and table2_id=(item->>'table2_id')::uuid and id<>row_id) then raise exception 'DUPLICATE_CONTROL'; end if;
      insert into public.table3_deficiency as t
        (id,submission_id,table2_id,category,description_a,cause_b,improvement_c,target_date_c,suggestion_d,target_date_d)
      values (row_id,p_submission_id,(item->>'table2_id')::uuid,coalesce(item->>'category','deficiency'),
        item->>'description_a',item->>'cause_b',item->>'improvement_c',nullif(item->>'target_date_c','')::date,
        item->>'suggestion_d',nullif(item->>'target_date_d','')::date)
      on conflict(id) do update set category=excluded.category,description_a=excluded.description_a,
        cause_b=excluded.cause_b,improvement_c=excluded.improvement_c,target_date_c=excluded.target_date_c,
        suggestion_d=excluded.suggestion_d,target_date_d=excluded.target_date_d
      where t.submission_id=p_submission_id and t.table2_id=excluded.table2_id;
    end if;
    get diagnostics affected = row_count;
    if affected <> 1 then raise exception 'NOT_AUTHORIZED'; end if;
  end loop;

  if p_section = 'table1' then
    if exists(select 1 from public.table1_risk_assessment t join public.table2_self_assessment a on a.table1_id=t.id
      where t.submission_id=p_submission_id and not(t.id=any(saved_ids))) then raise exception 'LINKED_ROWS'; end if;
    delete from public.table1_risk_assessment where submission_id=p_submission_id and not(id=any(saved_ids));
    with ranked as (
      select id, row_number() over(order by comprehensive_score desc nulls last,
        greatest(coalesce(score_a_external,0),coalesce(score_a_internal,0)) desc,
        score_b desc nulls last,score_e desc nulls last,sort_order,id) as position,
        count(*) over() as total from public.table1_risk_assessment where submission_id=p_submission_id
    ) update public.table1_risk_assessment t set included_in_table2=(ranked.position<=ceil(ranked.total/3.0))
      from ranked where t.id=ranked.id;
    update public.table2_self_assessment a set control_point=t.control_point,risk_score=t.comprehensive_score
      from public.table1_risk_assessment t where a.table1_id=t.id and a.submission_id=p_submission_id;
    select coalesce(jsonb_agg(to_jsonb(t) order by sort_order),'[]') into result_rows from public.table1_risk_assessment t where submission_id=p_submission_id;
  elsif p_section = 'table2' then
    -- Out-of-scope controls are retained with their original IDs and evidence.
    select coalesce(jsonb_agg(to_jsonb(t) order by sort_order),'[]') into result_rows from public.table2_self_assessment t where submission_id=p_submission_id and id=any(saved_ids);
  else
    select coalesce(jsonb_agg(to_jsonb(t)),'[]') into result_rows from public.table3_deficiency t where submission_id=p_submission_id and id=any(saved_ids);
  end if;
  update public.submissions set edit_revision=edit_revision+1, table2_scope=coalesce(p_scope,table2_scope) where id=p_submission_id returning edit_revision into s.edit_revision;
  return jsonb_build_object('rows',result_rows,'edit_revision',s.edit_revision);
end;
$$;
revoke all on function public.save_assessment_section(uuid,text,jsonb,bigint,text) from public;
grant execute on function public.save_assessment_section(uuid,text,jsonb,bigint,text) to authenticated;
create or replace function public.submit_assessment(p_submission_id uuid, p_expected_revision bigint)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare
  s public.submissions%rowtype;
  t record;
  a public.table2_self_assessment%rowtype;
  plan public.table3_deficiency%rowtype;
  minimum integer;
begin
  select * into s from public.submissions where id=p_submission_id for update;
  if not found or auth.uid() is null or s.user_id is distinct from auth.uid() then raise exception 'NOT_AUTHORIZED'; end if;
  if s.status is null or s.status not in ('draft','pending_revision','returned') then raise exception 'NOT_EDITABLE'; end if;
  if p_expected_revision is distinct from s.edit_revision then raise exception 'STALE_REVISION'; end if;
  if s.period_start is null or s.period_end is null or s.period_start>s.period_end then raise exception 'CHECK_PERIOD'; end if;
  if not exists(select 1 from public.table1_risk_assessment where submission_id=p_submission_id) then raise exception 'CHECK_TABLE1'; end if;
  if (select btrim(control_point) from public.table1_risk_assessment where submission_id=p_submission_id order by sort_order,id limit 1) is distinct from '規章適法性之檢視' then raise exception 'CHECK_COMPLIANCE'; end if;
  for t in select * from public.table1_risk_assessment where submission_id=p_submission_id loop
    if btrim(coalesce(t.control_point,''))='' or t.score_a_external is null or t.score_a_internal is null
      or t.score_b is null or t.score_c is null or t.score_d is null or t.score_e is null or t.score_f is null
      or least(t.score_a_external,t.score_a_internal,t.score_b,t.score_c,t.score_d,t.score_e)<1
      or greatest(t.score_a_external,t.score_a_internal,t.score_b,t.score_c,t.score_d,t.score_e)>9
      or t.score_f not in (1,5,9) then raise exception 'CHECK_SCORES'; end if;
    if coalesce(s.table2_scope,'top_third')='top_third' and not coalesce(t.included_in_table2,false) then continue; end if;
    select * into a from public.table2_self_assessment where submission_id=p_submission_id and table1_id=t.id;
    if not found or a.result is null or a.result not in ('fulfilled','partial','not_fulfilled','not_applicable','other') then raise exception 'CHECK_RESULTS'; end if;
    if a.control_point is distinct from t.control_point or a.risk_score is distinct from t.comprehensive_score then raise exception 'CHECK_LINKS'; end if;
    if a.result <> 'not_applicable' then
      if a.population_count is null or a.population_count<=0 then raise exception 'CHECK_POPULATION'; end if;
      minimum:=case when a.population_count<=50 then 1 when a.population_count<=100 then 5 when a.population_count<=200 then 10 else 15 end;
      if a.sample_count is null or a.sample_count<minimum or a.sample_count>a.population_count then raise exception 'CHECK_SAMPLES'; end if;
      if a.result='fulfilled' and btrim(coalesce(a.evidence_list,''))='' then raise exception 'CHECK_EVIDENCE'; end if;
    end if;
    if a.result in ('partial','not_fulfilled','other') then
      if btrim(coalesce(a.improvement_measures,''))='' then raise exception 'CHECK_IMPROVEMENT'; end if;
      select * into plan from public.table3_deficiency where submission_id=p_submission_id and table2_id=a.id;
      if not found then raise exception 'CHECK_TABLE3'; end if;
      if plan.category='deficiency' then
        if btrim(coalesce(plan.description_a,''))='' or btrim(coalesce(plan.cause_b,''))=''
          or btrim(coalesce(plan.improvement_c,''))='' or plan.target_date_c is null then raise exception 'CHECK_TABLE3'; end if;
      elsif plan.category='suggestion' then
        if btrim(coalesce(plan.suggestion_d,''))='' or plan.target_date_d is null then raise exception 'CHECK_TABLE3'; end if;
      else raise exception 'CHECK_TABLE3'; end if;
    end if;
  end loop;
  update public.submissions set status='pending_manager',submitted_at=now(),edit_revision=edit_revision+1
    where id=p_submission_id returning * into s;
  return jsonb_build_object('status',s.status,'edit_revision',s.edit_revision);
end;
$$;
revoke all on function public.submit_assessment(uuid,bigint) from public;
grant execute on function public.submit_assessment(uuid,bigint) to authenticated;
commit;
