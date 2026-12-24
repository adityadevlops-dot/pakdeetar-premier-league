-- "Play again": one tap starts a fresh match from a finished (or abandoned)
-- match, copying the teams, players, overs and rules. The new match starts at
-- the toss (status 'setup'), so players can still be changed before the toss.
create or replace function public.restart_match(p_match_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_old    public.matches;
  v_new_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Start a scoring session first and try again.' using errcode = '42501';
  end if;

  select * into v_old from public.matches where id = p_match_id;
  if not found then
    raise exception 'Match not found.' using errcode = 'P0001';
  end if;

  if v_old.status not in ('completed', 'abandoned') then
    raise exception 'Play again is available once the match is finished.' using errcode = '22023';
  end if;

  insert into public.matches (
    team_a_name, team_b_name, overs, players_per_side,
    status, scorer_id,
    last_man_bats, lbw_allowed, wide_runs, free_hit, same_bowler_consecutive,
    max_overs_per_bowler
  ) values (
    v_old.team_a_name, v_old.team_b_name, v_old.overs, v_old.players_per_side,
    'setup', auth.uid(),
    v_old.last_man_bats, v_old.lbw_allowed, v_old.wide_runs, v_old.free_hit,
    v_old.same_bowler_consecutive, v_old.max_overs_per_bowler
  )
  returning id into v_new_id;

  insert into public.match_players (match_id, player_id, guest_name, team, is_captain)
  select v_new_id, player_id, guest_name, team, is_captain
  from public.match_players
  where match_id = p_match_id
  order by created_at;

  return v_new_id;
end $$;

revoke all on function public.restart_match(uuid) from public;
grant execute on function public.restart_match(uuid) to authenticated, service_role;
