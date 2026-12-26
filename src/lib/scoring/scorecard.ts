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
  /** Legal balls bowled (wides and no-balls excluded). */
  balls: number;
  /** Every ball bowled, including wides and no-balls. */
  totalBalls: number;
  runs: number;
  wickets: number;
  economy: number | null;
}

/** One delivery as a chip in the over-by-over history. */
export interface OverChip {
  /** "0", "4", "W", "wd", "wd+2", "nb+4", "1b", "2lb" … */
  label: string;
  legal: boolean;
  wicket: boolean;
  runs: number;
  description: string;
}

/** One over of an innings: who bowled it, every ball, and the totals. */
export interface OverSummary {
  /** Over number as people count it (1, 2, 3 …). */
  overNo: number;
  bowlerMpId: string | null;
  bowlerName: string;
  chips: OverChip[];
  runs: number;
  wickets: number;
  /** Legal balls in this over (out of 6 when complete). */
  legalBalls: number;
  /** Every delivery in this over, including wides and no-balls. */
  totalBalls: number;
}

export interface InningsCard {
  battingTeam: Side;
  batting: BattingLine[];
  bowling: BowlingLine[];
  /** Over-by-over history: who bowled each over and what happened in it. */
  overs: OverSummary[];
  extras: number;
  total: number;
  wickets: number;
  legalBalls: number;
  /** Every delivery bowled in the innings, including wides and no-balls. */
  totalBalls: number;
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

/** Short chip text, matching the live "This over" strip in the scoring engine. */
function chipLabel(ball: BallRow, penalty: number): string {
  if (ball.is_wicket) {
    if (ball.wicket_type === "run_out") return "R";
    if (ball.wicket_type === "rule_out") return "RO";
    return "W";
  }
  switch (ball.extra_type) {
    case "wide": {
      const added = ball.extra_runs - penalty;
      return added > 0 ? `wd+${added}` : "wd";
    }
    case "no_ball": {
      const added = ball.runs + (ball.extra_runs - penalty);
      return added > 0 ? `nb+${added}` : "nb";
    }
    case "bye":
      return `${ball.extra_runs}b`;
    case "leg_bye":
      return `${ball.extra_runs}lb`;
    default:
      return String(ball.runs);
  }
}

/** Plain-language description of one delivery (screen readers and tooltips). */
function chipDescription(ball: BallRow): string {
  const parts: string[] = [];
  const runs = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  if (ball.extra_type === "wide") {
    parts.push(`wide (${runs(ball.extra_runs, "run")})`);
  } else if (ball.extra_type === "no_ball") {
    parts.push(`no-ball (${runs(ball.extra_runs, "extra run")})`);
    if (ball.runs > 0) parts.push(`${ball.runs} off the bat`);
  } else if (ball.extra_type === "bye") {
    parts.push(runs(ball.extra_runs, "bye"));
  } else if (ball.extra_type === "leg_bye") {
    parts.push(runs(ball.extra_runs, "leg-bye"));
  } else {
    parts.push(ball.runs === 0 ? "dot ball" : runs(ball.runs, "run"));
  }
  if (ball.is_wicket && ball.wicket_type) {
    const nonStrikerOut =
      ball.wicket_type === "run_out" &&
      ball.out_batter_mp_id !== null &&
      ball.out_batter_mp_id === ball.non_striker_mp_id;
    parts.push(nonStrikerOut ? "run out (non-striker)" : WICKET_LABELS[ball.wicket_type]);
  }
  return parts.join(", ");
}

/**
 * Build the batting + bowling lines of one innings from its saved balls.
 * Works even for a partial innings (live match in progress).
 */
export function scorecardForInnings(params: {
  inningsRow: InningsRow;
  balls: BallRow[];
  players: MatchPlayerOption[];
  /** Match rule: does a wide / no-ball carry an automatic 1-run penalty? */
  wideRuns?: boolean;
}): InningsCard {
  const { inningsRow, players } = params;
  const wideRuns = params.wideRuns !== false;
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

  const bowl = new Map<string, { balls: number; totalBalls: number; runs: number; wickets: number }>();
  const overMap = new Map<
    number,
    {
      chips: OverChip[];
      runs: number;
      wickets: number;
      legalBalls: number;
      totalBalls: number;
      bowlerMpId: string | null;
    }
  >();
  let extras = 0;
  let total = 0;
  let wickets = 0;
  let legalBalls = 0;
  let totalBalls = 0;

  for (const ball of balls) {
    extras += ball.extra_runs;
    total += ball.runs + ball.extra_runs;
    totalBalls += 1;

    // Over-by-over history: every delivery is listed under its over, so
    // consecutive wides / no-balls all show up (nothing replaces anything).
    const penalty =
      wideRuns && (ball.extra_type === "wide" || ball.extra_type === "no_ball") ? 1 : 0;
    const over = overMap.get(ball.over_no) ?? {
      chips: [],
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      totalBalls: 0,
      bowlerMpId: null,
    };
    over.chips.push({
      label: chipLabel(ball, penalty),
      legal: ball.is_legal_ball,
      wicket: ball.is_wicket,
      runs: ball.runs + ball.extra_runs,
      description: chipDescription(ball),
    });
    over.runs += ball.runs + ball.extra_runs;
    over.totalBalls += 1;
    if (ball.is_legal_ball) over.legalBalls += 1;
    if (ball.is_wicket) over.wickets += 1;
    if (ball.bowler_mp_id) over.bowlerMpId = ball.bowler_mp_id;
    overMap.set(ball.over_no, over);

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
      const line = bowl.get(ball.bowler_mp_id) ?? {
        balls: 0,
        totalBalls: 0,
        runs: 0,
        wickets: 0,
      };
      line.totalBalls += 1;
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
    totalBalls: line.totalBalls,
    runs: line.runs,
    wickets: line.wickets,
    economy: line.balls > 0 ? line.runs / (line.balls / 6) : null,
  }));

  const overs: OverSummary[] = Array.from(overMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([overNo, over]) => ({
      overNo: overNo + 1,
      bowlerMpId: over.bowlerMpId,
      bowlerName: over.bowlerMpId ? nameOf(playerMap, over.bowlerMpId) : "Unknown",
      chips: over.chips,
      runs: over.runs,
      wickets: over.wickets,
      legalBalls: over.legalBalls,
      totalBalls: over.totalBalls,
    }));

  return {
    battingTeam: inningsRow.batting_team,
    batting,
    bowling,
    overs,
    extras,
    total,
    wickets,
    legalBalls,
    totalBalls,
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
