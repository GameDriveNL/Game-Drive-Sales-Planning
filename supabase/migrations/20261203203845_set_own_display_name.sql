-- Lets a signed in, active user set their own display name and nothing else.
-- A function rather than an update policy, so no other profile field opens up.
create or replace function public.set_own_display_name(new_name text) returns void
language plpgsql security definer set search_path = ''
as $$
declare cleaned text := nullif(btrim(left(btrim(coalesce(new_name, '')), 100)), '');
begin
  if cleaned is null then
    raise exception 'A display name is required';
  end if;
  update public.user_profiles set display_name = cleaned, updated_at = now()
  where id = auth.uid() and is_active is true;
  if not found then
    raise exception 'No active profile for this account';
  end if;
end;
$$;
revoke execute on function public.set_own_display_name(text) from public, anon;
grant execute on function public.set_own_display_name(text) to authenticated, service_role;
