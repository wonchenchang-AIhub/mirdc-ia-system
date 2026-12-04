-- Supabase default privileges may grant anon directly in addition to PUBLIC.
begin;
revoke all on function public.save_assessment_section(uuid,text,jsonb,bigint,text) from anon;
revoke all on function public.submit_assessment(uuid,bigint) from anon;
revoke all on function public.review_assessment(uuid,bigint,text,jsonb,text) from anon;
revoke all on function public.protect_profile_role() from anon;
commit;
