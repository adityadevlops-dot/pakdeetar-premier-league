/**
 * Simple scorecard built straight from the saved deliveries.
 * Used by the public live viewer page (read-only).
 */

import {
  WICKET_LABELS,
  formatOvers,
  type WicketType,
} from "./engine.ts";
import type { BallRow, InningsRow, MatchPlayerOption } from "./match.ts";
import type { Side } from "@/lib/matches";

export interface BattingLine {
  mpId: string;
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number | null;
  dismissal: string;
  notOut: boolean;
}

export interface BowlingLine {
  mpId: string;
  name: string;
  /** Legal balls bowled. */
  balls: number;
  runs: number;
  wickets: number;
  economy: number | null;
}

export interface InningsCard {
  battingTeam: Side;
  batting: BattingLine[];
  bowling: BowlingLine[];
  extras: number;
  total: number;
  wickets: number;
  legalBalls: number;
}

/** Batters who never got in (shown as "did not bat"). */
export function didNotBat(
  card: InningsCard,
  squad: MatchPlayerOption[]
): string[] {
  const batted = new Set(card.batting.map((line) => line.mpId));
  return squad
    .filter((player) => player.team === card.battingTeam && !batted.has(player.mpId))
    .map((player) => player.name);
}

function nameOf(playerMap: Map<string, MatchPlayerOption>, mpId: string | null): string {
  if (!mpId) return "Unknown";
  return playerMap.get(mpId)?.name ?? "Unknown";
}

function dismissalText(
  ball: BallRow,
  playerMap: Map<string, MatchPlayerOption>
): string {
  const bowler = ball.bowler_mp_id ? nameOf(playerMap, ball.bowler_mp_id) : "bowler";
  const fielder = ball.fielder_mp_id ? nameOf(playerMap, ball.fielder_mp_id) : null;
  const type = (ball.wicket_type ?? "") as WicketType | "";
  switch (type) {
    case "bowled":
      return `b ${bowler}`;
    case "caught":
      if (!fielder) return `c b ${bowler}`;
      return fielder === bowler ? `c & b ${bowler}` : `c ${fielder} b ${bowler}`;
    case "lbw":
      return `lbw b ${bowler}`;
    case "stumped":
      return fielder ? `st ${fielder} b ${bowler}` : `st b ${bowler}`;
    case "run_out":
      return fielder ? `run out (${fielder})` : "run out";
    case "hit_wicket":
      return `hit wicket b ${bowler}`;
    case "rule_out":
      return "rule out";
    case "retired_hurt":
      return "retired hurt";
    default:
      return type ? WICKET_LABELS[type] : "out";
  }
}

/**
 * Build the batting + bowling lines of one innings from its saved balls.
 * Works even for a partial innings (live match in progress).
 */
export function scorecardForInnings(params: {
  inningsRow: InningsRow;
  balls: BallRow[];
  players: MatchPlayerOption[];
}): InningsCard {
  const { inningsRow, players } = params;
  const balls = [...params.balls].sort((a, b) => a.ball_seq - b.ball_seq);
  const playerMap = new Map(players.map((p) => [p.mpId, p]));

  // Batting order: openers first, then everyone else in the order they first
  // appear on a delivery. Only players of the batting side are listed.
  const order: string[] = [];
  const seen = new Set<string>();
  function addBatter(mpId: string | null, team: Side | undefined) {
    if (!mpId || seen.has(mpId)) return;
    if (team !== undefined && team !== inningsRow.batting_team) return;
    if (!playerMap.has(mpId)) return;
    seen.add(mpId);
    order.push(mpId);
  }
  addBatter(inningsRow.opener_striker_mp_id, undefined);
  addBatter(inningsRow.opener_non_striker_mp_id, undefined);
  for (const ball of balls) {
    addBatter(ball.batter_mp_id, undefined);
    addBatter(ball.non_striker_mp_id, undefined);
  }

  const bat = new Map<
    string,
    { runs: number; balls: number; fours: number; sixes: number; dismissal: string | null }
  >();
  for (const mpId of order) {
    bat.set(mpId, { runs: 0, balls: 0, fours: 0, sixes: 0, dismissal: null });
  }

  const bowl = new Map<string, { balls: number; runs: number; wickets: number }>();
  let extras = 0;
  let total = 0;
  let wickets = 0;
  let legalBalls = 0;

  for (const ball of balls) {
    extras += ball.extra_runs;
    total += ball.runs + ball.extra_runs;

    const batter = ball.batter_mp_id ? bat.get(ball.batter_mp_id) : undefined;
    if (batter) {
      batter.runs += ball.runs;
      if (ball.extra_type !== "wide") batter.balls += 1;
      if (ball.extra_type === "none" || ball.extra_type === "no_ball") {
        if (ball.runs === 4) batter.fours += 1;
        if (ball.runs === 6) batter.sixes += 1;
      }
    }

    if (ball.bowler_mp_id) {
      const line = bowl.get(ball.bowler_mp_id) ?? { balls: 0, runs: 0, wickets: 0 };
      if (ball.is_legal_ball) {
        line.balls += 1;
        legalBalls += 1;
      }
      // Byes / leg byes are not charged to the bowler.
      const charged = ball.extra_type === "bye" || ball.extra_type === "leg_bye" ? 0 : ball.extra_runs;
      line.runs += ball.runs + charged;
      if (
        ball.is_wicket &&
        ball.wicket_type &&
        ball.wicket_type !== "run_out" &&
        ball.wicket_type !== "rule_out" &&
        ball.wicket_type !== "retired_hurt"
      ) {
        line.wickets += 1;
      }
      bowl.set(ball.bowler_mp_id, line);
    }

    if (ball.is_wicket) {
      wickets += 1;
      if (ball.out_batter_mp_id) {
        const outLine = bat.get(ball.out_batter_mp_id);
        if (outLine) outLine.dismissal = dismissalText(ball, playerMap);
      }
    }
  }

  const batting: BattingLine[] = order.map((mpId) => {
    const line = bat.get(mpId)!;
    return {
      mpId,
      name: nameOf(playerMap, mpId),
      runs: line.runs,
      balls: line.balls,
      fours: line.fours,
      sixes: line.sixes,
      strikeRate: line.balls > 0 ? (line.runs / line.balls) * 100 : null,
      dismissal: line.dismissal ?? "not out",
      notOut: line.dismissal === null,
    };
  });

  const bowling: BowlingLine[] = Array.from(bowl.entries()).map(([mpId, line]) => ({
    mpId,
    name: nameOf(playerMap, mpId),
    balls: line.balls,
    runs: line.runs,
    wickets: line.wickets,
    economy: line.balls > 0 ? line.runs / (line.balls / 6) : null,
  }));

  return {
    battingTeam: inningsRow.batting_team,
    batting,
    bowling,
    extras,
    total,
    wickets,
    legalBalls,
  };
}

/** "12/3 (2.4 ov)" — small helper shared by viewer screens. */
export function formatScore(card: {
  total: number;
  wickets: number;
  legalBalls: number;
}): string {
  return `${card.total}/${card.wickets} (${formatOvers(card.legalBalls)} ov)`;
}
