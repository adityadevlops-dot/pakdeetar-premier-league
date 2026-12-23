// Unit tests for the live-screen helpers (PRD §10 step 3).
// Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { ScoringError, applyBall, createInningsState, needsBatter, needsBowler } from "./engine.ts";
import {
  nextBatterCandidates,
  planBall,
  stateForUndo,
  trioOf,
  waitingBatterSlot,
} from "./live.ts";

function rules(overrides = {}) {
  return {
    overs: 2,
    teamSize: 3,
    lastManBats: false,
    lbwAllowed: true,
    wideRuns: true,
    freeHit: false,
    sameBowlerConsecutive: true,
    maxOversPerBowler: null,
    ...overrides,
  };
}

function start(target = null) {
  return createInningsState("s1", "s2", "b1", target);
}

const plain = (runs) => ({ runs, extraType: "none", extraRuns: 0, wicket: null });

function plan(r, state, input, opts = {}) {
  return planBall({
    rules: r,
    innings: opts.innings ?? 1,
    state,
    ballSeq: opts.ballSeq ?? 1,
    ballId: opts.ballId ?? "ball-1",
    input,
  });
}

test("planBall builds the full record_match_ball payload for a normal ball", () => {
  const r = rules();
  const p = plan(r, start(), plain(1));
  assert.equal(p.nextStatus, "innings_1");
  assert.equal(p.nextState.runs, 1);
  assert.equal(p.ball.id, "ball-1");
  assert.deepEqual(p.payload, {
    id: "ball-1",
    ball_seq: 1,
    batter_mp_id: "s1",
    non_striker_mp_id: "s2",
    bowler_mp_id: "b1",
    runs: 1,
    extra_type: "none",
    extra_runs: 0,
    is_wicket: false,
    wicket_type: null,
    fielder_mp_id: null,
    out_batter_mp_id: null,
  });
  // Odd run: the next trio swaps the batters.
  assert.deepEqual(trioOf(p.nextState), {
    striker_mp_id: "s2",
    non_striker_mp_id: "s1",
    bowler_mp_id: "b1",
  });
});

test("planBall asks for a new bowler after the over, still in the same innings", () => {
  const r = rules();
  let s = start();
  for (let i = 0; i < 5; i += 1) s = applyBall(s, r, { batterId: s.strikerId, nonStrikerId: s.nonStrikerId, bowlerId: "b1", ...plain(0) });
  const p = plan(r, s, plain(0));
  assert.equal(p.nextStatus, "innings_1");
  assert.equal(needsBowler(p.nextState), true);
  assert.equal(trioOf(p.nextState).bowler_mp_id, null);
});

test("planBall ends the first innings on overs and on all out with status break", () => {
  const r = rules({ overs: 1 });
  let s = start();
  for (let i = 0; i < 5; i += 1) s = applyBall(s, r, { batterId: s.strikerId, nonStrikerId: s.nonStrikerId, bowlerId: "b1", ...plain(0) });
  const oversEnd = plan(r, s, plain(0));
  assert.equal(oversEnd.nextState.endReason, "overs");
  assert.equal(oversEnd.nextStatus, "break");

  // Without the last-man rule (3 players a side) the innings is all out at 2 wickets.
  const r3 = rules();
  const out = (type) => ({ runs: 0, extraType: "none", extraRuns: 0, wicket: { type, outBatter: "striker", fielderId: null } });
  let t = applyBall(start(), r3, { batterId: "s1", nonStrikerId: "s2", bowlerId: "b1", ...out("bowled") });
  assert.equal(waitingBatterSlot(t), "striker");
  t = { ...t, strikerId: "s3" };
  const secondOut = plan(r3, t, out("bowled"));
  assert.equal(secondOut.nextState.endReason, "all_out");
  assert.equal(secondOut.nextStatus, "break");
  assert.equal(secondOut.payload.out_batter_mp_id, "s3");

  // With the last-man rule the surviving batter bats alone, and the innings
  // ends only when that last batter is out too.
  const rLone = rules({ lastManBats: true });
  let u = applyBall(start(), rLone, { batterId: "s1", nonStrikerId: "s2", bowlerId: "b1", ...out("bowled") });
  u = { ...u, strikerId: "s3" };
  const second = plan(rLone, u, out("bowled"));
  assert.equal(second.nextStatus, "innings_1");
  assert.equal(second.nextState.endReason, null);
  assert.equal(second.nextState.loneBatter, true);
  assert.equal(second.nextState.strikerId, "s2");
  assert.equal(second.nextState.nonStrikerId, null);
  assert.equal(waitingBatterSlot(second.nextState), null);
  assert.equal(trioOf(second.nextState).non_striker_mp_id, null);
  const last = plan(rLone, second.nextState, out("bowled"));
  assert.equal(last.nextState.endReason, "all_out");
  assert.equal(last.nextStatus, "break");
  assert.equal(last.payload.non_striker_mp_id, null);
  assert.equal(last.payload.out_batter_mp_id, "s2");
});

test("planBall ends the second innings on target, all out or overs with status completed", () => {
  const r = rules({ overs: 1 });
  const hit = plan(r, start(4), plain(4), { innings: 2 });
  assert.equal(hit.nextState.endReason, "target");
  assert.equal(hit.nextStatus, "completed");

  const middle = plan(r, start(5), plain(3), { innings: 2 });
  assert.equal(middle.nextStatus, "innings_2");
  assert.equal(middle.nextState.endReason, null);

  let s = start(50);
  for (let i = 0; i < 5; i += 1) s = applyBall(s, r, { batterId: s.strikerId, nonStrikerId: s.nonStrikerId, bowlerId: "b1", ...plain(0) });
  const done = plan(r, s, plain(0), { innings: 2 });
  assert.equal(done.nextState.endReason, "overs");
  assert.equal(done.nextStatus, "completed");
});

test("planBall maps the out batter and fielder to line-up ids", () => {
  const r = rules();
  const caught = plan(r, start(), {
    runs: 0,
    extraType: "none",
    extraRuns: 0,
    wicket: { type: "caught", outBatter: "striker", fielderId: "f1" },
  });
  assert.equal(caught.payload.is_wicket, true);
  assert.equal(caught.payload.wicket_type, "caught");
  assert.equal(caught.payload.out_batter_mp_id, "s1");
  assert.equal(caught.payload.fielder_mp_id, "f1");
  assert.equal(caught.nextState.wickets, 1);
  assert.equal(waitingBatterSlot(caught.nextState), "striker");

  const runOut = plan(r, start(), {
    runs: 0,
    extraType: "none",
    extraRuns: 0,
    wicket: { type: "run_out", outBatter: "non_striker", fielderId: null },
  });
  assert.equal(runOut.payload.out_batter_mp_id, "s2");
  assert.equal(runOut.payload.fielder_mp_id, null);
  assert.equal(runOut.nextState.strikerId, "s1");
  assert.equal(runOut.nextState.nonStrikerId, null);
  assert.equal(waitingBatterSlot(runOut.nextState), "non_striker");
});

test("planBall carries the wide / no-ball penalty into extra runs", () => {
  const r = rules();
  const wide = plan(r, start(), { runs: 0, extraType: "wide", extraRuns: 3, wicket: null });
  assert.equal(wide.payload.extra_type, "wide");
  assert.equal(wide.payload.extra_runs, 3);
  assert.equal(wide.nextState.runs, 3);
  assert.equal(wide.nextState.legalBalls, 0);
  // 2 runs run on the wide (3 minus the 1-run penalty) is even: no swap.
  assert.equal(wide.nextState.strikerId, "s1");

  const noBall = plan(r, start(), { runs: 4, extraType: "no_ball", extraRuns: 1, wicket: null });
  assert.equal(noBall.nextState.runs, 5);
  assert.equal(noBall.nextState.legalBalls, 0);
  assert.equal(trioOf(noBall.nextState).striker_mp_id, "s1");

  const noBallByes = plan(r, start(), { runs: 0, extraType: "no_ball", extraRuns: 2, wicket: null });
  assert.equal(noBallByes.nextState.runs, 2);
  assert.equal(trioOf(noBallByes.nextState).striker_mp_id, "s2");
});

test("planBall refuses to score without a striker or bowler and passes on rule errors", () => {
  const r = rules({ lbwAllowed: false });
  assert.throws(
    () => plan(r, { ...start(), strikerId: null }, plain(0)),
    (err) => err instanceof ScoringError && /next batter or bowler/.test(err.message)
  );
  assert.throws(
    () => plan(r, { ...start(), bowlerId: null }, plain(0)),
    (err) => err instanceof ScoringError && /next batter or bowler/.test(err.message)
  );
  assert.throws(
    () =>
      plan(r, start(), {
        runs: 0,
        extraType: "none",
        extraRuns: 0,
        wicket: { type: "lbw", outBatter: "striker", fielderId: null },
      }),
    (err) => err instanceof ScoringError && /LBW is switched off/.test(err.message)
  );
  assert.throws(
    () => plan(r, start(), { runs: 0, extraType: "none", extraRuns: 1, wicket: null }),
    ScoringError
  );
});

test("stateForUndo rebuilds the innings from the remaining balls, or the openers", () => {
  const r = rules();
  const openers = { strikerId: "s1", nonStrikerId: "s2", bowlerId: "b1" };
  const ball1 = { id: "a", batterId: "s1", nonStrikerId: "s2", bowlerId: "b1", ...plain(1) };
  const ball2 = { id: "b", batterId: "s2", nonStrikerId: "s1", bowlerId: "b1", ...plain(4) };

  const empty = stateForUndo(r, openers, [], 12);
  assert.equal(empty.runs, 0);
  assert.equal(empty.target, 12);
  assert.equal(empty.strikerId, "s1");

  const afterOne = stateForUndo(r, openers, [ball1], 12);
  const expected = applyBall(createInningsState("s1", "s2", "b1", 12), r, ball1);
  assert.deepEqual(afterOne, expected);

  const afterTwo = stateForUndo(r, openers, [ball1, ball2], null);
  assert.equal(afterTwo.runs, 5);
  assert.equal(afterTwo.legalBalls, 2);
  assert.equal(afterTwo.strikerId, "s2");
});

test("undoing the last ball of an over asks for a new bowler again", () => {
  const r = rules({ overs: 1 });
  const openers = { strikerId: "s1", nonStrikerId: "s2", bowlerId: "b1" };
  const events = [];
  let s = createInningsState("s1", "s2", "b1", null);
  for (let i = 0; i < 6; i += 1) {
    const ball = { id: `d${i}`, batterId: s.strikerId, nonStrikerId: s.nonStrikerId, bowlerId: "b1", ...plain(0) };
    events.push(ball);
    s = applyBall(s, r, ball);
  }
  assert.equal(s.endReason, "overs");
  const afterUndo = stateForUndo(r, openers, events.slice(0, 5), null);
  assert.equal(afterUndo.endReason, null);
  assert.equal(needsBowler(afterUndo), false);
  assert.equal(afterUndo.ballInOver, 5);
});

test("nextBatterCandidates leaves out batters at the crease and batters already out", () => {
  const ids = nextBatterCandidates({
    battingTeamPlayerIds: ["s1", "s2", "s3", "s4"],
    dismissedIds: ["s2"],
    strikerId: "s1",
    nonStrikerId: "s4",
  });
  assert.deepEqual(ids, ["s3"]);
  // Last man alone: the other slot is free even though nobody is at the crease there.
  assert.deepEqual(
    nextBatterCandidates({
      battingTeamPlayerIds: ["s1", "s2", "s3"],
      dismissedIds: ["s1", "s2"],
      strikerId: "s3",
      nonStrikerId: null,
    }),
    []
  );
});

test("waitingBatterSlot points at the empty end and not at a lone batter", () => {
  assert.equal(waitingBatterSlot({ strikerId: null, nonStrikerId: "s2", loneBatter: false }), "striker");
  assert.equal(waitingBatterSlot({ strikerId: "s1", nonStrikerId: null, loneBatter: false }), "non_striker");
  assert.equal(waitingBatterSlot({ strikerId: "s1", nonStrikerId: "s2", loneBatter: false }), null);
  assert.equal(waitingBatterSlot({ strikerId: "s1", nonStrikerId: null, loneBatter: true }), null);
  const afterWicket = applyBall(start(), rules(), {
    batterId: "s1",
    nonStrikerId: "s2",
    bowlerId: "b1",
    ...plain(0),
    wicket: { type: "bowled", outBatter: "striker", fielderId: null },
  });
  assert.equal(needsBatter(afterWicket), true);
  assert.equal(waitingBatterSlot(afterWicket), "striker");
});
