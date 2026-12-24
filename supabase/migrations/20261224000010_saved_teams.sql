-- Saved teams: an admin can store a team (name + players + captain) once and
-- pick it while setting up a match, so the same team doesn't need rebuilding.
-- Everyone may read saved teams (match setup uses them on any phone); only a
-- super admin may create, change or delete them.

create table if not exists public.saved_teams (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (char_length(btrim(name)) between 1 and 40),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists saved_teams_name_unique
  on public.saved_teams (lower(btrim(name)));

create table if not exists public.saved_team_players (
  id         uuid primary key default gen_random_uuid(),
  team_id    uuid not null references public.saved_teams (id) on delete cascade,
  player_id  uuid references public.players (id) on delete cascade,
  guest_name text check (guest_name is null or char_length(btrim(guest_name)) between 1 and 80),
  is_captain boolean not null default false,
  created_at timestamptz not null default now(),
  check ((player_id is not null and guest_name is null) or (player_id is null and guest_name is not null))
);
create unique index if not exists saved_team_players_unique_player
  on public.saved_team_players (team_id, player_id) where player_id is not null;
create unique index if not exists saved_team_players_unique_guest
  on public.saved_team_players (team_id, lower(guest_name)) where guest_name is not null;
create unique index if not exists saved_team_players_one_captain
  on public.saved_team_players (team_id) where is_captain;
create index if not exists idx_saved_team_players_team
  on public.saved_team_players (team_id);

drop trigger if exists trg_saved_teams_touch on public.saved_teams;
create trigger trg_saved_teams_touch before update on public.saved_teams
  for each row execute function public.touch_updated_at();

-- Table privileges (RLS still decides which rows each role may touch).
grant select on public.saved_teams, public.saved_team_players to anon, authenticated;
grant insert, update, delete on public.saved_teams, public.saved_team_players to authenticated;
grant all on public.saved_teams, public.saved_team_players to service_role;

alter table public.saved_teams enable row level security;
alter table public.saved_team_players enable row level security;

drop policy if exists saved_teams_read on public.saved_teams;
create policy saved_teams_read on public.saved_teams for select using (true);
drop policy if exists saved_teams_admin_insert on public.saved_teams;
create policy saved_teams_admin_insert on public.saved_teams for insert
  with check (public.is_super_admin());
drop policy if exists saved_teams_admin_update on public.saved_teams;
create policy saved_teams_admin_update on public.saved_teams for update
  using (public.is_super_admin()) with check (public.is_super_admin());
drop policy if exists saved_teams_admin_delete on public.saved_teams;
create policy saved_teams_admin_delete on public.saved_teams for delete
  using (public.is_super_admin());

drop policy if exists saved_team_players_read on public.saved_team_players;
create policy saved_team_players_read on public.saved_team_players for select using (true);
drop policy if exists saved_team_players_admin_insert on public.saved_team_players;
create policy saved_team_players_admin_insert on public.saved_team_players for insert
  with check (public.is_super_admin());
drop policy if exists saved_team_players_admin_update on public.saved_team_players;
create policy saved_team_players_admin_update on public.saved_team_players for update
  using (public.is_super_admin()) with check (public.is_super_admin());
drop policy if exists saved_team_players_admin_delete on public.saved_team_players;
create policy saved_team_players_admin_delete on public.saved_team_players for delete
  using (public.is_super_admin());

-- ── save_saved_team: create or replace one saved team atomically ────────────
-- p_team_id = null creates a new team; otherwise the team is updated in place.
create or replace function public.save_saved_team(
  p_team_id uuid, p_name text, p_entries jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_id           uuid;
  v_name         text := btrim(coalesce(p_name, ''));
  v_item         jsonb;
  v_player       uuid;
  v_guest        text;
  v_captain      boolean;
  v_count        int := 0;
  v_caps         int := 0;
  v_seen_players uuid[] := '{}';
  v_seen_guests  text[] := '{}';
  v_key          text;
begin
  if auth.uid() is null or not public.is_super_admin() then
    raise exception 'Only an admin can change saved teams.' using errcode = '42501';
  end if;

  if char_length(v_name) < 1 or char_length(v_name) > 40 then
    raise exception 'Team name must be 1 to 40 characters.' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.saved_teams t
    where lower(btrim(t.name)) = lower(v_name)
      and (p_team_id is null or t.id <> p_team_id)
  ) then
    raise exception 'A saved team with this name already exists.' using errcode = '23505';
  end if;

  if p_entries is null or jsonb_typeof(p_entries) <> 'array' then
    raise exception 'Invalid team players.' using errcode = '22023';
  end if;

  for v_item in select e.value from jsonb_array_elements(p_entries) as e loop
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
        raise exception 'Guest "%" is already in this team.', v_guest using errcode = '22023';
      end if;
      v_seen_guests := array_append(v_seen_guests, v_key);
    else
      if v_player = any(v_seen_players) then
        raise exception 'A player can only be picked once in a team.' using errcode = '22023';
      end if;
      if not exists (select 1 from public.players p where p.id = v_player) then
        raise exception 'One of the selected players no longer exists.' using errcode = '22023';
      end if;
      v_seen_players := array_append(v_seen_players, v_player);
    end if;

    v_count := v_count + 1;
    if v_captain then v_caps := v_caps + 1; end if;
  end loop;

  if v_count > 11 then
    raise exception 'A team can have at most 11 players.' using errcode = '22023';
  end if;
  if v_caps > 1 then
    raise exception 'A team can have only one captain.' using errcode = '22023';
  end if;

  if p_team_id is null then
    insert into public.saved_teams (name) values (v_name) returning id into v_id;
  else
    update public.saved_teams set name = v_name where id = p_team_id returning id into v_id;
    if v_id is null then
      raise exception 'Saved team not found.' using errcode = 'P0001';
    end if;
    delete from public.saved_team_players where team_id = v_id;
  end if;

  insert into public.saved_team_players (team_id, player_id, guest_name, is_captain)
  select v_id,
         nullif(e.item->>'player_id', '')::uuid,
         nullif(btrim(coalesce(e.item->>'guest_name', '')), ''),
         coalesce((e.item->>'is_captain')::boolean, false)
  from jsonb_array_elements(p_entries) as e(item);

  return v_id;
end $$;

revoke all on function public.save_saved_team(uuid, text, jsonb) from public;
grant execute on function public.save_saved_team(uuid, text, jsonb) to authenticated, service_role;
