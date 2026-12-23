/**
 * Pure helpers behind the live scoring screen: turn one tap into the exact
 * database payload and the next innings state. Kept free of React so the
 * same logic can be unit-tested.
 */

import {
  applyBall,
  createInningsState,
  replayInnings,
  ScoringError,
  type BallEvent,
  type ExtraType,
  type InningsRules,
  type InningsState,
  type OutBatter,
  type WicketType,
} from "./engine.ts";

export interface NextTrio {
  striker_mp_id: string | null;
  non_striker_mp_id: string | null;
  bowler_mp_id: string | null;
}

export function trioOf(
  state: Pick<InningsState, "strikerId" | "nonStrikerId" | "bowlerId">
): NextTrio {
  return {
    striker_mp_id: state.strikerId,
    non_striker_mp_id: state.nonStrikerId,
    bowler_mp_id: state.bowlerId,
  };
}

/** What the scorer tapped, before the current players are attached. */
export interface BallInput {
  runs: number;
  extraType: ExtraType;
  extraRuns: number;
  wicket: {
    type: WicketType;
    outBatter: OutBatter;
    fielderId: string | null;
  } | null;
}

export type NextMatchStatus = "innings_1" | "break" | "innings_2" | "completed";

export interface RecordedBallPlan {
  /** Complete engine event for the players currently at the crease. */
  ball: BallEvent;
  /** Engine state right after this delivery (may be waiting for a batter / bowler). */
  nextState: InningsState;
  nextStatus: NextMatchStatus;
  /** The `p_ball` argument for record_match_ball. */
  payload: {
    id: string;
    ball_seq: number;
    batter_mp_id: string;
    non_striker_mp_id: string | null;
    bowler_mp_id: string;
    runs: number;
    extra_type: ExtraType;
    extra_runs: number;
    is_wicket: boolean;
    wicket_type: WicketType | null;
    fielder_mp_id: string | null;
    out_batter_mp_id: string | null;
  };
}

/**
 * Work out what one delivery does. Throws ScoringError when the delivery is
 * not allowed in the current situation (the message is safe to show).
 */
export function planBall(params: {
  rules: InningsRules;
  innings: 1 | 2;
  state: InningsState;
  ballSeq: number;
  ballId: string;
  input: BallInput;
}): RecordedBallPlan {
  const { rules, innings, state, ballSeq, ballId, input } = params;
  if (state.strikerId === null || state.bowlerId === null) {
    throw new ScoringError("Choose the next batter or bowler first.");
  }
  const batterId = state.strikerId;
  const nonStrikerId = state.nonStrikerId;
  const bowlerId = state.bowlerId;

  const ball: BallEvent = {
    id: ballId,
    batterId,
    nonStrikerId,
    bowlerId,
    runs: input.runs,
    extraType: input.extraType,
    extraRuns: input.extraRuns,
    wicket: input.wicket
      ? {
          type: input.wicket.type,
          outBatter: input.wicket.outBatter,
          fielderId: input.wicket.fielderId,
        }
      : null,
  };

  const nextState = applyBall(state, rules, ball);

  const nextStatus: NextMatchStatus =
    nextState.endReason === null
      ? innings === 1
        ? "innings_1"
        : "innings_2"
      : innings === 1
        ? "break"
        : "completed";

  const outBatterMpId = ball.wicket
    ? ball.wicket.outBatter === "striker"
      ? batterId
      : nonStrikerId
    : null;

  return {
    ball,
    nextState,
    nextStatus,
    payload: {
      id: ballId,
      ball_seq: ballSeq,
      batter_mp_id: batterId,
      non_striker_mp_id: nonStrikerId,
      bowler_mp_id: bowlerId,
      runs: ball.runs,
      extra_type: ball.extraType,
      extra_runs: ball.extraRuns,
      is_wicket: Boolean(ball.wicket),
      wicket_type: ball.wicket?.type ?? null,
      fielder_mp_id: ball.wicket?.fielderId ?? null,
      out_batter_mp_id: outBatterMpId,
    },
  };
}

/**
 * State to send back when undoing the latest delivery: rebuild the innings
 * from the deliveries that remain. The trio is whatever the engine says for
 * the next ball (empty slots mean the scorer picks again).
 */
export function stateForUndo(
  rules: InningsRules,
  openers: { strikerId: string; nonStrikerId: string; bowlerId: string },
  remainingEvents: BallEvent[],
  target: number | null
): InningsState {
  if (remainingEvents.length === 0) {
    return createInningsState(openers.strikerId, openers.nonStrikerId, openers.bowlerId, target);
  }
  return replayInnings(rules, openers, remainingEvents, { target });
}

/** Batters who can come in next: batting side, not out, not already at the crease. */
export function nextBatterCandidates(params: {
  battingTeamPlayerIds: string[];
  dismissedIds: string[];
  strikerId: string | null;
  nonStrikerId: string | null;
}): string[] {
  const atCrease = new Set(
    [params.strikerId, params.nonStrikerId].filter((id): id is string => Boolean(id))
  );
  const dismissed = new Set(params.dismissedIds);
  return params.battingTeamPlayerIds.filter((id) => !atCrease.has(id) && !dismissed.has(id));
}

/** Which empty end the next batter fills. */
export function waitingBatterSlot(
  state: Pick<InningsState, "strikerId" | "nonStrikerId" | "loneBatter">
): "striker" | "non_striker" | null {
  if (state.loneBatter) return null;
  if (state.strikerId === null) return "striker";
  if (state.nonStrikerId === null) return "non_striker";
  return null;
}
