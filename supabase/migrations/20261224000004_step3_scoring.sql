-- Pakdeetar Premier League - Step 3: Scoring (innings state + safe scoring actions)
-- Safe to re-run. Applied after 20261224000003_rules_page.sql.
--
-- The pure scoring rules live in src/lib/scoring/engine.ts. This migration
-- only stores what the engine needs between deliveries:
--   * match_innings: openers for each innings + the players at the crease for
--     the NEXT ball (null in a slot = the scorer must choose a new batter or
--     bowler first).
--   * balls: every delivery (already exists), with the striker, non-striker
--     and bowler snapshot taken from match_innings. Five extra columns keep
--     the line-up row (match_players.id) of everyone involved, so the app can
--     rebuild the exact scoring state from the saved deliveries.
-- Every scoring action is one database function, so a ball and the state
-- after it can never get out of step if the phone loses signal mid-save.

-- Line-up row ids on each delivery (league player or guest alike).
alter table public.balls
  add column if not exists batter_mp_id uuid references public.match_players (id) on delete set null,
  add column if not exists non_striker_mp_id uuid references public.match_players (id) on delete set null,
  add column if not exists bowler_mp_id uuid references public.match_players (id) on delete set null,
  add column if not exists fielder_mp_id uuid references public.match_players (id) on delete set null,
  add column if not exists out_batter_mp_id uuid references public.match_players (id) on delete set null;

create table if not exists public.match_innings (
  match_id                  uuid not null references public.matches (id) on delete cascade,
  innings                   int  not null check (innings in (1, 2)),
  batting_team              text not null check (batting_team in ('A', 'B')),
  bowling_team              text not null check (bowling_team in ('A', 'B')),
  opener_striker_mp_id      uuid not null references public.match_players (id) on delete cascade,
  opener_non_striker_mp_id  uuid not null references public.match_players (id) on delete cascade,
  opening_bowler_mp_id      uuid not null references public.match_players (id) on delete cascade,
  striker_mp_id             uuid references public.match_players (id) on delete cascade,
  non_striker_mp_id         uuid references public.match_players (id) on delete cascade,
  bowler_mp_id              uuid references public.match_players (id) on delete cascade,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  primary key (match_id, innings),
  constraint match_innings_different_teams check (batting_team <> bowling_team)
);

drop trigger if exists trg_match_innings_touch on public.match_innings;
create trigger trg_match_innings_touch before update on public.match_innings
  for each row execute function public.touch_updated_at();

-- Anyone may read (live viewers). Nobody writes the table directly through
-- the API: every change goes through the scoring functions below, which check
-- the scorer's permission and keep the innings state consistent.
grant select on public.match_innings to anon, authenticated;
grant all on public.match_innings to service_role;

alter table public.match_innings enable row level security;

drop policy if exists match_innings_read on public.match_innings;
create policy match_innings_read on public.match_innings for select using (true);
drop policy if exists match_innings_write on public.match_innings;

-- Realtime (used by the live viewer page in the next step).
do $$ begin
  alter publication supabase_realtime add table public.match_innings;
exception when duplicate_object then null; end $$;

-- Internal helper: one line-up row of a match, or an all-null row if missing.
-- Not callable through the API; only used inside the functions below.
create or replace function public.match_player_row(p_match_id uuid, p_mp_id uuid)
returns public.match_players
language sql stable security definer set search_path = public
as $$
  select mp from public.match_players mp
  where mp.match_id = p_match_id and mp.id = p_mp_id;
$$;
revoke all on function public.match_player_row(uuid, uuid) from public;

-- Human name for a line-up row (league player's current name, or guest name).
create or replace function public.match_player_display_name(p_match_id uuid, p_mp_id uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select coalesce(p.name, mp.guest_name)
  from public.match_players mp
  left join public.players p on p.id = mp.player_id
  where mp.match_id = p_match_id and mp.id = p_mp_id;
$$;
revoke all on function public.match_player_display_name(uuid, uuid) from public;

-- Check that a delivery is being saved with the right batters at the crease.
-- An empty non-striker slot is allowed only when the village "last man bats"
-- rule is on and just one batter is left (that batter bats alone and keeps
-- the strike); otherwise a new batter must be chosen first. Mirrors the
-- scoring engine. Not callable through the API.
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
  v_dismissed int;
  v_lone boolean;
begin
  select * into v_match from public.matches where id = p_match_id;
  select count(*) into v_dismissed from public.balls b
  where b.match_id = p_match_id and b.innings = p_innings and b.is_wicket;
  v_lone := v_match.last_man_bats and v_dismissed = v_match.players_per_side - 1;
  if p_non_striker_mp is null and not v_lone then
    raise exception 'Choose the next batter or bowler first.' using errcode = '22023';
  end if;
  if p_non_striker_mp is not null and v_lone then
    raise exception 'The score has changed. Refresh the screen and try again.' using errcode = 'PT409';
  end if;
end $$;
revoke all on function public.assert_batters_ready(uuid, int, uuid) from public;

-- Validate the "next ball" trio sent by the app and apply it to an innings
-- row. Returns the updated row. Empty / missing keys mean "still waiting".
create or replace function public.apply_next_trio(p_match_id uuid, p_innings int, p_next jsonb)
returns public.match_innings
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inn public.match_innings;
  v_next jsonb := coalesce(p_next, '{}'::jsonb);
  v_striker uuid;
  v_non_striker uuid;
  v_bowler uuid;
  v_mp public.match_players;
begin
  select * into v_inn from public.match_innings
  where match_id = p_match_id and innings = p_innings for update;
  if not found then
    raise exception 'Start the innings first.' using errcode = 'P0001';
  end if;

  if jsonb_typeof(v_next) <> 'object' then
    raise exception 'Invalid next players.' using errcode = '22023';
  end if;

  v_striker := nullif(v_next->>'striker_mp_id', '')::uuid;
  v_non_striker := nullif(v_next->>'non_striker_mp_id', '')::uuid;
  v_bowler := nullif(v_next->>'bowler_mp_id', '')::uuid;

  if v_striker is not null then
    v_mp := public.match_player_row(p_match_id, v_striker);
    if v_mp.id is null or v_mp.team <> v_inn.batting_team then
      raise exception 'Choose the striker from the batting team.' using errcode = '22023';
    end if;
  end if;
  if v_non_striker is not null then
    v_mp := public.match_player_row(p_match_id, v_non_striker);
    if v_mp.id is null or v_mp.team <> v_inn.batting_team then
      raise exception 'Choose the non-striker from the batting team.' using errcode = '22023';
    end if;
  end if;
  if v_striker is not null and v_striker = v_non_striker then
    raise exception 'The two batters must be different players.' using errcode = '22023';
  end if;
  if v_bowler is not null then
    v_mp := public.match_player_row(p_match_id, v_bowler);
    if v_mp.id is null or v_mp.team <> v_inn.bowling_team then
      raise exception 'Choose the bowler from the bowling team.' using errcode = '22023';
    end if;
  end if;

  update public.match_innings
     set striker_mp_id = v_striker,
         non_striker_mp_id = v_non_striker,
         bowler_mp_id = v_bowler
   where match_id = p_match_id and innings = p_innings
  returning * into v_inn;

  return v_inn;
end $$;
revoke all on function public.apply_next_trio(uuid, int, jsonb) from public;

-- Start an innings: openers (striker, non-striker) and the opening bowler.
-- Calling it again for the same innings changes nothing and returns the
-- saved row, so a double tap or retry can never overwrite the openers.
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
      v_all_out := case when v_match.last_man_bats then v_match.players_per_side else v_match.players_per_side - 1 end;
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

-- Put the next batter (after a wicket) or the next bowler (after an over)
-- into the waiting slot. Only that one empty slot can be filled, and only
-- while the innings is in progress.
create or replace function public.set_match_next_player(
  p_match_id uuid, p_innings int, p_role text, p_mp_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_match public.matches;
  v_inn public.match_innings;
  v_mp public.match_players;
  v_active public.match_status;
  v_balls_bowled int;
begin
  if auth.uid() is null or not public.can_control_match(p_match_id) then
    raise exception 'You do not have permission to change this match.' using errcode = '42501';
  end if;

  select * into v_match from public.matches where id = p_match_id for update;
  if not found then
    raise exception 'Match not found.' using errcode = 'P0001';
  end if;

  select * into v_inn from public.match_innings
  where match_id = p_match_id and innings = p_innings for update;
  if not found then
    raise exception 'Start the innings first.' using errcode = 'P0001';
  end if;

  v_active := case when p_innings = 1 then 'innings_1'::public.match_status else 'innings_2'::public.match_status end;
  if v_match.status <> v_active then
    raise exception 'This innings is not in progress.' using errcode = '22023';
  end if;

  v_mp := public.match_player_row(p_match_id, p_mp_id);
  if v_mp.id is null then
    raise exception 'That player is not in this match.' using errcode = '22023';
  end if;

  if p_role in ('striker', 'non_striker') then
    if v_mp.team <> v_inn.batting_team then
      raise exception 'Choose the batter from the batting team.' using errcode = '22023';
    end if;
    if p_role = 'striker' then
      if v_inn.striker_mp_id is not null then
        raise exception 'The striker is already set.' using errcode = '22023';
      end if;
    else
      if v_inn.non_striker_mp_id is not null then
        raise exception 'The non-striker is already set.' using errcode = '22023';
      end if;
    end if;
    if p_mp_id = v_inn.striker_mp_id or p_mp_id = v_inn.non_striker_mp_id then
      raise exception 'That batter is already at the crease.' using errcode = '22023';
    end if;
    -- A dismissed batter (or guest) cannot come back in the same innings.
    -- The saved line-up row id is checked first; the player / guest-name
    -- comparison is a fallback for deliveries saved before ids were stored.
    if exists (
      select 1 from public.balls b
      where b.match_id = p_match_id and b.innings = p_innings and b.is_wicket
        and (
          b.out_batter_mp_id = p_mp_id
          or (
            b.out_batter_mp_id is null and (
              (v_mp.player_id is not null and b.out_batter_id = v_mp.player_id)
              or (v_mp.player_id is null and b.out_batter_id is null and b.out_batter_name = v_mp.guest_name)
            )
          )
        )
    ) then
      raise exception 'That batter is already out.' using errcode = '22023';
    end if;

    if p_role = 'striker' then
      update public.match_innings set striker_mp_id = p_mp_id
      where match_id = p_match_id and innings = p_innings returning * into v_inn;
    else
      update public.match_innings set non_striker_mp_id = p_mp_id
      where match_id = p_match_id and innings = p_innings returning * into v_inn;
    end if;
  elsif p_role = 'bowler' then
    if v_mp.team <> v_inn.bowling_team then
      raise exception 'Choose the bowler from the bowling team.' using errcode = '22023';
    end if;
    if v_inn.bowler_mp_id is not null then
      raise exception 'A bowler is already set for the next ball.' using errcode = '22023';
    end if;

    -- Legal deliveries bowled by this bowler in this innings (league player
    -- by player id, guest by guest name).
    select count(*) into v_balls_bowled
      from public.balls b
     where b.match_id = p_match_id and b.innings = p_innings and b.is_legal_ball
       and (
         (v_mp.player_id is not null and b.bowler_id = v_mp.player_id)
         or (v_mp.player_id is null and b.bowler_id is null and b.bowler_name = v_mp.guest_name)
       );

    -- An over has just finished: the bowler of the last legal delivery cannot
    -- bowl this over either, when the consecutive-over switch is on.
    if v_match.same_bowler_consecutive then
      if exists (
        select 1 from public.balls b
        where b.match_id = p_match_id and b.innings = p_innings and b.is_legal_ball
          and (
            (v_mp.player_id is not null and b.bowler_id = v_mp.player_id)
            or (v_mp.player_id is null and b.bowler_id is null and b.bowler_name = v_mp.guest_name)
          )
          and b.ball_seq = (
            select max(b2.ball_seq) from public.balls b2
            where b2.match_id = p_match_id and b2.innings = p_innings and b2.is_legal_ball
          )
      ) then
        raise exception 'The same bowler cannot bowl two overs in a row.' using errcode = '22023';
      end if;
    end if;

    -- Maximum overs per bowler: completed overs = legal balls / 6 (this only
    -- runs when the bowler slot is empty, i.e. at the start of a new over).
    if v_match.max_overs_per_bowler is not null
       and (v_balls_bowled / 6) >= v_match.max_overs_per_bowler then
      raise exception 'This bowler has already bowled the maximum % over(s).', v_match.max_overs_per_bowler using errcode = '22023';
    end if;

    update public.match_innings set bowler_mp_id = p_mp_id
    where match_id = p_match_id and innings = p_innings returning * into v_inn;
  else
    raise exception 'Invalid player role.' using errcode = '22023';
  end if;

  return to_jsonb(v_inn);
end $$;
revoke all on function public.set_match_next_player(uuid, int, text, uuid) from public;
grant execute on function public.set_match_next_player(uuid, int, text, uuid)
  to authenticated, service_role;

-- Record one delivery, move to the next trio, and update the match status in
-- a single transaction. Returns { ball, innings, status }.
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
  if v_runs > 6 then
    raise exception 'Runs off the bat can be at most 6.' using errcode = '22023';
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

-- Undo the last delivery of an innings. The app replays the remaining ball
-- records with the scoring engine and sends the resulting next trio. The
-- innings is put back "in progress" if the undone ball had ended it.
-- Returns { removed_ball_id, innings, status }.
create or replace function public.undo_last_ball(p_match_id uuid, p_innings int, p_next jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_match public.matches;
  v_inn public.match_innings;
  v_last public.balls;
  v_updated public.match_innings;
  v_status public.match_status;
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

  select * into v_inn from public.match_innings
  where match_id = p_match_id and innings = p_innings for update;
  if not found then
    raise exception 'This innings has not started.' using errcode = '22023';
  end if;

  if p_innings = 1 then
    if v_match.status not in ('innings_1', 'break') then
      raise exception 'The first innings can no longer be changed.' using errcode = '22023';
    end if;
    if exists (select 1 from public.match_innings where match_id = p_match_id and innings = 2) then
      raise exception 'The second innings has already started.' using errcode = '22023';
    end if;
    v_status := 'innings_1';
  else
    if v_match.status not in ('innings_2', 'completed') then
      raise exception 'The second innings is not in progress.' using errcode = '22023';
    end if;
    v_status := 'innings_2';
  end if;

  select * into v_last from public.balls b
  where b.match_id = p_match_id and b.innings = p_innings
  order by b.ball_seq desc limit 1 for update;
  if not found then
    raise exception 'There is no ball to undo.' using errcode = '22023';
  end if;

  delete from public.balls where id = v_last.id;

  v_updated := public.apply_next_trio(p_match_id, p_innings, p_next);
  update public.matches set status = v_status where id = p_match_id;

  return jsonb_build_object(
    'removed_ball_id', v_last.id,
    'innings', to_jsonb(v_updated),
    'status', v_status
  );
end $$;
revoke all on function public.undo_last_ball(uuid, int, jsonb) from public;
grant execute on function public.undo_last_ball(uuid, int, jsonb)
  to authenticated, service_role;

-- Every delivery is now written only through the scoring functions above,
-- which check the ball against the rules and keep the innings in step. Take
-- away the direct table write access left over from Step 1, so even the
-- match's own scorer cannot save a ball around them.
revoke insert, update, delete on public.balls from authenticated;
