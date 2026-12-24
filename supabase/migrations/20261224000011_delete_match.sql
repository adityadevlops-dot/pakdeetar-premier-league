-- Admin: remove a match for good (the "Remove" button in Match history).
-- Deleting the match also deletes its line-up, innings and ball-by-ball rows
-- (all of those foreign keys cascade), so nothing is left behind.
-- Only a signed-in, non-anonymous admin may do this; everyone else gets a
-- clear "Only an admin can remove matches." error.
create or replace function public.delete_match(p_match_id uuid)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if not public.is_super_admin() then
    raise exception 'Only an admin can remove matches.' using errcode = '42501';
  end if;

  delete from public.matches where id = p_match_id;
  if not found then
    raise exception 'Match not found.' using errcode = 'P0001';
  end if;
end $$;

revoke all on function public.delete_match(uuid) from public;
grant execute on function public.delete_match(uuid) to authenticated, service_role;
