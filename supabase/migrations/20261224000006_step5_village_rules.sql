-- Pakdeetar Premier League - Step 5: village rules
-- Safe to re-run. Applied after 20261224000005_step4_open_scoring_viewer.sql.
--
-- 1) Default players per side is 4 (village matches), not 11.
-- 2) "Players per side" is only an upper limit. A team may pick fewer players
--    (at least 2) and still toss and start. The all-out / last-man checks use
--    the real number of players picked for the batting team, not the limit.
-- 3) Underarm village cricket: no six. Runs off the bat are 0, 1, 2, 3 or 4.
--    Older saved deliveries with a 6 stay readable (the app allows them when
--    replaying history only); new deliveries above 4 are refused.
-- 4) No role restrictions: any player can bat and any player can bowl.
--    (The database never restricted this; only team membership is checked.)
-- 5) Rules page text updated for underarm / no six / any player can bat or bowl.

-- ── 1. Default team size ────────────────────────────────────────────────────
alter table public.matches alter column players_per_side set default 4;

-- ── 2. Toss: teams need at least 2 and at most the limit ────────────────────
create or replace function public.record_toss(
  p_match_id uuid, p_called_by text, p_call text, p_result text
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_match  public.matches;
  v_winner text;
  v_count_a int;
  v_count_b int;
begin
  if auth.uid() is null or not public.can_control_match(p_match_id) then
    raise exception 'You do not have permission to change this match.' using errcode = '42501';
  end if;

  select * into v_match from public.matches where id = p_match_id for update;
  if not found then
    raise exception 'Match not found.' using errcode = 'P0002';
  end if;

  -- Already tossed: return the saved toss unchanged (idempotent).
  if v_match.toss_winner is not null then
    return to_jsonb(v_match);
  end if;

  if v_match.status <> 'setup' then
    raise exception 'The toss is not available for this match.' using errcode = '22023';
  end if;

  select count(*) into v_count_a from public.match_players where match_id = p_match_id and team = 'A';
  select count(*) into v_count_b from public.match_players where match_id = p_match_id and team = 'B';
  if v_count_a < 2 or v_count_b < 2 then
    raise exception 'Each team needs at least 2 players before the toss.' using errcode = '22023';
  end if;
  if v_count_a > v_match.players_per_side or v_count_b > v_match.players_per_side then
    raise exception 'Each team can have at most % players.', v_match.players_per_side using errcode = '22023';
  end if;
  if not exists (select 1 from public.match_players where match_id = p_match_id and team = 'A' and is_captain)
     or not exists (select 1 from public.match_players where match_id = p_match_id and team = 'B' and is_captain) then
    raise exception 'Both teams need a captain before the toss.' using errcode = '22023';
  end if;

  if p_called_by is null or p_called_by not in ('A','B') then
    raise exception 'Choose which captain calls the toss.' using errcode = '22023';
  end if;
  if p_call is null or p_call not in ('heads','tails') then
    raise exception 'The captain must call Heads or Tails.' using errcode = '22023';
  end if;
  if p_result is null or p_result not in ('heads','tails') then
    raise exception 'Invalid coin result.' using errcode = '22023';
  end if;

  v_winner := case
    when p_call = p_result then p_called_by
    when p_called_by = 'A' then 'B'
    else 'A'
  end;

  update public.matches
     set toss_called_by = p_called_by,
         toss_call = p_call,
         toss_result = p_result,
         toss_winner = v_winner,
         toss_decision = null,
         toss_done = false,
         status = 'toss'
   where id = p_match_id
  returning * into v_match;

  return to_jsonb(v_match);
end $$;
revoke all on function public.record_toss(uuid, text, text, text) from public;
grant execute on function public.record_toss(uuid, text, text, text) to authenticated, service_role;

-- ── 3. Batting check: use the batting team's real squad size ────────────────
create or replace function public.assert_batters_ready(
  p_match_id uuid, p_innings int, p_non_striker_mp uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_match public.matches;
  v_batting text;
  v_team_size int;
  v_dismissed int;
  v_lone boolean;
begin
  select * into v_match from public.matches where id = p_match_id;
  select batting_team into v_batting from public.match_innings
  where match_id = p_match_id and innings = p_innings;
  select count(*) into v_team_size from public.match_players mp
  where mp.match_id = p_match_id and mp.team = v_batting;
  if v_team_size is null or v_team_size = 0 then
    v_team_size := v_match.players_per_side;
  end if;
  select count(*) into v_dismissed from public.balls b
  where b.match_id = p_match_id and b.innings = p_innings and b.is_wicket;
  v_lone := v_match.last_man_bats and v_dismissed = v_team_size - 1;
  if p_non_striker_mp is null and not v_lone then
    raise exception 'Choose the next batter or bowler first.' using errcode = '22023';
  end if;
  if p_non_striker_mp is not null and v_lone then
    raise exception 'The score has changed. Refresh the screen and try again.' using errcode = 'PT409';
  end if;
end $$;
revoke all on function public.assert_batters_ready(uuid, int, uuid) from public;

-- ── 4. Start innings: safety net uses the real squad size ───────────────────
create or replace function public.start_match_innings(
  p_match_id uuid, p_innings int, p_striker_mp uuid, p_non_striker_mp uuid, p_bowler_mp uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_match public.matches;
  v_existing public.match_innings;
  v_first public.match_innings;
  v_row public.match_innings;
  v_batting text;
  v_bowling text;
  v_striker public.match_players;
  v_non_striker public.match_players;
  v_bowler public.match_players;
  v_status public.match_status;
  v_legal_balls int;
  v_wickets int;
  v_team_size int;
  v_all_out int;
begin
  if auth.uid() is null or not public.can_control_match(p_match_id) then
    raise exception 'You do not have permission to change this match.' using errcode = '42501';
  end if;

  select * into v_match from public.matches where id = p_match_id for update;
  if not found then
    raise exception 'Match not found.' using errcode = 'P0001';
  end if;

  if p_innings is null or p_innings not in (1, 2) then
    raise exception 'Invalid innings.' using errcode = '22023';
  end if;

  -- Already started: return the saved row unchanged (idempotent).
  select * into v_existing from public.match_innings
  where match_id = p_match_id and innings = p_innings;
  if found then
    return to_jsonb(v_existing);
  end if;

  if p_innings = 1 then
    if not v_match.toss_done or v_match.toss_winner is null or v_match.toss_decision is null then
      raise exception 'Finish the toss before choosing openers.' using errcode = '22023';
    end if;
    if v_match.status <> 'toss' then
      raise exception 'This match has already moved past the start of the first innings.' using errcode = '22023';
    end if;
    v_batting := case
      when v_match.toss_decision = 'bat' then v_match.toss_winner
      when v_match.toss_winner = 'A' then 'B'
      else 'A'
    end;
    v_bowling := case when v_batting = 'A' then 'B' else 'A' end;
    v_status := 'innings_1';
  else
    select * into v_first from public.match_innings
    where match_id = p_match_id and innings = 1;
    if not found then
      raise exception 'Start the first innings first.' using errcode = '22023';
    end if;

    -- The first innings must be finished. Normally the final delivery sets
    -- the match to "break"; as a safety net we also accept "innings_1" when
    -- the saved balls already show the innings is over (all out or all overs
    -- bowled), so a lost response can never leave the match stuck.
    if v_match.status = 'break' then
      null;
    elsif v_match.status = 'innings_1' then
      select count(*) filter (where b.is_legal_ball), count(*) filter (where b.is_wicket)
        into v_legal_balls, v_wickets
        from public.balls b
       where b.match_id = p_match_id and b.innings = 1;
      select count(*) into v_team_size from public.match_players mp
       where mp.match_id = p_match_id and mp.team = v_first.batting_team;
      if v_team_size is null or v_team_size = 0 then
        v_team_size := v_match.players_per_side;
      end if;
      v_all_out := case when v_match.last_man_bats then v_team_size else v_team_size - 1 end;
      if v_legal_balls < v_match.overs * 6 and v_wickets < v_all_out then
        raise exception 'Finish the first innings before starting the second.' using errcode = '22023';
      end if;
    else
      raise exception 'The second innings cannot be started now.' using errcode = '22023';
    end if;

    v_batting := v_first.bowling_team;
    v_bowling := v_first.batting_team;
    v_status := 'innings_2';
  end if;

  v_striker := public.match_player_row(p_match_id, p_striker_mp);
  v_non_striker := public.match_player_row(p_match_id, p_non_striker_mp);
  v_bowler := public.match_player_row(p_match_id, p_bowler_mp);

  if v_striker.id is null or v_striker.team <> v_batting
     or v_non_striker.id is null or v_non_striker.team <> v_batting then
    raise exception 'Choose both batters from the batting team.' using errcode = '22023';
  end if;
  if p_striker_mp = p_non_striker_mp then
    raise exception 'The two batters must be different players.' using errcode = '22023';
  end if;
  if v_bowler.id is null or v_bowler.team <> v_bowling then
    raise exception 'Choose the bowler from the bowling team.' using errcode = '22023';
  end if;

  insert into public.match_innings (
    match_id, innings, batting_team, bowling_team,
    opener_striker_mp_id, opener_non_striker_mp_id, opening_bowler_mp_id,
    striker_mp_id, non_striker_mp_id, bowler_mp_id
  ) values (
    p_match_id, p_innings, v_batting, v_bowling,
    p_striker_mp, p_non_striker_mp, p_bowler_mp,
    p_striker_mp, p_non_striker_mp, p_bowler_mp
  ) returning * into v_row;

  update public.matches set status = v_status where id = p_match_id;

  return to_jsonb(v_row);
end $$;
revoke all on function public.start_match_innings(uuid, int, uuid, uuid, uuid) from public;
grant execute on function public.start_match_innings(uuid, int, uuid, uuid, uuid)
  to authenticated, service_role;

-- ── 5. Record a ball: runs off the bat are 0 to 4 (no six) ──────────────────
create or replace function public.record_match_ball(
  p_match_id uuid, p_innings int, p_ball jsonb, p_next jsonb, p_next_status text
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_match public.matches;
  v_inn public.match_innings;
  v_ball_id uuid;
  v_seq int;
  v_legal_before int;
  v_over_no int;
  v_ball_in_over int;

  v_batter_mp uuid;
  v_non_striker_mp uuid;
  v_bowler_mp uuid;
  v_runs int;
  v_extra_type public.extra_type;
  v_extra_runs int;
  v_penalty int;
  v_legal boolean;
  v_is_wicket boolean := false;
  v_wicket_type public.wicket_type;
  v_fielder_mp uuid;
  v_out_batter_mp uuid;

  v_batter public.match_players;
  v_non_striker public.match_players;
  v_bowler public.match_players;
  v_fielder public.match_players;
  v_out_batter public.match_players;
  v_fielder_name text;
  v_out_name text;

  v_expected_active public.match_status;
  v_allowed_next text[];
  v_inserted public.balls;
  v_updated public.match_innings;
begin
  if auth.uid() is null or not public.can_control_match(p_match_id) then
    raise exception 'You do not have permission to change this match.' using errcode = '42501';
  end if;

  select * into v_match from public.matches where id = p_match_id for update;
  if not found then
    raise exception 'Match not found.' using errcode = 'P0001';
  end if;

  if p_innings is null or p_innings not in (1, 2) then
    raise exception 'Invalid innings.' using errcode = '22023';
  end if;

  v_expected_active := case when p_innings = 1 then 'innings_1'::public.match_status else 'innings_2'::public.match_status end;
  if v_match.status <> v_expected_active then
    raise exception 'This innings is not in progress.' using errcode = '22023';
  end if;

  v_allowed_next := case when p_innings = 1 then array['innings_1', 'break'] else array['innings_2', 'completed'] end;
  if p_next_status is null or not (p_next_status = any(v_allowed_next)) then
    raise exception 'Invalid next match status.' using errcode = '22023';
  end if;

  select * into v_inn from public.match_innings
  where match_id = p_match_id and innings = p_innings for update;
  if not found then
    raise exception 'Start the innings first.' using errcode = 'P0001';
  end if;

  if p_ball is null or jsonb_typeof(p_ball) <> 'object' then
    raise exception 'Invalid delivery.' using errcode = '22023';
  end if;

  -- A retry of a delivery that was already saved changes nothing.
  v_ball_id := coalesce(nullif(p_ball->>'id', '')::uuid, gen_random_uuid());
  select * into v_inserted from public.balls where id = v_ball_id;
  if found then
    if v_inserted.match_id <> p_match_id or v_inserted.innings <> p_innings then
      raise exception 'Invalid delivery id.' using errcode = '22023';
    end if;
    return jsonb_build_object(
      'ball', to_jsonb(v_inserted),
      'innings', to_jsonb(v_inn),
      'status', v_match.status
    );
  end if;

  v_seq := coalesce((select max(b.ball_seq) from public.balls b
    where b.match_id = p_match_id and b.innings = p_innings), 0) + 1;

  if nullif(p_ball->>'ball_seq', '') is not null and (p_ball->>'ball_seq')::int <> v_seq then
    raise exception 'The score has changed. Refresh the screen and try again.' using errcode = 'PT409';
  end if;

  -- The delivery must be for the players currently at the crease.
  v_batter_mp := nullif(p_ball->>'batter_mp_id', '')::uuid;
  v_non_striker_mp := nullif(p_ball->>'non_striker_mp_id', '')::uuid;
  v_bowler_mp := nullif(p_ball->>'bowler_mp_id', '')::uuid;

  if v_inn.striker_mp_id is null or v_inn.bowler_mp_id is null then
    raise exception 'Choose the next batter or bowler first.' using errcode = '22023';
  end if;

  if v_batter_mp is distinct from v_inn.striker_mp_id
     or v_non_striker_mp is distinct from v_inn.non_striker_mp_id
     or v_bowler_mp is distinct from v_inn.bowler_mp_id then
    raise exception 'The score has changed. Refresh the screen and try again.' using errcode = 'PT409';
  end if;

  v_batter := public.match_player_row(p_match_id, v_batter_mp);
  v_non_striker := public.match_player_row(p_match_id, v_non_striker_mp);
  v_bowler := public.match_player_row(p_match_id, v_bowler_mp);

  if v_batter.id is null or v_batter.team <> v_inn.batting_team
     or v_bowler.id is null or v_bowler.team <> v_inn.bowling_team then
    raise exception 'The players do not belong to the right teams.' using errcode = '22023';
  end if;
  if v_non_striker_mp is not null and (v_non_striker.id is null or v_non_striker.team <> v_inn.batting_team) then
    raise exception 'The players do not belong to the right teams.' using errcode = '22023';
  end if;

  -- A partner must be at the other end unless the last batter is batting alone.
  perform public.assert_batters_ready(p_match_id, p_innings, v_non_striker_mp);

  -- Runs and extras. These checks mirror the scoring engine so a delivery
  -- that could not be replayed is never saved.
  v_runs := coalesce((p_ball->>'runs')::int, 0);
  v_extra_type := coalesce(nullif(p_ball->>'extra_type', ''), 'none')::public.extra_type;
  v_extra_runs := coalesce((p_ball->>'extra_runs')::int, 0);
  if v_runs < 0 or v_extra_runs < 0 then
    raise exception 'Runs cannot be negative.' using errcode = '22023';
  end if;
  if v_runs > 4 then
    raise exception 'Runs off the bat can be at most 4.' using errcode = '22023';
  end if;
  v_penalty := case when v_extra_type in ('wide', 'no_ball') and v_match.wide_runs then 1 else 0 end;
  if v_extra_type = 'none' and v_extra_runs <> 0 then
    raise exception 'A normal ball cannot have extra runs.' using errcode = '22023';
  end if;
  if v_extra_type = 'wide' then
    if v_runs <> 0 then
      raise exception 'A wide cannot have runs off the bat.' using errcode = '22023';
    end if;
    if v_extra_runs < v_penalty then
      raise exception 'A wide must include its one-run penalty.' using errcode = '22023';
    end if;
  end if;
  if v_extra_type = 'no_ball' and v_extra_runs < v_penalty then
    raise exception 'A no-ball must include its one-run penalty.' using errcode = '22023';
  end if;
  if v_extra_type in ('bye', 'leg_bye') then
    if v_runs <> 0 then
      raise exception 'Byes and leg-byes cannot have runs off the bat.' using errcode = '22023';
    end if;
    if v_extra_runs < 1 then
      raise exception 'Choose how many runs were run.' using errcode = '22023';
    end if;
  end if;
  v_legal := v_extra_type not in ('wide', 'no_ball');

  v_is_wicket := coalesce((p_ball->>'is_wicket')::boolean, false);
  if v_is_wicket then
    if v_extra_type <> 'none' or v_runs <> 0 or v_extra_runs <> 0 then
      raise exception 'A wicket ball cannot also have runs or extras.' using errcode = '22023';
    end if;
    v_wicket_type := nullif(p_ball->>'wicket_type', '')::public.wicket_type;
    if v_wicket_type is null then
      raise exception 'Choose how the batter got out.' using errcode = '22023';
    end if;
    if v_wicket_type = 'lbw' and not v_match.lbw_allowed then
      raise exception 'LBW is switched off for this match.' using errcode = '22023';
    end if;
    v_out_batter_mp := nullif(p_ball->>'out_batter_mp_id', '')::uuid;
    if v_out_batter_mp is null
       or (v_out_batter_mp is distinct from v_batter_mp and v_out_batter_mp is distinct from v_non_striker_mp) then
      raise exception 'Choose which batter is out.' using errcode = '22023';
    end if;
    if v_out_batter_mp is distinct from v_batter_mp and v_wicket_type <> 'run_out' then
      raise exception 'Only a run out can dismiss the non-striker.' using errcode = '22023';
    end if;
    v_out_batter := public.match_player_row(p_match_id, v_out_batter_mp);
    v_out_name := public.match_player_display_name(p_match_id, v_out_batter_mp);

    v_fielder_mp := nullif(p_ball->>'fielder_mp_id', '')::uuid;
    if v_fielder_mp is not null then
      v_fielder := public.match_player_row(p_match_id, v_fielder_mp);
      if v_fielder.id is null or v_fielder.team <> v_inn.bowling_team then
        raise exception 'Choose the fielder from the bowling team.' using errcode = '22023';
      end if;
      v_fielder_name := public.match_player_display_name(p_match_id, v_fielder_mp);
    end if;
  else
    v_wicket_type := null;
    v_out_batter_mp := null;
    v_out_name := null;
    v_fielder_mp := null;
    v_fielder_name := null;
  end if;

  select count(*) into v_legal_before from public.balls b
  where b.match_id = p_match_id and b.innings = p_innings and b.is_legal_ball;
  v_over_no := v_legal_before / 6;
  v_ball_in_over := v_legal_before % 6;

  insert into public.balls (
    id, match_id, innings, ball_seq, over_no, ball_in_over,
    batter_id, batter_name, non_striker_id, non_striker_name, bowler_id, bowler_name,
    runs, extra_type, extra_runs, is_legal_ball, is_wicket, wicket_type,
    fielder_id, fielder_name, out_batter_id, out_batter_name,
    batter_mp_id, non_striker_mp_id, bowler_mp_id, fielder_mp_id, out_batter_mp_id
  ) values (
    v_ball_id, p_match_id, p_innings, v_seq, v_over_no, v_ball_in_over,
    v_batter.player_id, public.match_player_display_name(p_match_id, v_batter_mp),
    v_non_striker.player_id,
    case when v_non_striker_mp is null then null else public.match_player_display_name(p_match_id, v_non_striker_mp) end,
    v_bowler.player_id, public.match_player_display_name(p_match_id, v_bowler_mp),
    v_runs, v_extra_type, v_extra_runs, v_legal, v_is_wicket, v_wicket_type,
    v_fielder.player_id, v_fielder_name, v_out_batter.player_id, v_out_name,
    v_batter_mp, v_non_striker_mp, v_bowler_mp, v_fielder_mp, v_out_batter_mp
  ) returning * into v_inserted;

  v_updated := public.apply_next_trio(p_match_id, p_innings, p_next);

  update public.matches set status = p_next_status::public.match_status where id = p_match_id;

  return jsonb_build_object(
    'ball', to_jsonb(v_inserted),
    'innings', to_jsonb(v_updated),
    'status', p_next_status
  );
end $$;
revoke all on function public.record_match_ball(uuid, int, jsonb, jsonb, text) from public;
grant execute on function public.record_match_ball(uuid, int, jsonb, jsonb, text)
  to authenticated, service_role;

-- ── 6. Rules page: underarm, no six, any player can bat or bowl ─────────────
update public.league_rules
   set body = replace(
     body,
     $old$2. Overs
Har team ke liye match se pehle overs tay honge. Har over mein 6 legal balls hoti hain. Saare overs khelne zaroori hain, jab tak team all out na ho jaye ya target poora na ho jaye.$old$,
     $new$2. Overs aur Underarm
Har team ke liye match se pehle overs tay honge. Har over mein 6 legal balls hoti hain. Saare overs khelne zaroori hain, jab tak team all out na ho jaye ya target poora na ho jaye. Bowling underarm hoti hai. Bat se sirf 1, 2, 3 ya 4 runs ban sakte hain (0 dot ball) — six (6) is league mein nahi hota.$new$
   )
 where id = 1;

update public.league_rules
   set body = replace(
     body,
     $old$Odd runs (1, 3, 5) par strike badalta hai. Har over ke baad bhi strike badalta hai.$old$,
     $new$Odd runs (1 ya 3) par strike badalta hai. Har over ke baad bhi strike badalta hai.$new$
   )
 where id = 1;

update public.league_rules
   set body = replace(
     body,
     $old$7. Bowler
Ek bowler lagataar do over nahi daal sakta.$old$,
     $new$7. Bowler
Koi bhi player bat kar sakta hai aur koi bhi player bowl kar sakta hai — role ki koi rok nahi hai. Ek bowler lagataar do over nahi daal sakta.$new$
   )
 where id = 1;
