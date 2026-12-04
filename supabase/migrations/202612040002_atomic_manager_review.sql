-- Scope: existing manager/admin roles can decide pending cases through one audited transaction.
begin;
create or replace function public.review_assessment(
  p_submission_id uuid, p_expected_revision bigint, p_decision text,
  p_comments jsonb default '{}'::jsonb, p_return_reason text default null
) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  s public.submissions%rowtype;
  actor uuid := auth.uid();
begin
  if actor is null or not exists(select 1 from public.profiles where id=actor and role in ('manager','admin')) then raise exception 'NOT_AUTHORIZED'; end if;
  if p_decision is null or p_decision not in ('approved','returned') then raise exception 'INVALID_DECISION'; end if;
  if jsonb_typeof(p_comments) is distinct from 'object' then raise exception 'INVALID_INPUT'; end if;
  if p_decision='returned' and btrim(coalesce(p_return_reason,''))='' then raise exception 'RETURN_REASON_REQUIRED'; end if;
  select * into s from public.submissions where id=p_submission_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if s.status is null or s.status not in ('pending_manager','manager_reviewing') then raise exception 'NOT_REVIEWABLE'; end if;
  if p_expected_revision is distinct from s.edit_revision then raise exception 'STALE_REVISION'; end if;
  insert into public.manager_review_records
    (submission_id,reviewer_id,table1_comments,table2_comments,table3_comments,decision,return_reason)
    values(p_submission_id,actor,p_comments->>'table1',p_comments->>'table2',p_comments->>'table3',p_decision,
      case when p_decision='returned' then btrim(p_return_reason) else null end);
  update public.submissions set status=p_decision,manager_reviewed_at=now(),edit_revision=edit_revision+1
    where id=p_submission_id returning * into s;
  return jsonb_build_object('status',s.status,'edit_revision',s.edit_revision);
end;
$$;
revoke all on function public.review_assessment(uuid,bigint,text,jsonb,text) from public;
grant execute on function public.review_assessment(uuid,bigint,text,jsonb,text) to authenticated;
commit;
