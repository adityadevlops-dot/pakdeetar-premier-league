-- Pakdeetar Premier League — Step 1: Database + Security Rules
-- Run this in Supabase → SQL Editor (see SETUP.md). Safe to re-run on a fresh project.
-- Tables needed for the FULL app are created now (matches, match_players, balls)
-- so Step 2-4 do not need another migration; RLS already enforces PRD §2/§9.

-- ── Extensions ──────────────────────────────────────────────────────────────
create extension if not exists pgcrypto;

-- ── Enums ───────────────────────────────────────────────────────────────────
do $$ begin
  create type public.player_role as enum ('batsman','bowler','all-rounder','wicketkeeper');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.batting_hand as enum ('right','left');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.match_status as enum ('setup','toss','innings_1','break','innings_2','completed','abandoned');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.extra_type as enum ('none','wide','no_ball','bye','leg_bye');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.wicket_type as enum ('bowled','caught','run_out','stumped','lbw','hit_wicket','retired_hurt');
exception when duplicate_object then null; end $$;

-- ── players (PRD §4) ────────────────────────────────────────────────────────
create table if not exists public.players (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (char_length(btrim(name)) between 1 and 80),
  photo_url     text,
  role          public.player_role not null default 'batsman',
  batting_hand  public.batting_hand not null default 'right',
  bowling_style text check (bowling_style is null or char_length(bowling_style) <= 60),
  is_active     boolean not null default true,   -- super admin "hides" a player (PRD §2)
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- ── admins: super-admin allowlist (PRD §2, §9) ─────────────────────────────
-- A user is a super admin ONLY if their auth.users id is listed here.
-- Anonymous (scorer) users are NEVER admins: is_anonymous check below.
create table if not exists public.admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- ── matches (PRD §3/§9) — created in Step 1, used from Step 2 ──────────────
create table if not exists public.matches (
  id              uuid primary key default gen_random_uuid(),
  team_a_name     text not null default 'Team A',
  team_b_name     text not null default 'Team B',
  overs           int  not null default 10 check (overs between 1 and 50),
  players_per_side int not null default 11 check (players_per_side between 2 and 11),
  status          public.match_status not null default 'setup',
  scorer_id       uuid,                        -- auth uid of the phone scoring this match (anon or admin)
  recovery_pin_hash text,                      -- 6-digit PIN, hashed server-side (Step 4)
  pin_failed_attempts int not null default 0,
  toss_winner     text check (toss_winner is null or toss_winner in ('A','B')),
  toss_decision   text check (toss_decision is null or toss_decision in ('bat','bowl')),
  toss_done       boolean not null default false,
  -- village rule switches (PRD §6)
  last_man_bats   boolean not null default false,
  lbw_allowed     boolean not null default true,
  wide_runs       boolean not null default true,   -- runs for wide/no-ball on/off
  free_hit        boolean not null default false,
  same_bowler_consecutive boolean not null default true,
  max_overs_per_bowler int check (max_overs_per_bowler is null or max_overs_per_bowler between 1 and 50),
  player_of_match_id uuid references public.players (id) on delete set null,
  notes           text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- ── match_players: permanent player OR guest (PRD §4) ──────────────────────
create table if not exists public.match_players (
  id            uuid primary key default gen_random_uuid(),
  match_id      uuid not null references public.matches (id) on delete cascade,
  player_id     uuid references public.players (id) on delete set null,
  guest_name    text check (guest_name is null or char_length(btrim(guest_name)) between 1 and 80),
  team          text not null check (team in ('A','B')),
  is_captain    boolean not null default false,
  created_at    timestamptz not null default now(),
  check ((player_id is not null and guest_name is null) or (player_id is null and guest_name is not null))
);
create unique index if not exists match_players_one_team_per_player
  on public.match_players (match_id, player_id) where player_id is not null;

-- ── balls: ball-by-ball record; scores/stats DERIVED from this (PRD §7/§9) ─
create table if not exists public.balls (
  id            uuid primary key default gen_random_uuid(),
  match_id      uuid not null references public.matches (id) on delete cascade,
  innings       int  not null check (innings in (1,2)),
  ball_seq      int  not null,                 -- order within match+innings (undo = delete last)
  over_no       int  not null default 0,
  ball_in_over  int  not null default 0,
  batter_id     uuid references public.players (id) on delete set null,
  batter_name   text,                          -- snapshot so guests stay in scorecard (PRD §4)
  non_striker_id   uuid references public.players (id) on delete set null,
  non_striker_name text,
  bowler_id     uuid references public.players (id) on delete set null,
  bowler_name   text,
  runs          int  not null default 0 check (runs >= 0),
  extra_type    public.extra_type not null default 'none',
  extra_runs    int  not null default 0 check (extra_runs >= 0),
  is_legal_ball boolean not null default true,
  is_wicket     boolean not null default false,
  wicket_type   public.wicket_type,
  fielder_id    uuid references public.players (id) on delete set null,
  fielder_name  text,
  out_batter_id uuid references public.players (id) on delete set null,
  out_batter_name text,
  created_at    timestamptz not null default now(),
  unique (match_id, innings, ball_seq)
);

create index if not exists idx_players_active on public.players (is_active);
create index if not exists idx_balls_match on public.balls (match_id, innings, ball_seq);
create index if not exists idx_match_players_match on public.match_players (match_id);

-- ── updated_at trigger ──────────────────────────────────────────────────────
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

drop trigger if exists trg_players_touch on public.players;
create trigger trg_players_touch before update on public.players
  for each row execute function public.touch_updated_at();
drop trigger if exists trg_matches_touch on public.matches;
create trigger trg_matches_touch before update on public.matches
  for each row execute function public.touch_updated_at();

-- ── Table privileges (REQUIRED — RLS policies alone are not enough) ────────
-- On some Supabase projects new tables get no SELECT/INSERT/UPDATE/DELETE for
-- anon/authenticated, so every API call fails with "permission denied".
-- RLS still decides WHICH rows each role may touch; these grants only open
-- the door far enough for the policies to run.
grant usage on schema public to anon, authenticated, service_role;
grant select on public.players, public.matches, public.match_players, public.balls
  to anon, authenticated;
grant select on public.admins to authenticated;   -- RLS self-read only
grant insert, update, delete on public.players, public.matches, public.match_players, public.balls
  to authenticated;                                -- RLS: scorer / super admin only
grant all on public.players, public.matches, public.match_players, public.balls, public.admins
  to service_role;

-- ── Security helpers (PRD §2/§9) ────────────────────────────────────────────
-- True ONLY for a signed-in, non-anonymous user listed in admins.
-- Anonymous scorers can never pass this (auth.jwt() ->> 'is_anonymous').
create or replace function public.is_super_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
     and exists (select 1 from public.admins a where a.user_id = auth.uid());
$$;

-- True if the caller may control this match: its scorer (the phone that
-- started it) or a super admin. auth.uid() is never null check is explicit
-- so anon-role callers without a session get false.
create or replace function public.can_control_match(p_match_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select public.is_super_admin()
      or exists (
        select 1 from public.matches m
        where m.id = p_match_id and m.scorer_id = auth.uid()
      );
$$;

grant execute on function public.is_super_admin(), public.can_control_match(uuid), public.touch_updated_at()
  to anon, authenticated, service_role;

-- ── Row Level Security ──────────────────────────────────────────────────────
alter table public.players       enable row level security;
alter table public.admins        enable row level security;
alter table public.matches       enable row level security;
alter table public.match_players enable row level security;
alter table public.balls         enable row level security;

-- players: anyone (incl. anonymous viewer) may READ active players.
-- Only super admin may insert/update/delete (PRD §4). Hidden players
-- (is_active=false) are readable only by super admin.
drop policy if exists players_read on public.players;
create policy players_read on public.players for select
  using (is_active = true or public.is_super_admin());

drop policy if exists players_admin_write on public.players;
create policy players_admin_write on public.players for insert
  with check (public.is_super_admin());

drop policy if exists players_admin_update on public.players;
create policy players_admin_update on public.players for update
  using (public.is_super_admin()) with check (public.is_super_admin());

drop policy if exists players_admin_delete on public.players;
create policy players_admin_delete on public.players for delete
  using (public.is_super_admin());

-- admins: a signed-in user may read ONLY their own row (used by the login
-- check + middleware). No inserts/updates/deletes through the API — manage
-- via SQL Editor / dashboard only, so nobody can promote themselves.
drop policy if exists admins_none on public.admins;
create policy admins_none on public.admins for all using (false) with check (false);
drop policy if exists admins_self_read on public.admins;
create policy admins_self_read on public.admins for select
  using (auth.uid() = user_id
         and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false);

-- matches: public read (viewers see live matches). Insert: any signed-in
-- user (incl. anonymous scorer) becomes its scorer_id. Update/delete:
-- only that match's scorer or super admin (PRD §2).
drop policy if exists matches_read on public.matches;
create policy matches_read on public.matches for select using (true);

drop policy if exists matches_insert on public.matches;
create policy matches_insert on public.matches for insert
  with check (auth.uid() is not null and scorer_id = auth.uid());

drop policy if exists matches_update on public.matches;
create policy matches_update on public.matches for update
  using (public.can_control_match(id)) with check (public.can_control_match(id));

drop policy if exists matches_delete on public.matches;
create policy matches_delete on public.matches for delete
  using (public.is_super_admin());

-- match_players: public read (scorecards). Write: match scorer or super admin.
drop policy if exists match_players_read on public.match_players;
create policy match_players_read on public.match_players for select using (true);

drop policy if exists match_players_write on public.match_players;
create policy match_players_write on public.match_players for all
  using (public.can_control_match(match_id)) with check (public.can_control_match(match_id));

-- balls: public read (live viewers). Write: match scorer or super admin.
-- This is what stops a viewer changing scores even via direct API calls.
drop policy if exists balls_read on public.balls;
create policy balls_read on public.balls for select using (true);

drop policy if exists balls_write on public.balls;
create policy balls_write on public.balls for all
  using (public.can_control_match(match_id)) with check (public.can_control_match(match_id));

-- ── Realtime (live viewer page, Step 4 needs this enabled) ─────────────────
do $$ begin
  alter publication supabase_realtime add table public.matches;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.balls;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.match_players;
exception when duplicate_object then null; end $$;

-- ── Photo storage bucket (PRD §9): public read, super-admin upload ─────────
insert into storage.buckets (id, name, public)
values ('player-photos', 'player-photos', true)
on conflict (id) do nothing;
-- Server-side limits (match the Add Player form): max 5 MB, real image types only.
-- SVG is intentionally excluded because it can carry scripts.
update storage.buckets
set file_size_limit = 5242880,
    allowed_mime_types = array['image/jpeg','image/png','image/webp','image/gif','image/avif']
where id = 'player-photos';

drop policy if exists player_photos_read on storage.objects;
create policy player_photos_read on storage.objects for select
  using (bucket_id = 'player-photos');

drop policy if exists player_photos_admin_write on storage.objects;
create policy player_photos_admin_write on storage.objects for insert
  with check (bucket_id = 'player-photos' and public.is_super_admin());

drop policy if exists player_photos_admin_update on storage.objects;
create policy player_photos_admin_update on storage.objects for update
  using (bucket_id = 'player-photos' and public.is_super_admin())
  with check (bucket_id = 'player-photos' and public.is_super_admin());

drop policy if exists player_photos_admin_delete on storage.objects;
create policy player_photos_admin_delete on storage.objects for delete
  using (bucket_id = 'player-photos' and public.is_super_admin());
