/**
 * Saved teams: a reusable team (name + players + captain) stored by an admin
 * and picked while setting up a match. No runtime imports — safe for tests.
 */

export interface SavedTeamMember {
  player_id: string | null;
  guest_name: string | null;
  is_captain: boolean;
}

export interface SavedTeam {
  id: string;
  name: string;
  members: SavedTeamMember[];
}

/** Shape returned by supabase: saved_teams + nested saved_team_players. */
export interface SavedTeamRow {
  id: string;
  name: string;
  saved_team_players?:
    | {
        player_id: string | null;
        guest_name: string | null;
        is_captain: boolean;
        created_at?: string | null;
      }[]
    | null;
}

/** Make a saved-team row easy to use in the UI (captain first, then the rest). */
export function normalizeSavedTeam(row: SavedTeamRow): SavedTeam {
  const members = [...(row.saved_team_players ?? [])]
    .sort((a, b) => {
      if (a.is_captain !== b.is_captain) return a.is_captain ? -1 : 1;
      return String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""));
    })
    .map((m) => ({
      player_id: m.player_id,
      guest_name: m.guest_name,
      is_captain: Boolean(m.is_captain),
    }));
  return { id: row.id, name: row.name, members };
}
