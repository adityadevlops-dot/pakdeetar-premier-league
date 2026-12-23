export type Side = "A" | "B";
export type MatchStatus =
  | "setup"
  | "toss"
  | "innings_1"
  | "break"
  | "innings_2"
  | "completed"
  | "abandoned";
export type TossCall = "heads" | "tails";
export type TossDecision = "bat" | "bowl";

export interface Match {
  id: string;
  team_a_name: string;
  team_b_name: string;
  overs: number;
  players_per_side: number;
  status: MatchStatus;
  scorer_id: string | null;
  toss_called_by: Side | null;
  toss_call: TossCall | null;
  toss_result: TossCall | null;
  toss_winner: Side | null;
  toss_decision: TossDecision | null;
  toss_done: boolean;
  last_man_bats: boolean;
  lbw_allowed: boolean;
  wide_runs: boolean;
  free_hit: boolean;
  same_bowler_consecutive: boolean;
  max_overs_per_bowler: number | null;
  created_at: string;
  updated_at: string;
}

export interface LineupRow {
  id: string;
  player_id: string | null;
  guest_name: string | null;
  team: Side;
  is_captain: boolean;
}

/** One pick while building a line-up (league player or guest). */
export interface LineupEntry {
  key: string;
  player_id: string | null;
  guest_name: string | null;
  team: Side;
  is_captain: boolean;
}

export const emptyMatchRules = {
  last_man_bats: false,
  lbw_allowed: true,
  wide_runs: true,
  free_hit: false,
  same_bowler_consecutive: true,
  max_overs_per_bowler: null as number | null,
};

export function teamName(match: Pick<Match, "team_a_name" | "team_b_name">, side: Side): string {
  return side === "A" ? match.team_a_name : match.team_b_name;
}

export function sideLabel(side: Side): string {
  return side === "A" ? "Team A" : "Team B";
}

export function otherSide(side: Side): Side {
  return side === "A" ? "B" : "A";
}

/** Line-ups and settings can change only before the coin is tossed. */
export function isBeforeToss(match: Pick<Match, "status" | "toss_winner" | "toss_done">): boolean {
  return match.status === "setup" && !match.toss_winner && !match.toss_done;
}

export function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
