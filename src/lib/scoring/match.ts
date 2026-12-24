/**
 * Glue between the database rows and the pure scoring engine.
 *
 * The engine only knows line-up row ids (match_players.id) — the same id
 * covers league players and guests. These helpers turn saved rows into
 * engine inputs (rules, openers, ball events) and rebuild the live state by
 * replaying every saved delivery.
 */

import type { LineupRow, Match, Side } from "@/lib/matches";
import {
  ScoringError,
  replayInnings,
  resumeInnings,
  type BallEvent,
  type BallWicket,
  type ExtraType,
  type InningsRules,
  type InningsState,
  type OutBatter,
  type WicketType,
} from "./engine";

/** One player in a match line-up (league player or guest), keyed by line-up row id. */
export interface MatchPlayerOption {
  mpId: string;
  playerId: string | null;
  name: string;
  photoUrl: string | null;
  team: Side;
  isCaptain: boolean;
}

export interface LeaguePlayerLite {
  id: string;
  name: string;
  photo_url: string | null;
}

/** Saved state of one innings (openers + the players waiting for the next ball). */
export interface InningsRow {
  match_id: string;
  innings: number;
  batting_team: Side;
  bowling_team: Side;
  opener_striker_mp_id: string;
  opener_non_striker_mp_id: string;
  opening_bowler_mp_id: string;
  striker_mp_id: string | null;
  non_striker_mp_id: string | null;
  bowler_mp_id: string | null;
}

/** One saved delivery of the balls table. */
export interface BallRow {
  id: string;
  match_id: string;
  innings: number;
  ball_seq: number;
  over_no: number;
  ball_in_over: number;
  batter_id: string | null;
  batter_name: string | null;
  non_striker_id: string | null;
  non_striker_name: string | null;
  bowler_id: string | null;
  bowler_name: string | null;
  runs: number;
  extra_type: ExtraType;
  extra_runs: number;
  is_legal_ball: boolean;
  is_wicket: boolean;
  wicket_type: WicketType | null;
  fielder_id: string | null;
  fielder_name: string | null;
  out_batter_id: string | null;
  out_batter_name: string | null;
  batter_mp_id: string | null;
  non_striker_mp_id: string | null;
  bowler_mp_id: string | null;
  fielder_mp_id: string | null;
  out_batter_mp_id: string | null;
}

export const SCORE_LOAD_ERROR =
  "We couldn't load the saved score. Refresh the screen and try again.";

export function buildMatchPlayers(
  rows: LineupRow[],
  players: LeaguePlayerLite[]
): MatchPlayerOption[] {
  const byId = new Map(players.map((p) => [p.id, p]));
  return rows.map((row) => {
    const player = row.player_id ? byId.get(row.player_id) : undefined;
    return {
      mpId: row.id,
      playerId: row.player_id,
      name: player?.name ?? row.guest_name ?? "Guest",
      photoUrl: player?.photo_url ?? null,
      team: row.team,
      isCaptain: row.is_captain,
    };
  });
}

export function indexPlayers(players: MatchPlayerOption[]): Map<string, MatchPlayerOption> {
  return new Map(players.map((p) => [p.mpId, p]));
}

export function rulesFromMatch(match: Match): InningsRules {
  return {
    overs: match.overs,
    teamSize: match.players_per_side,
    lastManBats: match.last_man_bats,
    lbwAllowed: match.lbw_allowed,
    wideRuns: match.wide_runs,
    freeHit: match.free_hit,
    sameBowlerConsecutive: match.same_bowler_consecutive,
    maxOversPerBowler: match.max_overs_per_bowler,
  };
}

/**
 * How many players actually play for one team. "Players per side" is only an
 * upper limit: a village team may pick fewer (for example 3 when the limit is
 * 4). The all-out / last-man rules must use this real count, never the limit.
 */
export function squadSizeForTeam(
  players: MatchPlayerOption[],
  team: Side,
  limit: number
): number {
  const picked = players.filter((p) => p.team === team).length;
  if (picked <= 0) return limit;
  return Math.min(picked, limit);
}

/** Find the line-up row for a player id or guest name (fallback for delivery rows without ids). */
function resolveMp(
  players: MatchPlayerOption[],
  playerId: string | null | undefined,
  name: string | null | undefined
): string | null {
  if (playerId) {
    const found = players.find((p) => p.playerId === playerId);
    if (found) return found.mpId;
  }
  if (name) {
    const found = players.find((p) => p.name === name);
    if (found) return found.mpId;
  }
  return null;
}

/**
 * Turn a saved delivery into an engine ball event. Returns null when a
 * player on the delivery cannot be matched to the line-up (the score cannot
 * be rebuilt safely in that case).
 */
export function ballRowToEvent(row: BallRow, players: MatchPlayerOption[]): BallEvent | null {
  const batterId = row.batter_mp_id ?? resolveMp(players, row.batter_id, row.batter_name);
  const bowlerId = row.bowler_mp_id ?? resolveMp(players, row.bowler_id, row.bowler_name);
  if (!batterId || !bowlerId) return null;

  let nonStrikerId: string | null = null;
  if (row.non_striker_mp_id) {
    nonStrikerId = row.non_striker_mp_id;
  } else if (row.non_striker_id || row.non_striker_name) {
    nonStrikerId = resolveMp(players, row.non_striker_id, row.non_striker_name);
    if (!nonStrikerId) return null;
  }

  let wicket: BallWicket | null = null;
  if (row.is_wicket) {
    if (!row.wicket_type) return null;
    const outMp = row.out_batter_mp_id ?? resolveMp(players, row.out_batter_id, row.out_batter_name);
    if (!outMp || (outMp !== batterId && outMp !== nonStrikerId)) return null;
    const outBatter: OutBatter = outMp === batterId ? "striker" : "non_striker";
    let fielderId: string | null = null;
    if (row.fielder_mp_id) {
      fielderId = row.fielder_mp_id;
    } else if (row.fielder_id || row.fielder_name) {
      fielderId = resolveMp(players, row.fielder_id, row.fielder_name);
    }
    wicket = { type: row.wicket_type, outBatter, fielderId };
  }

  return {
    id: row.id,
    batterId,
    nonStrikerId,
    bowlerId,
    runs: row.runs,
    extraType: row.extra_type,
    extraRuns: row.extra_runs,
    wicket,
  };
}

export interface InningsSnapshot {
  row: InningsRow;
  balls: BallRow[];
  events: BallEvent[];
  /** State for the next delivery, including any next batter / bowler already chosen. */
  state: InningsState;
  openers: { strikerId: string; nonStrikerId: string; bowlerId: string };
  /** Match rules with teamSize set to the batting team's real squad size. */
  rules: InningsRules;
}

export interface MatchSnapshot {
  rules: InningsRules;
  first: InningsSnapshot | null;
  second: InningsSnapshot | null;
}

function snapshotInnings(
  row: InningsRow,
  ballRows: BallRow[],
  rules: InningsRules,
  target: number | null,
  players: MatchPlayerOption[]
): InningsSnapshot {
  const sorted = [...ballRows].sort((a, b) => a.ball_seq - b.ball_seq);
  const openers = {
    strikerId: row.opener_striker_mp_id,
    nonStrikerId: row.opener_non_striker_mp_id,
    bowlerId: row.opening_bowler_mp_id,
  };
  // Use the real squad size of the team batting in this innings.
  const inningsRules: InningsRules = {
    ...rules,
    teamSize: squadSizeForTeam(players, row.batting_team, rules.teamSize),
  };

  const events: BallEvent[] = [];
  for (const ball of sorted) {
    const event = ballRowToEvent(ball, players);
    if (!event) throw new ScoringError(SCORE_LOAD_ERROR);
    events.push(event);
  }

  let state: InningsState;
  try {
    state = replayInnings(inningsRules, openers, events, { target });
  } catch (err) {
    console.error("Score replay failed:", err);
    throw new ScoringError(SCORE_LOAD_ERROR);
  }

  // Pick up a next batter / bowler that was already chosen and saved.
  state = resumeInnings(state, {
    strikerId: row.striker_mp_id,
    nonStrikerId: row.non_striker_mp_id,
    bowlerId: row.bowler_mp_id,
  });

  return { row, balls: sorted, events, state, openers, rules: inningsRules };
}

/**
 * Rebuild both innings from the saved state. The second innings target is
 * always "first innings total + 1" so it can never drift out of date.
 */
export function buildMatchSnapshot(params: {
  match: Match;
  inningsRows: InningsRow[];
  ballRows: BallRow[];
  players: MatchPlayerOption[];
}): MatchSnapshot {
  const rules = rulesFromMatch(params.match);
  const firstRow = params.inningsRows.find((r) => r.innings === 1) ?? null;
  const secondRow = params.inningsRows.find((r) => r.innings === 2) ?? null;

  const first = firstRow
    ? snapshotInnings(
        firstRow,
        params.ballRows.filter((b) => b.innings === 1),
        rules,
        null,
        params.players
      )
    : null;

  const target = first ? first.state.runs + 1 : null;
  const second =
    secondRow && target !== null
      ? snapshotInnings(
          secondRow,
          params.ballRows.filter((b) => b.innings === 2),
          rules,
          target,
          params.players
        )
      : null;

  return { rules, first, second };
}

/** Where a match stands right now, from its status and saved innings. */
export type MatchPhase =
  | { kind: "not_started" }
  | { kind: "innings"; number: 1 | 2 }
  | { kind: "break" }
  | { kind: "completed" }
  | { kind: "abandoned" };

export function matchPhase(status: Match["status"]): MatchPhase {
  switch (status) {
    case "innings_1":
      return { kind: "innings", number: 1 };
    case "innings_2":
      return { kind: "innings", number: 2 };
    case "break":
      return { kind: "break" };
    case "completed":
      return { kind: "completed" };
    case "abandoned":
      return { kind: "abandoned" };
    default:
      return { kind: "not_started" };
  }
}
