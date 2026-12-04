-- Keep application clients from assigning or changing their own privilege role.
begin;
create or replace function public.protect_profile_role()
returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  if current_user not in ('postgres','supabase_admin','service_role') then
    if (TG_OP='INSERT' and NEW.role is distinct from 'user')
      or (TG_OP='UPDATE' and NEW.role is distinct from OLD.role) then
      raise exception 'PROFILE_ROLE_CHANGE_FORBIDDEN' using errcode='42501';
    end if;
  end if;
  return NEW;
end;
$$;
revoke all on function public.protect_profile_role() from public;
create trigger protect_profile_role before insert or update on public.profiles
for each row execute function public.protect_profile_role();
commit;
