-- Pakdeetar Premier League — Step 2: Match setup, line-ups (players + guests), toss
-- Safe to re-run. Applied after 20261224000001_step1_database_security.sql.

-- ── Toss details: who called, what they called, what the coin showed ────────
alter table public.matches add column if not exists toss_called_by text
  check (toss_called_by is null or toss_called_by in ('A','B'));
alter table public.matches add column if not exists toss_call text
  check (toss_call is null or toss_call in ('heads','tails'));
alter table public.matches add column if not exists toss_result text
  check (toss_result is null or toss_result in ('heads','tails'));

-- One captain per team, and a guest name only once per match.
create unique index if not exists match_players_one_captain_per_team
  on public.match_players (match_id, team) where is_captain;
create unique index if not exists match_players_unique_guest
  on public.match_players (match_id, lower(guest_name)) where guest_name is not null;

-- ── save_match_lineup: atomically replace a match's line-up ─────────────────
-- Only the match's scorer (that phone) or an admin may call it, and only
-- before the toss. Validates team sizes, one team per player, one captain per
-- team, real players, and unique guest names. Runs as definer so the whole
-- line-up is replaced in one transaction (a partial failure changes nothing).
create or replace function public.save_match_lineup(p_match_id uuid, p_entries jsonb)
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_match          public.matches;
  v_team           text;
  v_player         uuid;
  v_guest          text;
  v_captain        boolean;
  v_count_a        int := 0;
  v_count_b        int := 0;
  v_cap_a          int := 0;
  v_cap_b          int := 0;
  v_seen_players   uuid[] := '{}';
  v_seen_guests    text[] := '{}';
  v_key            text;
  v_item           jsonb;
begin
  if auth.uid() is null or not public.can_control_match(p_match_id) then
    raise exception 'You do not have permission to change this match.' using errcode = '42501';
  end if;

  select * into v_match from public.matches where id = p_match_id for update;
  if not found then
    raise exception 'Match not found.' using errcode = 'P0002';
  end if;

  if v_match.status <> 'setup' or v_match.toss_winner is not null or v_match.toss_done then
    raise exception 'The line-ups are locked because the toss has already started.' using errcode = '22023';
  end if;

  if p_entries is null or jsonb_typeof(p_entries) <> 'array' then
    raise exception 'Invalid line-up.' using errcode = '22023';
  end if;

  for v_item in select e.value from jsonb_array_elements(p_entries) as e loop
    v_team := v_item->>'team';
    if v_team is null or v_team not in ('A','B') then
      raise exception 'Invalid team.' using errcode = '22023';
    end if;

    v_player := nullif(v_item->>'player_id', '')::uuid;
    v_guest := nullif(btrim(coalesce(v_item->>'guest_name', '')), '');
    v_captain := coalesce((v_item->>'is_captain')::boolean, false);

    if (v_player is null) = (v_guest is null) then
      raise exception 'Each pick must be either a league player or a guest.' using errcode = '22023';
    end if;

    if v_guest is not null then
      if char_length(v_guest) > 80 then
        raise exception 'Guest name is too long.' using errcode = '22023';
      end if;
      v_key := lower(v_guest);
      if v_key = any(v_seen_guests) then
        raise exception 'Guest "%" is already in this match.', v_guest using errcode = '22023';
      end if;
      v_seen_guests := array_append(v_seen_guests, v_key);
    else
      if v_player = any(v_seen_players) then
        raise exception 'A player cannot be in both teams.' using errcode = '22023';
      end if;
      if not exists (select 1 from public.players p where p.id = v_player) then
        raise exception 'One of the selected players no longer exists.' using errcode = '22023';
      end if;
      v_seen_players := array_append(v_seen_players, v_player);
    end if;

    if v_team = 'A' then
      v_count_a := v_count_a + 1;
      if v_captain then v_cap_a := v_cap_a + 1; end if;
    else
      v_count_b := v_count_b + 1;
      if v_captain then v_cap_b := v_cap_b + 1; end if;
    end if;
  end loop;

  if v_count_a > v_match.players_per_side then
    raise exception '% is full (% players). Remove someone first.', v_match.team_a_name, v_match.players_per_side using errcode = '22023';
  end if;
  if v_count_b > v_match.players_per_side then
    raise exception '% is full (% players). Remove someone first.', v_match.team_b_name, v_match.players_per_side using errcode = '22023';
  end if;
  if v_cap_a > 1 or v_cap_b > 1 then
    raise exception 'Each team can have only one captain.' using errcode = '22023';
  end if;

  delete from public.match_players where match_id = p_match_id;

  insert into public.match_players (match_id, player_id, guest_name, team, is_captain)
  select p_match_id,
         nullif(e.item->>'player_id', '')::uuid,
         nullif(btrim(coalesce(e.item->>'guest_name', '')), ''),
         e.item->>'team',
         coalesce((e.item->>'is_captain')::boolean, false)
  from jsonb_array_elements(p_entries) as e(item);
end $$;

-- ── record_toss: save the coin flip once and only once ──────────────────────
-- p_called_by = which captain called ('A'/'B'), p_call = their call,
-- p_result = what the coin showed (generated with crypto.getRandomValues).
-- Calling this again after a toss is saved changes NOTHING; the saved row is
-- returned, so refreshing/back/retry can never produce a second toss.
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

  if (select count(*) from public.match_players where match_id = p_match_id and team = 'A') <> v_match.players_per_side
     or (select count(*) from public.match_players where match_id = p_match_id and team = 'B') <> v_match.players_per_side then
    raise exception 'Both teams must be full before the toss.' using errcode = '22023';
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

-- ── record_toss_decision: winner picks bat or bowl (also locked once saved) ─
create or replace function public.record_toss_decision(p_match_id uuid, p_decision text)
returns jsonb
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_match public.matches;
begin
  if auth.uid() is null or not public.can_control_match(p_match_id) then
    raise exception 'You do not have permission to change this match.' using errcode = '42501';
  end if;

  select * into v_match from public.matches where id = p_match_id for update;
  if not found then
    raise exception 'Match not found.' using errcode = 'P0002';
  end if;

  -- Already decided: return the saved state unchanged (idempotent).
  if v_match.toss_done then
    return to_jsonb(v_match);
  end if;

  if v_match.toss_winner is null then
    raise exception 'The coin has not been tossed yet.' using errcode = '22023';
  end if;
  if p_decision is null or p_decision not in ('bat','bowl') then
    raise exception 'Choose to bat or bowl.' using errcode = '22023';
  end if;

  update public.matches
     set toss_decision = p_decision,
         toss_done = true
   where id = p_match_id
  returning * into v_match;

  return to_jsonb(v_match);
end $$;

-- ── Function privileges ─────────────────────────────────────────────────────
revoke all on function public.save_match_lineup(uuid, jsonb) from public;
revoke all on function public.record_toss(uuid, text, text, text) from public;
revoke all on function public.record_toss_decision(uuid, text) from public;
grant execute on function public.save_match_lineup(uuid, jsonb) to authenticated, service_role;
grant execute on function public.record_toss(uuid, text, text, text) to authenticated, service_role;
grant execute on function public.record_toss_decision(uuid, text) to authenticated, service_role;
