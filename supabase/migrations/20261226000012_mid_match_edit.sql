-- Mid-match edits (the "Edit match" button inside live scoring).
--
-- 1. update_match_progress: change the overs or "players per side" limit while
--    a match is being played (or at the innings break). Overs can never go
--    below the balls already bowled; players per side can never go below the
--    players already picked. If the new overs limit is reached by the innings
--    in progress, the match moves to the break (1st innings) or completed
--    (2nd innings) so the scoring screen is never stuck.
-- 2. add_match_player: add one league player or one guest to a team while the
--    match is being played (or at the innings break).
--
-- Both follow the open-scoring rule: any phone with a scoring session that
-- can control this match (see can_control_match) may call them.

create or replace function public.update_match_progress(
  p_match_id uuid,
  p_overs int,
  p_players_per_side int
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_match         public.matches;
  v_max_legal     int;
  v_max_picked    int;
  v_active_legal  int;
  v_status        public.match_status;
  v_overs_note    text;
begin
  if auth.uid() is null or not public.can_control_match(p_match_id) then
    raise exception 'You do not have permission to change this match.' using errcode = '42501';
  end if;

  select * into v_match from public.matches where id = p_match_id for update;
  if not found then
    raise exception 'Match not found.' using errcode = 'P0002';
  end if;

  if v_match.status not in ('innings_1', 'innings_2', 'break') then
    raise exception 'Overs and team size can only be changed while the match is being played.' using errcode = '22023';
  end if;

  if p_overs is null or p_overs < 1 or p_overs > 50 then
    raise exception 'Overs must be between 1 and 50.' using errcode = '22023';
  end if;

  if p_players_per_side is null or p_players_per_side < 2 or p_players_per_side > 11 then
    raise exception 'Players per side must be between 2 and 11.' using errcode = '22023';
  end if;

  -- Overs cannot be fewer than the legal balls already bowled in any innings.
  select coalesce(max(legal), 0) into v_max_legal
  from (
    select count(*) filter (where b.is_legal_ball) as legal
    from public.balls b
    where b.match_id = p_match_id
    group by b.innings
  ) per_innings;

  if p_overs * 6 < v_max_legal then
    v_overs_note := (v_max_legal / 6)::text || '.' || (v_max_legal % 6)::text;
    raise exception 'Overs can''t be less than the overs already bowled (% overs).', v_overs_note
      using errcode = '22023';
  end if;

  -- Players per side cannot be fewer than the players already picked in a team.
  select coalesce(max(cnt), 0) into v_max_picked
  from (
    select count(*) as cnt
    from public.match_players mp
    where mp.match_id = p_match_id
    group by mp.team
  ) per_team;

  if p_players_per_side < v_max_picked then
    raise exception 'Players per side can''t be less than the players already picked (% players).', v_max_picked
      using errcode = '22023';
  end if;

  -- If the innings in progress has already reached the new overs limit, end it.
  v_status := v_match.status;
  if v_status in ('innings_1', 'innings_2') then
    select count(*) filter (where b.is_legal_ball) into v_active_legal
    from public.balls b
    where b.match_id = p_match_id
      and b.innings = case when v_status = 'innings_1' then 1 else 2 end;

    if v_active_legal >= p_overs * 6 then
      v_status := case when v_status = 'innings_1' then 'break' else 'completed' end;
    end if;
  end if;

  update public.matches
  set overs = p_overs,
      players_per_side = p_players_per_side,
      max_overs_per_bowler = case
        when max_overs_per_bowler is null then null
        else least(max_overs_per_bowler, p_overs)
      end,
      status = v_status
  where id = p_match_id
  returning * into v_match;

  return to_jsonb(v_match);
end $$;

revoke all on function public.update_match_progress(uuid, int, int) from public;
grant execute on function public.update_match_progress(uuid, int, int)
  to authenticated, service_role;

create or replace function public.add_match_player(
  p_match_id uuid,
  p_team text,
  p_player_id uuid,
  p_guest_name text
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_match     public.matches;
  v_guest     text;
  v_count     int;
  v_team_name text;
  v_row       public.match_players;
begin
  if auth.uid() is null or not public.can_control_match(p_match_id) then
    raise exception 'You do not have permission to change this match.' using errcode = '42501';
  end if;

  select * into v_match from public.matches where id = p_match_id for update;
  if not found then
    raise exception 'Match not found.' using errcode = 'P0002';
  end if;

  if v_match.status not in ('innings_1', 'innings_2', 'break') then
    raise exception 'Players can only be added while the match is being played.' using errcode = '22023';
  end if;

  if p_team is null or p_team not in ('A', 'B') then
    raise exception 'Invalid team.' using errcode = '22023';
  end if;

  v_guest := nullif(btrim(coalesce(p_guest_name, '')), '');
  if (p_player_id is null) = (v_guest is null) then
    raise exception 'Choose a league player or enter a guest name.' using errcode = '22023';
  end if;

  if v_guest is not null then
    if char_length(v_guest) > 80 then
      raise exception 'Guest names can be up to 80 characters.' using errcode = '22023';
    end if;
    if exists (
      select 1 from public.match_players mp
      where mp.match_id = p_match_id
        and mp.guest_name is not null
        and lower(mp.guest_name) = lower(v_guest)
    ) then
      raise exception 'Guest "%" is already in this match.', v_guest using errcode = '22023';
    end if;
  else
    if not exists (select 1 from public.players p where p.id = p_player_id) then
      raise exception 'That player no longer exists.' using errcode = '22023';
    end if;
    if exists (
      select 1 from public.match_players mp
      where mp.match_id = p_match_id and mp.player_id = p_player_id
    ) then
      raise exception 'That player is already in this match.' using errcode = '22023';
    end if;
  end if;

  select count(*) into v_count
  from public.match_players mp
  where mp.match_id = p_match_id and mp.team = p_team;

  v_team_name := case when p_team = 'A' then v_match.team_a_name else v_match.team_b_name end;
  if v_count >= v_match.players_per_side then
    raise exception '% is full (% players). Raise "Players per side" first.', v_team_name, v_match.players_per_side
      using errcode = '22023';
  end if;

  insert into public.match_players (match_id, player_id, guest_name, team, is_captain)
  values (p_match_id, p_player_id, v_guest, p_team, false)
  returning * into v_row;

  return to_jsonb(v_row);
end $$;

revoke all on function public.add_match_player(uuid, text, uuid, text) from public;
grant execute on function public.add_match_player(uuid, text, uuid, text)
  to authenticated, service_role;
