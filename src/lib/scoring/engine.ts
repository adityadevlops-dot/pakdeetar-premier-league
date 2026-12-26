/**
 * Pakdeetar Premier League — pure cricket scoring engine.
 *
 * No React, no network, no database: just functions from (state, ball) to the
 * next state. The live scoring screen and the unit tests both use this file,
 * and Undo simply replays the remaining ball records from the openers.
 *
 * Conventions
 * ───────────
 * • `runs` are runs scored off the bat. They are 0 on a wide, bye or leg-bye.
 * • `extraRuns` are ALL extras on the delivery, including the automatic
 *   penalty run for a wide / no-ball when "Runs for wide and no-ball" is on.
 *   Team runs on a delivery = runs + extraRuns.
 * • The automatic wide / no-ball penalty is NOT a run the batters ran, so it
 *   never changes strike. Strike rotates on odd runs actually run or scored
 *   off the bat (this also covers byes and leg-byes).
 * • A wicket delivery carries no runs in this version.
 */

export type ExtraType = "none" | "wide" | "no_ball" | "bye" | "leg_bye";
export type WicketType =
  | "bowled"
  | "caught"
  | "run_out"
  | "stumped"
  | "lbw"
  | "hit_wicket"
  | "rule_out"
  | "retired_hurt";
export type OutBatter = "striker" | "non_striker";
export type InningsEndReason = "all_out" | "overs" | "target";
export type InningsNumber = 1 | 2;

export const BALLS_PER_OVER = 6;

export interface InningsRules {
  /** Overs per side. */
  overs: number;
  /** Batters in the batting side (players per side). */
  teamSize: number;
  /** Village rule: the last batter may bat alone (all out at the last wicket). */
  lastManBats: boolean;
  /** When false, LBW cannot be given. */
  lbwAllowed: boolean;
  /** When false, a wide / no-ball adds no automatic run (the ball is still re-bowled). */
  wideRuns: boolean;
  /** When true, the ball after a no-ball is a free hit (only a run out can dismiss). */
  freeHit: boolean;
  /** When true, the bowler who just bowled cannot bowl the next over. */
  sameBowlerConsecutive: boolean;
  /** Maximum overs per bowler, or null for no limit. */
  maxOversPerBowler: number | null;
}

export interface BallWicket {
  type: WicketType;
  /** Which batter is out. Only a run out can dismiss the non-striker. */
  outBatter: OutBatter;
  /** Fielder who took the catch / made the run out / stumped, if any. */
  fielderId?: string | null;
}

export interface BallEvent {
  /** Optional stable id (the database ball id). */
  id?: string;
  /** Striker facing this delivery. */
  batterId: string;
  /** Partner at the other end, or null when the last batter is batting alone. */
  nonStrikerId: string | null;
  bowlerId: string;
  /** Runs off the bat (0 on a wide, bye or leg-bye). */
  runs: number;
  extraType: ExtraType;
  /** All extras on the delivery, including any automatic wide / no-ball run. */
  extraRuns: number;
  wicket?: BallWicket | null;
}

/** One delivery as shown in the "this over" strip. */
export interface OverBall {
  id: string;
  /** What to print on the ball chip: "0", "4", "W", "wd+2", "nb+4", "1b", "2lb". */
  label: string;
  runs: number;
  legal: boolean;
  wicket: boolean;
  /** Short text for screen readers and the over history. */
  description: string;
}

export interface InningsState {
  /** Batter on strike for the next ball. Null means a new batter must be chosen. */
  strikerId: string | null;
  /** Partner for the next ball. Null can mean "choose a batter" or "last man alone". */
  nonStrikerId: string | null;
  /** Bowler for the next ball. Null means the previous over finished. */
  bowlerId: string | null;
  /** True when the last batter is batting alone (last-man-bats rule). */
  loneBatter: boolean;

  runs: number;
  wickets: number;
  batRuns: number;
  extras: number;
  /** Legal deliveries bowled in the innings. */
  legalBalls: number;
  /** Legal balls bowled in the current over (0–5). */
  ballInOver: number;

  /** Deliveries of the current over (or of the over that just finished). */
  thisOver: OverBall[];
  /** Ball id of the latest delivery, if any. */
  lastBallId: string | null;

  /** Runs needed to win (second innings), otherwise null. */
  target: number | null;
  /** True when the next delivery is a free hit. */
  freeHitActive: boolean;
  /** Players already dismissed in this innings. */
  dismissedIds: string[];
  endReason: InningsEndReason | null;
}

export interface ReplayOptions {
  /** Target for the second innings; ignored for a first innings. */
  target?: number | null;
}

/** A rule or score entry that is not allowed. The message is safe to show to players. */
export class ScoringError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScoringError";
  }
}

/** Runs the automatic penalty adds on this delivery under the match rules. */
export function autoPenalty(extraType: ExtraType, rules: Pick<InningsRules, "wideRuns">): number {
  return (extraType === "wide" || extraType === "no_ball") && rules.wideRuns ? 1 : 0;
}

/** True for deliveries that are bowled again (wide and no-ball). */
export function isIllegalDelivery(extraType: ExtraType): boolean {
  return extraType === "wide" || extraType === "no_ball";
}

/** Total team runs on a delivery. */
export function totalRunsOf(ball: BallEvent): number {
  return ball.runs + ball.extraRuns;
}

/**
 * Runs that change strike when odd: bat runs plus extras actually run or
 * scored, leaving out the automatic wide / no-ball penalty.
 */
export function strikeRunsOf(ball: BallEvent, rules: Pick<InningsRules, "wideRuns">): number {
  return ball.runs + ball.extraRuns - autoPenalty(ball.extraType, rules);
}

/** Wickets at which the innings is all out. */
export function allOutAt(rules: Pick<InningsRules, "teamSize" | "lastManBats">): number {
  return rules.lastManBats ? rules.teamSize : rules.teamSize - 1;
}

/** Score written as cricket overs, e.g. 13 legal balls → "2.1". */
export function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / BALLS_PER_OVER)}.${legalBalls % BALLS_PER_OVER}`;
}

/** True when the next delivery needs a new batter. */
export function needsBatter(state: InningsState): boolean {
  return (
    state.endReason === null &&
    !state.loneBatter &&
    (state.strikerId === null || state.nonStrikerId === null)
  );
}

/** True when the next delivery needs a new bowler (an over just finished). */
export function needsBowler(state: InningsState): boolean {
  return state.endReason === null && state.bowlerId === null;
}

/** True when the next delivery can be recorded right now. */
export function isReadyForBall(state: InningsState): boolean {
  return (
    state.endReason === null &&
    state.strikerId !== null &&
    state.bowlerId !== null &&
    (state.nonStrikerId !== null || state.loneBatter)
  );
}

/** Start of an innings with both openers and the opening bowler already chosen. */
export function createInningsState(
  strikerId: string,
  nonStrikerId: string,
  bowlerId: string,
  target: number | null = null
): InningsState {
  if (!strikerId || !nonStrikerId || !bowlerId) {
    throw new ScoringError("Choose both batters and the bowler.");
  }
  if (strikerId === nonStrikerId) {
    throw new ScoringError("The two batters must be different players.");
  }
  return {
    strikerId,
    nonStrikerId,
    bowlerId,
    loneBatter: false,
    runs: 0,
    wickets: 0,
    batRuns: 0,
    extras: 0,
    legalBalls: 0,
    ballInOver: 0,
    thisOver: [],
    lastBallId: null,
    target,
    freeHitActive: false,
    dismissedIds: [],
    endReason: null,
  };
}

/**
 * Put a newly chosen batter into whichever slot is waiting (striker or
 * non-striker). Used after a wicket.
 */
export function withNextBatter(state: InningsState, batterId: string): InningsState {
  if (state.endReason !== null) throw new ScoringError("The innings is already over.");
  if (state.loneBatter) throw new ScoringError("The last batter is already batting alone.");
  if (!needsBatter(state)) throw new ScoringError("Both batters are already in.");
  if (state.dismissedIds.includes(batterId)) {
    throw new ScoringError("That batter is already out.");
  }
  const other = state.strikerId ?? state.nonStrikerId;
  if (other === batterId) throw new ScoringError("That batter is already at the crease.");

  if (state.strikerId === null) {
    return { ...state, strikerId: batterId };
  }
  return { ...state, nonStrikerId: batterId };
}

/** Put the next bowler in place after an over ends. */
export function withNextBowler(state: InningsState, bowlerId: string): InningsState {
  if (state.endReason !== null) throw new ScoringError("The innings is already over.");
  if (!needsBowler(state)) throw new ScoringError("A bowler is already set for the next ball.");
  return { ...state, bowlerId };
}

/** Short chip label for the over strip. */
function chipFor(ball: BallEvent, penalty: number): string {
  if (ball.wicket) {
    if (ball.wicket.type === "run_out") return "R";
    if (ball.wicket.type === "rule_out") return "RO";
    return "W";
  }
  switch (ball.extraType) {
    case "wide": {
      const added = ball.extraRuns - penalty;
      return added > 0 ? `wd+${added}` : "wd";
    }
    case "no_ball": {
      // Bat runs plus any extra runs run, on top of the no-ball penalty.
      const added = ball.runs + (ball.extraRuns - penalty);
      return added > 0 ? `nb+${added}` : "nb";
    }
    case "bye":
      return `${ball.extraRuns}b`;
    case "leg_bye":
      return `${ball.extraRuns}lb`;
    default:
      return String(ball.runs);
  }
}

/** Human sentence describing a delivery (used in the over-by-over history). */
export function describeBall(ball: BallEvent): string {
  const parts: string[] = [];
  if (ball.extraType === "wide") {
    parts.push(`wide (${ball.extraRuns} run${ball.extraRuns === 1 ? "" : "s"})`);
  } else if (ball.extraType === "no_ball") {
    parts.push(`no-ball (${ball.extraRuns} extra run${ball.extraRuns === 1 ? "" : "s"})`);
    if (ball.runs > 0) parts.push(`${ball.runs} off the bat`);
  } else if (ball.extraType === "bye") {
    parts.push(`${ball.extraRuns} bye${ball.extraRuns === 1 ? "" : "s"}`);
  } else if (ball.extraType === "leg_bye") {
    parts.push(`${ball.extraRuns} leg-bye${ball.extraRuns === 1 ? "" : "s"}`);
  } else {
    parts.push(
      ball.runs === 0
        ? "dot ball"
        : `${ball.runs} run${ball.runs === 1 ? "" : "s"}`
    );
  }
  if (ball.wicket) {
    const type = WICKET_LABELS[ball.wicket.type];
    parts.push(
      ball.wicket.outBatter === "non_striker"
        ? `run out (non-striker)`
        : type
    );
  }
  return parts.join(", ");
}

export const WICKET_LABELS: Record<WicketType, string> = {
  bowled: "Bowled",
  caught: "Caught",
  run_out: "Run out",
  stumped: "Stumped",
  lbw: "LBW",
  hit_wicket: "Hit wicket",
  rule_out: "Rule out",
  retired_hurt: "Retired",
};

export const EXTRA_LABELS: Record<ExtraType, string> = {
  none: "Normal ball",
  wide: "Wide",
  no_ball: "No ball",
  bye: "Byes",
  leg_bye: "Leg byes",
};

/** Wicket types allowed for a delivery under the current rules and state. */
export function allowedWicketTypes(
  rules: Pick<InningsRules, "lbwAllowed">,
  state: Pick<InningsState, "freeHitActive" | "nonStrikerId" | "loneBatter">
): WicketType[] {
  const all: WicketType[] = [
    "bowled",
    "caught",
    "run_out",
    "stumped",
    "lbw",
    "hit_wicket",
    "rule_out",
    "retired_hurt",
  ];
  return all.filter((type) => {
    if (type === "lbw" && !rules.lbwAllowed) return false;
    if (state.freeHitActive && type !== "run_out") return false;
    return true;
  });
}

/** Wicket types that need a fielder from the bowling side. */
export function needsFielder(type: WicketType): boolean {
  return type === "caught" || type === "run_out" || type === "stumped";
}

/** True when this wicket type can dismiss the non-striker (only run out). */
export function canDismissNonStriker(type: WicketType): boolean {
  return type === "run_out";
}

function requireWholeNumber(value: number, label: string, min = 0): void {
  if (!Number.isInteger(value) || value < min) {
    throw new ScoringError(`${label} must be a whole number of ${min} or more.`);
  }
}

export interface ValidationOptions {
  /**
   * Village cricket is underarm and has no six: a new delivery can have at
   * most 4 runs off the bat. Saved deliveries from older matches may still
   * contain a 6, so replaying history may allow it.
   */
  allowOldSix?: boolean;
}

/** Check one delivery against the state and the village rules. */
export function validateBall(
  state: InningsState,
  rules: InningsRules,
  ball: BallEvent,
  options: ValidationOptions = {}
): void {
  if (state.endReason !== null) {
    throw new ScoringError("The innings is already over.");
  }
  if (state.strikerId === null || state.bowlerId === null) {
    throw new ScoringError(
      state.bowlerId === null
        ? "Choose the bowler for the next over first."
        : "Choose the next batter first."
    );
  }
  if (!state.loneBatter && state.nonStrikerId === null) {
    throw new ScoringError("Choose the next batter first.");
  }
  if (ball.batterId !== state.strikerId) {
    throw new ScoringError("The striker does not match the score.");
  }
  if (ball.bowlerId !== state.bowlerId) {
    throw new ScoringError("The bowler does not match the score.");
  }
  if (ball.nonStrikerId !== state.nonStrikerId) {
    throw new ScoringError("The non-striker does not match the score.");
  }

  requireWholeNumber(ball.runs, "Runs off the bat");
  requireWholeNumber(ball.extraRuns, "Extra runs");
  const maxBatRuns = options.allowOldSix ? 6 : 4;
  if (ball.runs > maxBatRuns) {
    throw new ScoringError(`Runs off the bat can be at most ${maxBatRuns}.`);
  }

  const penalty = autoPenalty(ball.extraType, rules);
  switch (ball.extraType) {
    case "none":
      if (ball.extraRuns !== 0) throw new ScoringError("A normal ball cannot have extra runs.");
      break;
    case "wide":
      if (ball.runs !== 0) throw new ScoringError("A wide cannot have runs off the bat.");
      if (ball.extraRuns < penalty) {
        throw new ScoringError("A wide must include its one-run penalty.");
      }
      break;
    case "no_ball":
      if (ball.extraRuns < penalty) {
        throw new ScoringError("A no-ball must include its one-run penalty.");
      }
      break;
    case "bye":
    case "leg_bye":
      if (ball.runs !== 0) throw new ScoringError("Byes and leg-byes cannot have runs off the bat.");
      if (ball.extraRuns < 1) throw new ScoringError("Choose how many runs were run.");
      break;
  }

  if (ball.wicket) {
    const wicket = ball.wicket;
    if (totalRunsOf(ball) !== 0) {
      throw new ScoringError("A wicket ball cannot also have runs.");
    }
    if (wicket.type === "lbw" && !rules.lbwAllowed) {
      throw new ScoringError("LBW is switched off for this match.");
    }
    if (state.freeHitActive && wicket.type !== "run_out") {
      throw new ScoringError("On a free hit, a batter can only be run out.");
    }
    if (wicket.outBatter === "non_striker") {
      if (wicket.type !== "run_out") {
        throw new ScoringError("Only a run out can dismiss the non-striker.");
      }
      if (state.nonStrikerId === null) {
        throw new ScoringError("There is no non-striker to run out.");
      }
    }
  }
}

/**
 * Apply one delivery. Throws ScoringError if the ball is not valid for the
 * current state and rules. Never mutates the previous state.
 */
export function applyBall(
  prev: InningsState,
  rules: InningsRules,
  ball: BallEvent,
  options: ValidationOptions = {}
): InningsState {
  validateBall(prev, rules, ball, options);

  const illegal = isIllegalDelivery(ball.extraType);
  const legal = !illegal;
  const penalty = autoPenalty(ball.extraType, rules);
  const total = totalRunsOf(ball);
  const running = strikeRunsOf(ball, rules);

  const wasLone = prev.loneBatter || prev.nonStrikerId === null;
  let striker = prev.strikerId;
  let nonStriker = prev.nonStrikerId;

  // 1. Strike rotates on odd runs the batters ran / scored off the bat.
  //    A lone batter always keeps the strike.
  if (!ball.wicket && running % 2 === 1 && !wasLone) {
    [striker, nonStriker] = [nonStriker, striker];
  }

  // 2. Legal-ball count and end of over.
  const legalBalls = prev.legalBalls + (legal ? 1 : 0);
  const completedOver = legal && prev.ballInOver + 1 === BALLS_PER_OVER;
  const ballInOver = legal
    ? completedOver
      ? 0
      : prev.ballInOver + 1
    : prev.ballInOver;

  // 3. Wicket: remove the out batter from their end.
  let wickets = prev.wickets;
  let dismissedIds = prev.dismissedIds;
  if (ball.wicket) {
    const outId =
      ball.wicket.outBatter === "striker" ? prev.strikerId : prev.nonStrikerId;
    if (outId) dismissedIds = [...prev.dismissedIds, outId];
    wickets += 1;
    if (ball.wicket.outBatter === "striker") striker = null;
    else nonStriker = null;
  }

  // 4. End of over: batters change ends. If a batter was out on the last ball
  //    of the over, the empty slot crosses over too, so the new batter knows
  //    which end to take. A lone batter does not swap.
  if (completedOver && !wasLone) {
    [striker, nonStriker] = [nonStriker, striker];
  }

  // 5. Innings end: target reached, all out, or overs finished.
  const runs = prev.runs + total;
  const targetReached = prev.target !== null && runs >= prev.target;
  // A wicket that leaves nobody at the crease ends the innings too. That can
  // only differ from allOutAt when the squad grew after the innings was saved.
  const nobodyLeft = Boolean(ball.wicket) && striker === null && nonStriker === null;
  const allOut = wickets >= allOutAt(rules) || nobodyLeft;
  const oversDone = legalBalls >= rules.overs * BALLS_PER_OVER;
  const endReason: InningsEndReason | null = targetReached
    ? "target"
    : allOut
      ? "all_out"
      : oversDone
        ? "overs"
        : null;

  // 6. Decide the next-batter situation.
  let loneBatter = prev.loneBatter;
  if (endReason === null && ball.wicket) {
    const battersLeft = rules.teamSize - wickets;
    if (battersLeft === 1) {
      // Village rule: the last batter bats alone and always keeps strike.
      loneBatter = true;
      if (striker === null) {
        striker = nonStriker;
        nonStriker = null;
      } else {
        nonStriker = null;
      }
    }
  }

  // 7. Next bowler: the same bowler continues unless the over or innings ended.
  const nextBowler = endReason !== null || completedOver ? null : prev.bowlerId;

  // 8. Free hit: the ball after a no-ball, carrying over illegal deliveries.
  const nextFreeHit =
    rules.freeHit &&
    (ball.extraType === "no_ball" || (prev.freeHitActive && illegal));

  // A new over starts only after the previous one had its 6 legal balls.
  // Wides and no-balls do not end an over (ballInOver stays 0), so they must
  // be appended to the same over instead of wiping the chips already shown.
  const freshOver = prev.thisOver.filter((chip) => chip.legal).length >= BALLS_PER_OVER;
  const chip: OverBall = {
    id: ball.id ?? `${prev.legalBalls}-${prev.thisOver.length}-${total}-${ball.wicket ? "w" : "n"}`,
    label: chipFor(ball, penalty),
    runs: total,
    legal,
    wicket: Boolean(ball.wicket),
    description: describeBall(ball),
  };

  return {
    strikerId: striker,
    nonStrikerId: nonStriker,
    bowlerId: nextBowler,
    loneBatter,
    runs,
    wickets,
    batRuns: prev.batRuns + ball.runs,
    extras: prev.extras + ball.extraRuns,
    legalBalls,
    ballInOver,
    thisOver: freshOver ? [chip] : [...prev.thisOver, chip],
    lastBallId: ball.id ?? prev.lastBallId,
    target: prev.target,
    freeHitActive: nextFreeHit,
    dismissedIds,
    endReason,
  };
}

/**
 * Rebuild the whole innings from the openers and the saved ball records.
 * Undo = remove the last record and call this again.
 */
export function replayInnings(
  rules: InningsRules,
  openers: { strikerId: string; nonStrikerId: string; bowlerId: string },
  balls: BallEvent[],
  options: ReplayOptions = {}
): InningsState {
  let state = createInningsState(
    openers.strikerId,
    openers.nonStrikerId,
    openers.bowlerId,
    options.target ?? null
  );

  for (let i = 0; i < balls.length; i += 1) {
    const ball = balls[i];
    const nextBatter = ball.batterId;
    const nextPartner = ball.nonStrikerId;

    // After a wicket the next ball's striker / partner tells us who came in.
    if (needsBatter(state)) {
      const wantStriker = state.strikerId === null;
      // The saved delivery itself says who was batting. A delivery with no
      // non-striker means the last batter was batting alone at the time (the
      // squad may have grown since), so rebuild that lone-batter state.
      const lone =
        nextPartner === null &&
        (wantStriker
          ? nextBatter === state.nonStrikerId
          : nextBatter === state.strikerId);
      if (lone) {
        state = { ...state, strikerId: nextBatter, nonStrikerId: null, loneBatter: true };
      } else if (wantStriker) {
        state = withNextBatter(state, nextBatter);
      } else {
        state = withNextBatter(state, nextPartner ?? nextBatter);
      }
    }

    // A new over needs a bowler; the next ball's bowler is that choice.
    if (needsBowler(state)) {
      state = withNextBowler(state, ball.bowlerId);
    }

    if (state.strikerId !== ball.batterId || state.nonStrikerId !== ball.nonStrikerId) {
      throw new ScoringError(
        `The saved ball records do not add up at delivery ${i + 1}.`
      );
    }

    state = applyBall(state, rules, ball, { allowOldSix: true });
  }

  return state;
}

/**
 * Fill in the players a user has chosen since the last delivery (the next
 * batter after a wicket and/or the next bowler after an over). `pending` is
 * the saved "current players" row. Slots that replay already knows are kept
 * as replay says.
 */
export function resumeInnings(
  state: InningsState,
  pending: {
    strikerId?: string | null;
    nonStrikerId?: string | null;
    bowlerId?: string | null;
  }
): InningsState {
  let next = state;
  if (next.endReason !== null) return next;

  if (needsBatter(next)) {
    const waitingForStriker = next.strikerId === null;
    const pick = waitingForStriker ? pending.strikerId ?? null : pending.nonStrikerId ?? null;
    if (pick) {
      try {
        next = withNextBatter(next, pick);
      } catch (err) {
        // A stale saved pick (already out, or already at the crease) is
        // ignored so the scorer can simply choose again.
        if (!(err instanceof ScoringError)) throw err;
      }
    }
  }

  if (needsBowler(next) && pending.bowlerId) {
    try {
      next = withNextBowler(next, pending.bowlerId);
    } catch (err) {
      if (!(err instanceof ScoringError)) throw err;
    }
  }

  return next;
}

/** Runs still needed in the second innings (0 when none are needed). */
export function runsNeeded(state: InningsState): number | null {
  if (state.target === null) return null;
  return Math.max(0, state.target - state.runs);
}

/** Balls left in the innings under the overs limit. */
export function ballsLeft(
  state: Pick<InningsRules, "overs">,
  current: Pick<InningsState, "legalBalls">
): number {
  return Math.max(0, state.overs * BALLS_PER_OVER - current.legalBalls);
}

/** Current run rate (runs per over), or 0 before any legal ball. */
export function runRate(state: Pick<InningsState, "runs" | "legalBalls">): number {
  if (state.legalBalls === 0) return 0;
  return (state.runs * BALLS_PER_OVER) / state.legalBalls;
}

/**
 * Runs per over the chasing side needs from the balls left.
 * null when this isn't a chase, the target is already reached, or no balls remain.
 */
export function requiredRunRate(
  state: InningsState,
  rules: Pick<InningsRules, "overs">
): number | null {
  const need = runsNeeded(state);
  if (need === null || need <= 0) return null;
  const left = ballsLeft(rules, state);
  if (left <= 0) return null;
  return (need * BALLS_PER_OVER) / left;
}

/** Result of a completed match derived from the two innings totals. */
export interface MatchResult {
  outcome: "team_a_won" | "team_b_won" | "tie";
  battingTeam: "A" | "B";
  firstInningsRuns: number;
  secondInningsRuns: number;
  firstInningsWickets: number;
  secondInningsWickets: number;
  /** Wickets the winner had in hand (when the chasing side wins), otherwise null. */
  wicketsLeft: number | null;
  /** Runs the winner won by (when the side batting first wins), otherwise null. */
  runsMargin: number | null;
}

/**
 * Work out the winner once the second innings is over.
 * Team A / Team B are the match sides, not the batting order.
 */
export function matchResult(params: {
  firstBattingTeam: "A" | "B";
  first: Pick<InningsState, "runs" | "wickets">;
  second: Pick<InningsState, "runs" | "wickets">;
  /** Batters in the chasing side, for "wickets left". */
  chasingTeamSize: number;
  /** All-out wicket count for the chasing side under the match rules. */
  chasingAllOutAt: number;
}): MatchResult {
  const { firstBattingTeam, first, second, chasingAllOutAt } = params;
  const secondBattingTeam = firstBattingTeam === "A" ? "B" : "A";

  if (second.runs > first.runs) {
    const outcome = secondBattingTeam === "A" ? "team_a_won" : "team_b_won";
    // Wickets in hand = wickets still standing when the target was reached.
    // If the chase finished all out (for example on the winning run) it is 0.
    const wicketsLeft = Math.max(0, chasingAllOutAt - second.wickets);
    return {
      outcome,
      battingTeam: secondBattingTeam,
      firstInningsRuns: first.runs,
      secondInningsRuns: second.runs,
      firstInningsWickets: first.wickets,
      secondInningsWickets: second.wickets,
      wicketsLeft,
      runsMargin: null,
    };
  }

  if (first.runs > second.runs) {
    const outcome = firstBattingTeam === "A" ? "team_a_won" : "team_b_won";
    return {
      outcome,
      battingTeam: firstBattingTeam,
      firstInningsRuns: first.runs,
      secondInningsRuns: second.runs,
      firstInningsWickets: first.wickets,
      secondInningsWickets: second.wickets,
      wicketsLeft: null,
      runsMargin: first.runs - second.runs,
    };
  }

  return {
    outcome: "tie",
    battingTeam: secondBattingTeam,
    firstInningsRuns: first.runs,
    secondInningsRuns: second.runs,
    firstInningsWickets: first.wickets,
    secondInningsWickets: second.wickets,
    wicketsLeft: null,
    runsMargin: null,
  };
}

/** Completed overs bowled by each bowler, from the saved deliveries. */
export function bowlerOverCounts(
  balls: Pick<BallEvent, "bowlerId" | "extraType">[]
): Record<string, number> {
  const legalByBowler: Record<string, number> = {};
  for (const ball of balls) {
    if (isIllegalDelivery(ball.extraType)) continue;
    legalByBowler[ball.bowlerId] = (legalByBowler[ball.bowlerId] ?? 0) + 1;
  }
  const overs: Record<string, number> = {};
  for (const [bowlerId, count] of Object.entries(legalByBowler)) {
    overs[bowlerId] = Math.floor(count / BALLS_PER_OVER);
  }
  return overs;
}

/**
 * Bowlers who may bowl the next over, in the order given. Applies the
 * consecutive-over switch and the maximum-overs-per-bowler switch.
 * `previousOverBowlerId` is the bowler who just finished the over.
 */
export function selectableBowlers(params: {
  bowlers: string[];
  balls: Pick<BallEvent, "bowlerId" | "extraType">[];
  previousOverBowlerId: string | null;
  sameBowlerConsecutive: boolean;
  maxOversPerBowler: number | null;
}): string[] {
  const overs = bowlerOverCounts(params.balls);
  return params.bowlers.filter((bowlerId) => {
    if (params.sameBowlerConsecutive && bowlerId === params.previousOverBowlerId) {
      return false;
    }
    if (
      params.maxOversPerBowler !== null &&
      (overs[bowlerId] ?? 0) >= params.maxOversPerBowler
    ) {
      return false;
    }
    return true;
  });
}

/** Which side bats first, from the saved toss. */
export function battingFirst(match: {
  toss_winner: "A" | "B" | null;
  toss_decision: "bat" | "bowl" | null;
}): "A" | "B" | null {
  if (!match.toss_winner || !match.toss_decision) return null;
  if (match.toss_decision === "bat") return match.toss_winner;
  return match.toss_winner === "A" ? "B" : "A";
}
