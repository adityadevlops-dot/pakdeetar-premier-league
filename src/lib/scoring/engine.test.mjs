// Unit tests for the pure scoring engine (PRD §10 step 3).
// Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import {
  ScoringError,
  WICKET_LABELS,
  allOutAt,
  allowedWicketTypes,
  applyBall,
  ballsLeft,
  battingFirst,
  bowlerOverCounts,
  canDismissNonStriker,
  createInningsState,
  describeBall,
  formatOvers,
  isReadyForBall,
  matchResult,
  needsBatter,
  needsBowler,
  needsFielder,
  replayInnings,
  requiredRunRate,
  resumeInnings,
  runRate,
  runsNeeded,
  selectableBowlers,
  withNextBatter,
  withNextBowler,
} from "./engine.ts";

// ── Test helpers ────────────────────────────────────────────────────────────
let idCounter = 0;

function rules(overrides = {}) {
  return {
    overs: 2,
    teamSize: 4,
    lastManBats: false,
    lbwAllowed: true,
    wideRuns: true,
    freeHit: false,
    sameBowlerConsecutive: true,
    maxOversPerBowler: null,
    ...overrides,
  };
}

function start() {
  return createInningsState("s", "ns", "b", null);
}

/** Build a delivery for the current state (so the trio always matches). */
function ballFor(state, overrides = {}) {
  return {
    id: `ball-${++idCounter}`,
    batterId: state.strikerId,
    nonStrikerId: state.nonStrikerId,
    bowlerId: state.bowlerId,
    runs: 0,
    extraType: "none",
    extraRuns: 0,
    wicket: null,
    ...overrides,
  };
}

/** Apply a delivery built for the state, returning [nextState, ball]. */
function deliver(state, r, overrides = {}) {
  const ball = ballFor(state, overrides);
  return [applyBall(state, r, ball), ball];
}

function dot(state, r) {
  return deliver(state, r)[0];
}

// ── Basics, normal runs and strike rotation ────────────────────────────────
test("dot ball: no run, one legal ball, same striker", () => {
  const s0 = start();
  const s1 = dot(s0, rules());
  assert.equal(s1.runs, 0);
  assert.equal(s1.wickets, 0);
  assert.equal(s1.legalBalls, 1);
  assert.equal(s1.ballInOver, 1);
  assert.equal(s1.strikerId, "s");
  assert.equal(s1.nonStrikerId, "ns");
  assert.equal(s1.bowlerId, "b");
  assert.deepEqual(s1.thisOver.map((b) => b.label), ["0"]);
  assert.equal(isReadyForBall(s1), true);
  // The original state is never mutated.
  assert.equal(s0.legalBalls, 0);
  assert.equal(s0.thisOver.length, 0);
});

test("strike rotates on odd runs (1, 3) and not on even runs (2, 4)", () => {
  const r = rules({ overs: 20 });
  for (const runs of [1, 3]) {
    const s1 = deliver(start(), r, { runs })[0];
    assert.equal(s1.runs, runs);
    assert.equal(s1.strikerId, "ns", `${runs} run(s) should swap strike`);
    assert.equal(s1.nonStrikerId, "s");
  }
  for (const runs of [2, 4]) {
    const s1 = deliver(start(), r, { runs })[0];
    assert.equal(s1.runs, runs);
    assert.equal(s1.strikerId, "s", `${runs} run(s) should keep strike`);
    assert.equal(s1.nonStrikerId, "ns");
  }
});

test("back-to-back singles swap strike each time and add up", () => {
  const r = rules();
  let s = start();
  s = deliver(s, r, { runs: 1 })[0];
  assert.equal(s.strikerId, "ns");
  s = deliver(s, r, { runs: 1 })[0];
  assert.equal(s.strikerId, "s");
  s = deliver(s, r, { runs: 1 })[0];
  assert.equal(s.strikerId, "ns");
  assert.equal(s.runs, 3);
  assert.equal(s.batRuns, 3);
  assert.equal(s.extras, 0);
  assert.deepEqual(s.thisOver.map((b) => b.label), ["1", "1", "1"]);
});

test("over ends after 6 legal balls and asks for the next bowler", () => {
  const r = rules({ overs: 3 });
  let s = start();
  for (let i = 0; i < 5; i += 1) s = dot(s, r);
  assert.equal(s.ballInOver, 5);
  assert.equal(s.bowlerId, "b");
  assert.equal(needsBowler(s), false);

  s = dot(s, r); // 6th ball
  assert.equal(s.legalBalls, 6);
  assert.equal(s.ballInOver, 0);
  assert.equal(s.strikerId, "ns", "batters change ends after the over");
  assert.equal(s.nonStrikerId, "s");
  assert.equal(s.bowlerId, null);
  assert.equal(needsBowler(s), true);
  assert.equal(s.thisOver.length, 6);
  assert.equal(s.endReason, null);

  // Must choose a bowler before the next ball.
  assert.throws(() => applyBall(s, r, { ...ballFor(s, { bowlerId: "b2" }) }), ScoringError);

  s = withNextBowler(s, "b2");
  assert.equal(s.bowlerId, "b2");

  // First ball of the new over starts a fresh over strip.
  s = deliver(s, r, { runs: 2 })[0];
  assert.equal(s.legalBalls, 7);
  assert.equal(s.ballInOver, 1);
  assert.deepEqual(s.thisOver.map((b) => b.label), ["2"]);
  assert.equal(s.runs, 2);
});

test("single off the last ball of the over: run swap + end-of-over swap cancel out", () => {
  const r = rules({ overs: 3 });
  let s = start();
  for (let i = 0; i < 5; i += 1) s = dot(s, r);
  s = deliver(s, r, { runs: 1 })[0];
  assert.equal(s.strikerId, "s", "striker keeps strike after 1 run on ball 6");
  assert.equal(s.nonStrikerId, "ns");
  assert.equal(s.runs, 1);
  assert.equal(s.bowlerId, null);
});

test("two runs off the last ball keeps the other batter on strike", () => {
  const r = rules({ overs: 3 });
  let s = start();
  for (let i = 0; i < 5; i += 1) s = dot(s, r);
  s = deliver(s, r, { runs: 2 })[0];
  assert.equal(s.strikerId, "ns");
  assert.equal(s.nonStrikerId, "s");
});

// ── Extras ─────────────────────────────────────────────────────────────────
test("wide adds 1 run, is not a legal ball, and does not change strike", () => {
  const r = rules();
  const [s1] = deliver(start(), r, { extraType: "wide", extraRuns: 1 });
  assert.equal(s1.runs, 1);
  assert.equal(s1.extras, 1);
  assert.equal(s1.batRuns, 0);
  assert.equal(s1.legalBalls, 0);
  assert.equal(s1.ballInOver, 0);
  assert.equal(s1.strikerId, "s");
  assert.equal(s1.nonStrikerId, "ns");
  assert.equal(s1.bowlerId, "b", "same bowler re-bowls the ball");
  assert.equal(s1.thisOver.length, 1);
  assert.equal(s1.thisOver[0].label, "wd");
  assert.equal(s1.thisOver[0].legal, false);
});

test("wide + extra runs: 2 wides keeps strike, 3 wides swaps", () => {
  const r = rules();
  const [even] = deliver(start(), r, { extraType: "wide", extraRuns: 3 }); // 1 penalty + 2 run
  assert.equal(even.runs, 3);
  assert.equal(even.strikerId, "s");
  assert.equal(even.thisOver[0].label, "wd+2");
  assert.equal(even.legalBalls, 0);

  const [odd] = deliver(start(), r, { extraType: "wide", extraRuns: 2 }); // 1 penalty + 1 run
  assert.equal(odd.runs, 2);
  assert.equal(odd.strikerId, "ns");
  assert.equal(odd.thisOver[0].label, "wd+1");
});

test("wide needs its penalty run when wide runs are on; bat runs are rejected", () => {
  const r = rules();
  assert.throws(
    () => deliver(start(), r, { extraType: "wide", extraRuns: 0 }),
    /one-run penalty/
  );
  assert.throws(
    () => deliver(start(), r, { extraType: "wide", extraRuns: 1, runs: 1 }),
    /runs off the bat/
  );
});

test("wide with runs switched off adds no penalty run but is still re-bowled", () => {
  const r = rules({ wideRuns: false });
  const [plain] = deliver(start(), r, { extraType: "wide", extraRuns: 0 });
  assert.equal(plain.runs, 0);
  assert.equal(plain.legalBalls, 0);
  assert.equal(plain.strikerId, "s");
  assert.equal(plain.bowlerId, "b");
  assert.equal(plain.thisOver[0].label, "wd");

  // Two extra runs run by the batters are still added and even keeps strike.
  const [twoRun] = deliver(start(), r, { extraType: "wide", extraRuns: 2 });
  assert.equal(twoRun.runs, 2);
  assert.equal(twoRun.strikerId, "s");
  assert.equal(twoRun.thisOver[0].label, "wd+2");

  // One extra run run by the batters swaps strike.
  const [oneRun] = deliver(start(), r, { extraType: "wide", extraRuns: 1 });
  assert.equal(oneRun.runs, 1);
  assert.equal(oneRun.strikerId, "ns");
  assert.equal(oneRun.thisOver[0].label, "wd+1");
});

test("no-ball adds 1 run, is re-bowled, and the penalty does not change strike", () => {
  const r = rules();
  const [plain] = deliver(start(), r, { extraType: "no_ball", extraRuns: 1 });
  assert.equal(plain.runs, 1);
  assert.equal(plain.legalBalls, 0);
  assert.equal(plain.strikerId, "s");
  assert.equal(plain.bowlerId, "b");
  assert.equal(plain.thisOver[0].label, "nb");
  assert.equal(plain.thisOver[0].legal, false);
});

test("no-ball + 4 off the bat: 5 runs, batter keeps strike, bat runs tracked", () => {
  const r = rules();
  const [s1] = deliver(start(), r, {
    extraType: "no_ball",
    extraRuns: 1,
    runs: 4,
  });
  assert.equal(s1.runs, 5);
  assert.equal(s1.batRuns, 4);
  assert.equal(s1.extras, 1);
  assert.equal(s1.strikerId, "s", "a boundary off a no-ball does not swap strike");
  assert.equal(s1.nonStrikerId, "ns");
  assert.equal(s1.thisOver[0].label, "nb+4");
  assert.equal(s1.legalBalls, 0);
});

test("no-ball + 1 off the bat: 2 total but batters ran one, so strike swaps", () => {
  const r = rules();
  const [s1] = deliver(start(), r, {
    extraType: "no_ball",
    extraRuns: 1,
    runs: 1,
  });
  assert.equal(s1.runs, 2);
  assert.equal(s1.strikerId, "ns");
  assert.equal(s1.thisOver[0].label, "nb+1");
});

test("no-ball with extra runs run (byes) rotates strike on those runs, not the penalty", () => {
  const r = rules();
  const [oneBye] = deliver(start(), r, {
    extraType: "no_ball",
    extraRuns: 2, // 1 penalty + 1 bye
    runs: 0,
  });
  assert.equal(oneBye.runs, 2);
  assert.equal(oneBye.strikerId, "ns");
  assert.equal(oneBye.thisOver[0].label, "nb+1");

  const [twoByes] = deliver(start(), r, {
    extraType: "no_ball",
    extraRuns: 3, // 1 penalty + 2 byes
    runs: 0,
  });
  assert.equal(twoByes.runs, 3);
  assert.equal(twoByes.strikerId, "s");
  assert.equal(twoByes.thisOver[0].label, "nb+2");
});

test("no-ball with wide runs switched off: no penalty, bat runs still count", () => {
  const r = rules({ wideRuns: false });
  const [s1] = deliver(start(), r, {
    extraType: "no_ball",
    extraRuns: 0,
    runs: 1,
  });
  assert.equal(s1.runs, 1);
  assert.equal(s1.strikerId, "ns", "one run off the bat swaps strike");
  assert.equal(s1.legalBalls, 0);
  assert.equal(s1.thisOver[0].label, "nb+1");

  const [plain] = deliver(start(), r, { extraType: "no_ball", extraRuns: 0 });
  assert.equal(plain.runs, 0);
  assert.equal(plain.legalBalls, 0);
  assert.equal(plain.thisOver[0].label, "nb");
});

test("byes and leg-byes are legal balls, add runs, and rotate strike on odd runs", () => {
  const r = rules();
  const [oneBye] = deliver(start(), r, { extraType: "bye", extraRuns: 1 });
  assert.equal(oneBye.runs, 1);
  assert.equal(oneBye.legalBalls, 1);
  assert.equal(oneBye.strikerId, "ns");
  assert.equal(oneBye.thisOver[0].label, "1b");
  assert.equal(oneBye.batRuns, 0);

  const [twoLeg] = deliver(start(), r, { extraType: "leg_bye", extraRuns: 2 });
  assert.equal(twoLeg.runs, 2);
  assert.equal(twoLeg.legalBalls, 1);
  assert.equal(twoLeg.strikerId, "s");
  assert.equal(twoLeg.thisOver[0].label, "2lb");

  const [fourByes] = deliver(start(), r, { extraType: "bye", extraRuns: 4 });
  assert.equal(fourByes.runs, 4);
  assert.equal(fourByes.strikerId, "s");
  assert.equal(fourByes.thisOver[0].label, "4b");

  assert.throws(
    () => deliver(start(), r, { extraType: "bye", extraRuns: 0 }),
    /how many runs/
  );
  assert.throws(
    () => deliver(start(), r, { extraType: "leg_bye", extraRuns: 1, runs: 2 }),
    /runs off the bat/
  );
});

test("byes on the last ball of an over count as a legal ball and end the over", () => {
  const r = rules({ overs: 3 });
  let s = start();
  for (let i = 0; i < 5; i += 1) s = dot(s, r);
  s = deliver(s, r, { extraType: "leg_bye", extraRuns: 1 })[0];
  assert.equal(s.legalBalls, 6);
  assert.equal(s.ballInOver, 0);
  assert.equal(s.bowlerId, null);
  assert.equal(s.strikerId, "s");
  assert.equal(s.runs, 1);
});

test("normal ball cannot carry extra runs and invalid numbers are rejected", () => {
  const r = rules();
  assert.throws(() => deliver(start(), r, { runs: 2, extraRuns: 1 }), /extra runs/);
  assert.throws(() => deliver(start(), r, { runs: -1 }), /whole number/);
  assert.throws(() => deliver(start(), r, { runs: 1.5 }), /whole number/);
  assert.throws(() => deliver(start(), r, { runs: 5 }), /at most 4/);
  assert.throws(() => deliver(start(), r, { runs: 6 }), /at most 4/);
  assert.equal(deliver(start(), r, { runs: 4 })[0].runs, 4);
});

test("wide and no-ball do not advance the over, then a legal ball does", () => {
  const r = rules({ overs: 3 });
  let s = start();
  for (let i = 0; i < 5; i += 1) s = dot(s, r);
  s = deliver(s, r, { extraType: "wide", extraRuns: 1 })[0];
  s = deliver(s, r, { extraType: "no_ball", extraRuns: 1, runs: 2 })[0];
  assert.equal(s.legalBalls, 5);
  assert.equal(s.ballInOver, 5);
  assert.equal(s.thisOver.length, 7);
  assert.equal(s.bowlerId, "b");
  s = dot(s, r);
  assert.equal(s.legalBalls, 6);
  assert.equal(s.bowlerId, null);
  assert.equal(s.runs, 1 + 3);
});

// ── Wickets ────────────────────────────────────────────────────────────────
test("bowled: striker is out, no run, next batter is asked and takes strike", () => {
  const r = rules();
  const [s1] = deliver(start(), r, {
    wicket: { type: "bowled", outBatter: "striker" },
  });
  assert.equal(s1.wickets, 1);
  assert.equal(s1.runs, 0);
  assert.equal(s1.legalBalls, 1);
  assert.equal(s1.strikerId, null);
  assert.equal(s1.nonStrikerId, "ns");
  assert.equal(s1.bowlerId, "b");
  assert.equal(needsBatter(s1), true);
  assert.deepEqual(s1.dismissedIds, ["s"]);
  assert.equal(s1.thisOver[0].label, "W");

  // Cannot score while a new batter is pending.
  assert.throws(() => deliver(s1, r), /next batter/i);

  const s2 = withNextBatter(s1, "p3");
  assert.equal(s2.strikerId, "p3");
  assert.equal(s2.nonStrikerId, "ns");
  assert.equal(isReadyForBall(s2), true);

  const s3 = deliver(s2, r, { runs: 1 })[0];
  assert.equal(s3.strikerId, "ns", "single by the new batter puts the partner on strike");
  assert.equal(s3.nonStrikerId, "p3");
});

test("caught, stumped, hit wicket, LBW and retired all remove the striker", () => {
  const r = rules();
  for (const type of ["caught", "stumped", "lbw", "hit_wicket", "retired_hurt"]) {
    const [s1] = deliver(start(), r, {
      wicket: { type, outBatter: "striker" },
    });
    assert.equal(s1.wickets, 1, type);
    assert.equal(s1.strikerId, null, type);
    assert.equal(s1.nonStrikerId, "ns", type);
    assert.equal(needsBatter(s1), true, type);
    assert.equal(s1.endReason, null, type);
  }
});

test("run out of the non-striker: striker stays, new batter takes the non-striker end", () => {
  const r = rules();
  const [s1] = deliver(start(), r, {
    wicket: { type: "run_out", outBatter: "non_striker", fielderId: "f1" },
  });
  assert.equal(s1.wickets, 1);
  assert.equal(s1.strikerId, "s");
  assert.equal(s1.nonStrikerId, null);
  assert.equal(needsBatter(s1), true);
  assert.deepEqual(s1.dismissedIds, ["ns"]);
  assert.equal(s1.thisOver[0].label, "R");

  const s2 = withNextBatter(s1, "p3");
  assert.equal(s2.strikerId, "s");
  assert.equal(s2.nonStrikerId, "p3");
});

test("run out of the striker: new batter comes in on strike", () => {
  const r = rules();
  const [s1] = deliver(start(), r, {
    wicket: { type: "run_out", outBatter: "striker" },
  });
  assert.equal(s1.strikerId, null);
  assert.equal(s1.nonStrikerId, "ns");
  assert.deepEqual(s1.dismissedIds, ["s"]);
});

test("rule out: gully rule dismissal of the striker, one ball, no fielder", () => {
  const r = rules();
  assert.equal(WICKET_LABELS.rule_out, "Rule out");
  assert.equal(needsFielder("rule_out"), false);
  assert.equal(canDismissNonStriker("rule_out"), false);
  assert.equal(allowedWicketTypes(r, start()).includes("rule_out"), true);

  const [s1] = deliver(start(), r, {
    wicket: { type: "rule_out", outBatter: "striker" },
  });
  assert.equal(s1.wickets, 1);
  assert.equal(s1.runs, 0);
  assert.equal(s1.legalBalls, 1);
  assert.equal(s1.strikerId, null);
  assert.equal(s1.nonStrikerId, "ns");
  assert.deepEqual(s1.dismissedIds, ["s"]);
  assert.equal(s1.thisOver[0].label, "RO");
  assert.match(s1.thisOver[0].description, /Rule out/);
  assert.match(
    describeBall({
      batterId: "s",
      nonStrikerId: "ns",
      bowlerId: "b",
      runs: 0,
      extraType: "none",
      extraRuns: 0,
      wicket: { type: "rule_out", outBatter: "striker" },
    }),
    /dot ball, Rule out/
  );

  // A free hit still allows only a run out.
  let s = start();
  s = deliver(s, rules({ freeHit: true }), {
    extraType: "no_ball",
    extraRuns: 1,
  })[0];
  assert.equal(s.freeHitActive, true);
  assert.equal(allowedWicketTypes(r, s).includes("rule_out"), false);
  assert.throws(
    () =>
      deliver(s, r, {
        wicket: { type: "rule_out", outBatter: "striker" },
      }),
    /free hit/i
  );
});

test("only a run out can dismiss the non-striker", () => {
  const r = rules();
  for (const type of ["bowled", "caught", "stumped", "lbw", "hit_wicket", "rule_out", "retired_hurt"]) {
    assert.throws(
      () =>
        deliver(start(), r, {
          wicket: { type, outBatter: "non_striker" },
        }),
      /Only a run out/,
      type
    );
  }
});

test("run out of the non-striker on the last ball of the over: old striker on strike next over? No — new batter faces", () => {
  const r = rules({ overs: 3 });
  let s = start();
  for (let i = 0; i < 5; i += 1) s = dot(s, r);
  s = deliver(s, r, {
    wicket: { type: "run_out", outBatter: "non_striker" },
  })[0];
  // Old striker "s" was at the striker's end, then changed ends for the new over.
  assert.equal(s.strikerId, null);
  assert.equal(s.nonStrikerId, "s");
  assert.equal(s.bowlerId, null);
  assert.equal(needsBowler(s), true);
  assert.equal(needsBatter(s), true);

  s = withNextBowler(s, "b2");
  s = withNextBatter(s, "p3");
  assert.equal(s.strikerId, "p3");
  assert.equal(s.nonStrikerId, "s");
});

test("caught on the last ball of the over: partner takes strike, new batter is non-striker", () => {
  const r = rules({ overs: 3 });
  let s = start();
  for (let i = 0; i < 5; i += 1) s = dot(s, r);
  s = deliver(s, r, {
    wicket: { type: "caught", outBatter: "striker", fielderId: "f1" },
  })[0];
  assert.equal(s.strikerId, "ns");
  assert.equal(s.nonStrikerId, null);
  assert.equal(s.bowlerId, null);
  assert.equal(needsBatter(s), true);
  assert.equal(needsBowler(s), true);

  s = withNextBatter(s, "p3");
  assert.equal(s.strikerId, "ns");
  assert.equal(s.nonStrikerId, "p3");
});

test("a wicket ball cannot also have runs and no wicket can be recorded twice", () => {
  const r = rules();
  assert.throws(
    () =>
      deliver(start(), r, {
        runs: 1,
        wicket: { type: "run_out", outBatter: "striker" },
      }),
    /cannot also have runs/
  );
});

test("next batter must be a new player (not out, not already at the crease)", () => {
  const r = rules();
  const [s1] = deliver(start(), r, {
    wicket: { type: "bowled", outBatter: "striker" },
  });
  assert.throws(() => withNextBatter(s1, "s"), /already out/);
  assert.throws(() => withNextBatter(s1, "ns"), /already at the crease/);
  // Filling a slot that is not waiting is rejected.
  assert.throws(() => withNextBatter(withNextBatter(s1, "p3"), "p4"), /already in/);
});

test("LBW switch: LBW is rejected and hidden when switched off", () => {
  const off = rules({ lbwAllowed: false });
  assert.throws(
    () => deliver(start(), off, { wicket: { type: "lbw", outBatter: "striker" } }),
    /LBW is switched off/
  );
  assert.equal(allowedWicketTypes(off, start()).includes("lbw"), false);
  assert.equal(allowedWicketTypes(rules(), start()).includes("lbw"), true);
});

// ── All out, last man bats alone, overs and target ─────────────────────────
test("all out at teamSize − 1 wickets normally", () => {
  assert.equal(allOutAt({ teamSize: 4, lastManBats: false }), 3);
  assert.equal(allOutAt({ teamSize: 2, lastManBats: false }), 1);
  assert.equal(allOutAt({ teamSize: 4, lastManBats: true }), 4);
  assert.equal(allOutAt({ teamSize: 2, lastManBats: true }), 2);
});

test("team of 4, last man does not bat alone: innings ends on the 3rd wicket", () => {
  const r = rules({ teamSize: 4, overs: 10, lastManBats: false });
  let s = start();
  s = deliver(s, r, { runs: 1 })[0]; // ns on strike, 1 run
  s = withNextBatter(deliver(s, r, { wicket: { type: "bowled", outBatter: "striker" } })[0], "p3");
  assert.equal(s.strikerId, "p3");
  assert.equal(s.nonStrikerId, "s");
  assert.equal(s.wickets, 1);

  // 2nd wicket: non-striker "s" run out, p4 comes in at non-striker end.
  s = deliver(s, r, { wicket: { type: "run_out", outBatter: "non_striker" } })[0];
  s = withNextBatter(s, "p4");
  assert.equal(s.strikerId, "p3");
  assert.equal(s.nonStrikerId, "p4");
  assert.equal(s.wickets, 2);

  // 3rd wicket ends the innings; no next batter or bowler is asked for.
  s = deliver(s, r, { wicket: { type: "caught", outBatter: "striker" } })[0];
  assert.equal(s.wickets, 3);
  assert.equal(s.endReason, "all_out");
  assert.equal(s.bowlerId, null);
  assert.equal(needsBatter(s), false);
  assert.equal(needsBowler(s), false);
  assert.equal(s.runs, 1);
});

test("team of 2: standard rules end the innings on the first wicket", () => {
  const r = rules({ teamSize: 2, overs: 5, lastManBats: false });
  const [s1] = deliver(start(), r, {
    wicket: { type: "bowled", outBatter: "striker" },
  });
  assert.equal(s1.endReason, "all_out");
  assert.equal(needsBatter(s1), false);
});

test("last man bats alone: after n−1 wickets the last batter keeps strike and bats on", () => {
  const r = rules({ teamSize: 4, overs: 10, lastManBats: true });
  let s = start();
  s = deliver(s, r, { runs: 1 })[0]; // ns on strike
  s = deliver(s, r, { wicket: { type: "bowled", outBatter: "striker" } })[0]; // ns out
  s = withNextBatter(s, "p3"); // p3 on strike, s at the other end
  s = deliver(s, r, { wicket: { type: "bowled", outBatter: "striker" } })[0]; // p3 out
  assert.equal(s.wickets, 2);
  assert.equal(s.strikerId, null);
  assert.equal(s.nonStrikerId, "s");
  assert.equal(needsBatter(s), true, "one more batter (p4) still comes in at 2 down");

  s = withNextBatter(s, "p4"); // p4 on strike, s at the other end
  s = deliver(s, r, { wicket: { type: "bowled", outBatter: "striker" } })[0]; // p4 out, 3 down
  assert.equal(s.strikerId, "s", "last man comes on strike");
  assert.equal(s.nonStrikerId, null);
  assert.equal(s.loneBatter, true);
  assert.equal(needsBatter(s), false);
  assert.equal(s.wickets, 3);
  assert.equal(s.endReason, null);
  assert.equal(isReadyForBall(s), true);

  // Odd runs and the end of an over do not swap a lone batter.
  s = deliver(s, r, { runs: 1 })[0];
  assert.equal(s.strikerId, "s");
  assert.equal(s.nonStrikerId, null);
  for (let i = 0; i < 8; i += 1) {
    if (s.bowlerId === null) s = withNextBowler(s, "b2");
    s = dot(s, r);
  }
  assert.equal(s.strikerId, "s");
  assert.equal(s.nonStrikerId, null);
  assert.equal(s.loneBatter, true);

  // The last wicket ends the innings at teamSize wickets.
  s = deliver(s, r, { wicket: { type: "bowled", outBatter: "striker" } })[0];
  assert.equal(s.wickets, 4);
  assert.equal(s.endReason, "all_out");
});

test("last man bats alone: if the non-striker is run out on the n−1th wicket, the striker is lone batter", () => {
  const r = rules({ teamSize: 3, overs: 10, lastManBats: true });
  let s = start();
  s = withNextBatter(
    deliver(s, r, { wicket: { type: "bowled", outBatter: "striker" } })[0],
    "p3"
  ); // s out, strike p3, partner ns
  s = deliver(s, r, { wicket: { type: "run_out", outBatter: "non_striker" } })[0];
  assert.equal(s.strikerId, "p3");
  assert.equal(s.nonStrikerId, null);
  assert.equal(s.loneBatter, true);
  assert.equal(s.wickets, 2);
  assert.equal(s.endReason, null);
});

test("last man run out on the last ball of an over is still the last wicket", () => {
  const r = rules({ teamSize: 3, overs: 3, lastManBats: true });
  let s = start();
  s = withNextBatter(deliver(s, r, { wicket: { type: "bowled", outBatter: "striker" } })[0], "p3");
  s = deliver(s, r, { wicket: { type: "run_out", outBatter: "non_striker" } })[0];
  assert.equal(s.loneBatter, true);
  while (s.ballInOver < 5) s = dot(s, r);
  s = deliver(s, r, { wicket: { type: "bowled", outBatter: "striker" } })[0];
  assert.equal(s.wickets, 3);
  assert.equal(s.endReason, "all_out");
  assert.equal(s.loneBatter, true);
});

test("innings ends when the overs are finished, even if wides came first", () => {
  const r = rules({ overs: 1, teamSize: 11 });
  let s = start();
  s = deliver(s, r, { extraType: "wide", extraRuns: 1 })[0];
  s = deliver(s, r, { extraType: "no_ball", extraRuns: 1, runs: 3 })[0];
  assert.equal(s.endReason, null);
  for (let i = 0; i < 5; i += 1) s = dot(s, r);
  assert.equal(s.endReason, null);
  s = dot(s, r); // 6th legal ball
  assert.equal(s.legalBalls, 6);
  assert.equal(s.endReason, "overs");
  assert.equal(s.bowlerId, null);
  assert.equal(needsBowler(s), false);
  assert.equal(s.runs, 5); // 1 wide + (1 no-ball + 3 off the bat)
  assert.throws(() => deliver(s, r), /already over/);
});

test("chasing side wins as soon as it passes the target", () => {
  const r = rules({ overs: 2, teamSize: 4 });
  let s = createInningsState("s", "ns", "b", 5);
  s = deliver(s, r, { runs: 4 })[0];
  assert.equal(s.endReason, null);
  assert.equal(runsNeeded(s), 1);
  s = deliver(s, r, { runs: 1 })[0];
  assert.equal(s.runs, 5);
  assert.equal(s.endReason, "target");
  assert.equal(runsNeeded(s), 0);
  assert.equal(s.bowlerId, null);
  assert.equal(needsBatter(s), false);
  assert.throws(() => deliver(s, r), /already over/);
});

test("chasing side can win with a four when only 2 are needed (score passes target)", () => {
  const r = rules({ overs: 2, teamSize: 4 });
  const [s1] = deliver(createInningsState("s", "ns", "b", 2), r, { runs: 4 });
  assert.equal(s1.runs, 4);
  assert.equal(s1.endReason, "target");
});

test("saved deliveries with an old six still replay, but a new six is not allowed", () => {
  const r = rules({ overs: 2, teamSize: 4 });
  const events = [
    {
      id: "old-6",
      batterId: "s",
      nonStrikerId: "ns",
      bowlerId: "b",
      runs: 6,
      extraType: "none",
      extraRuns: 0,
      wicket: null,
    },
  ];
  const replayed = replayInnings(r, { strikerId: "s", nonStrikerId: "ns", bowlerId: "b" }, events);
  assert.equal(replayed.runs, 6);
  assert.equal(replayed.legalBalls, 1);
  assert.throws(() => deliver(start(), r, { runs: 6 }), /at most 4/);
});

test("narrow loss: chasing side finishes short of the target", () => {
  const r = rules({ overs: 1, teamSize: 4 });
  let s = createInningsState("s", "ns", "b", 8);
  for (let i = 0; i < 6; i += 1) s = deliver(s, r, { runs: 1 })[0];
  assert.equal(s.runs, 6);
  assert.equal(s.endReason, "overs");
  assert.equal(runsNeeded(s), 2);
});

// ── Free hit ───────────────────────────────────────────────────────────────
test("free hit: ball after a no-ball cannot dismiss the batter except run out", () => {
  const r = rules({ freeHit: true });
  let s = deliver(start(), r, { extraType: "no_ball", extraRuns: 1 })[0];
  assert.equal(s.freeHitActive, true);
  assert.equal(isReadyForBall(s), true);

  assert.throws(
    () => deliver(s, r, { wicket: { type: "bowled", outBatter: "striker" } }),
    /free hit/
  );
  assert.throws(
    () => deliver(s, r, { wicket: { type: "caught", outBatter: "striker" } }),
    /free hit/
  );
  assert.throws(
    () => deliver(s, r, { wicket: { type: "lbw", outBatter: "striker" } }),
    /free hit/
  );
  assert.equal(
    allowedWicketTypes(r, s).join(","),
    "run_out",
    "only run out should be offered on a free hit"
  );

  // A run out is allowed and consumes the free hit.
  const [out] = deliver(s, r, {
    wicket: { type: "run_out", outBatter: "striker" },
  });
  assert.equal(out.wickets, 1);
  assert.equal(out.freeHitActive, false);
});

test("free hit is consumed by a legal ball and carried over by a wide", () => {
  const r = rules({ freeHit: true });
  let s = deliver(start(), r, { extraType: "no_ball", extraRuns: 1 })[0];
  s = deliver(s, r, { extraType: "wide", extraRuns: 1 })[0];
  assert.equal(s.freeHitActive, true, "free hit carries over a wide");

  s = deliver(s, r, { runs: 4 })[0];
  assert.equal(s.freeHitActive, false, "legal ball uses up the free hit");
  assert.equal(s.legalBalls, 1);
  assert.equal(s.runs, 6);

  // A second no-ball renews the free hit for the next ball.
  s = deliver(s, r, { extraType: "no_ball", extraRuns: 1 })[0];
  assert.equal(s.freeHitActive, true);
  assert.throws(
    () => deliver(s, r, { wicket: { type: "bowled", outBatter: "striker" } }),
    /free hit/
  );
  // After one wide more the free hit still stands for the following delivery.
  s = deliver(s, r, { extraType: "wide", extraRuns: 1 })[0];
  assert.equal(s.freeHitActive, true);
  assert.equal(s.legalBalls, 1);
});

test("free hit switch off: no free hit after a no-ball", () => {
  const r = rules({ freeHit: false });
  const [s1] = deliver(start(), r, { extraType: "no_ball", extraRuns: 1 });
  assert.equal(s1.freeHitActive, false);
  const [out] = deliver(s1, r, { wicket: { type: "bowled", outBatter: "striker" } });
  assert.equal(out.wickets, 1);
});

test("free hit does not stop a run out and ends with the innings", () => {
  const r = rules({ freeHit: true, overs: 1, teamSize: 2 });
  let s = createInningsState("s", "ns", "b", 1);
  s = deliver(s, r, { extraType: "no_ball", extraRuns: 1 })[0];
  assert.equal(s.runs, 1);
  assert.equal(s.endReason, "target");
  assert.equal(s.freeHitActive, true);
  assert.equal(needsBatter(s), false);
});

// ── Replay and undo ────────────────────────────────────────────────────────
test("replay from openers reproduces every ball, including wickets, extras and over changes", () => {
  const r = rules({ overs: 3, teamSize: 5, freeHit: true });

  let s = start();
  const balls = [];
  const statesAfter = [];
  const push = (overrides) => {
    const [next, ball] = deliver(s, r, overrides);
    balls.push(ball);
    s = next;
    statesAfter.push(s);
  };

  // ── Over 1 (s and ns open, b bowls) ──
  push({ runs: 1 }); // legal 1: 1 run, strike swaps to ns
  push({ extraType: "wide", extraRuns: 3 }); // illegal: 1 penalty + 2 run, no swap
  push({ runs: 4 }); // legal 2: four
  push({ extraType: "no_ball", extraRuns: 1, runs: 1 }); // illegal: 2 runs, strike swaps to s; free hit next
  push({ wicket: { type: "run_out", outBatter: "striker" } }); // legal 3: s run out on the free hit
  s = withNextBatter(s, "p3"); // p3 takes strike, ns at the other end
  push({ runs: 2 }); // legal 4
  push({ runs: 4 }); // legal 5
  push({ extraType: "leg_bye", extraRuns: 1 }); // legal 6: 1 leg bye; run swap + over swap cancel
  s = withNextBowler(s, "p4"); // over 1 done

  // ── Over 2 (p3 and ns batting, p4 bowls) ──
  push({ runs: 0 }); // legal 7
  push({ extraType: "no_ball", extraRuns: 1, runs: 4 }); // illegal: 5 runs; free hit next
  push({ wicket: { type: "run_out", outBatter: "non_striker" } }); // legal 8: ns run out on the free hit
  s = withNextBatter(s, "p5"); // p5 takes the non-striker end
  push({ runs: 3 }); // legal 9: strike swaps to p5
  push({ runs: 2 }); // legal 10
  push({ runs: 4 }); // legal 11
  push({ runs: 0 }); // legal 12: over ends, strike swaps (p5 → p3)
  s = withNextBowler(s, "s"); // s (now bowling) takes the next over

  // ── Over 3 (p3 and p5 batting, s bowls) ──
  push({ extraType: "bye", extraRuns: 2 }); // legal 13
  push({ extraType: "wide", extraRuns: 1 }); // illegal: 1 penalty
  push({ extraType: "no_ball", extraRuns: 2, runs: 0 }); // illegal: penalty + 1 bye; strike swaps; free hit next
  push({ runs: 1 }); // legal 14: one run off the bat; strike swaps back; free hit used up

  const expectedRuns = 1 + 3 + 4 + 2 + 0 + 2 + 4 + 1 + 0 + 5 + 0 + 3 + 2 + 4 + 0 + 2 + 1 + 2 + 1;
  assert.equal(s.runs, expectedRuns);
  assert.equal(s.wickets, 2);
  assert.equal(s.legalBalls, 14);
  assert.equal(s.ballInOver, 2);
  assert.equal(s.endReason, null);
  assert.equal(s.freeHitActive, false);
  assert.equal(s.strikerId, "p3");
  assert.equal(s.nonStrikerId, "p5");
  assert.equal(s.bowlerId, "s");
  assert.equal(s.lastBallId, balls.at(-1).id);

  // Replaying all saved deliveries from the openers gives the exact same state.
  const replayed = replayInnings(
    r,
    { strikerId: "s", nonStrikerId: "ns", bowlerId: "b" },
    balls
  );
  assert.deepEqual(replayed, s);

  // Undo one ball at a time: each step matches the state right after the
  // previous delivery (before any new batter / bowler was chosen).
  for (let n = balls.length; n >= 1; n -= 1) {
    const undone = replayInnings(
      r,
      { strikerId: "s", nonStrikerId: "ns", bowlerId: "b" },
      balls.slice(0, n - 1)
    );
    const expected = n === 1 ? start() : statesAfter[n - 2];
    assert.deepEqual(undone, expected, `undo back to ${n - 1} balls`);
  }
  assert.equal(balls.length, 19);
});

test("undo reverses the over: last ball of the over brings the bowler and old strike back", () => {
  const r = rules({ overs: 3 });
  let s = start();
  const balls = [];
  for (let i = 0; i < 5; i += 1) {
    const [next, ball] = deliver(s, r, { runs: 2 });
    balls.push(ball);
    s = next;
  }
  const [afterSix, sixth] = deliver(s, r, { runs: 1 });
  balls.push(sixth);
  assert.equal(afterSix.bowlerId, null);
  assert.equal(afterSix.strikerId, "s");
  assert.equal(afterSix.legalBalls, 6);

  const undone = replayInnings(
    r,
    { strikerId: "s", nonStrikerId: "ns", bowlerId: "b" },
    balls.slice(0, 5)
  );
  assert.equal(undone.legalBalls, 5);
  assert.equal(undone.ballInOver, 5);
  assert.equal(undone.bowlerId, "b");
  assert.equal(undone.strikerId, "s");
  assert.equal(undone.runs, 10);
  assert.equal(needsBowler(undone), false);
});

test("undo reverses a wicket and can be repeated past several wickets", () => {
  const r = rules({ overs: 5, teamSize: 5 });
  const balls = [];
  let s = start();
  const push = (overrides) => {
    const [next, ball] = deliver(s, r, overrides);
    balls.push(ball);
    s = next;
  };
  push({ runs: 2 });
  push({ wicket: { type: "bowled", outBatter: "striker" } });
  s = withNextBatter(s, "p3");
  push({ runs: 1 });
  push({ wicket: { type: "run_out", outBatter: "non_striker" } });
  s = withNextBatter(s, "p4");
  push({ runs: 4 });

  assert.equal(s.wickets, 2);
  assert.equal(s.runs, 7);

  // Undo the four: back to 2 wickets down. After the non-striker's run out the
  // striker (ns) is still there and the non-striker slot is waiting again.
  let u = replayInnings(r, { strikerId: "s", nonStrikerId: "ns", bowlerId: "b" }, balls.slice(0, 4));
  assert.equal(u.wickets, 2);
  assert.equal(u.strikerId, "ns");
  assert.equal(u.nonStrikerId, null);
  assert.equal(u.runs, 3);
  assert.equal(needsBatter(u), true);

  // Undo the run out: back to 1 wicket down. The single had swapped strike,
  // so ns is on strike with p3 at the other end.
  u = replayInnings(r, { strikerId: "s", nonStrikerId: "ns", bowlerId: "b" }, balls.slice(0, 3));
  assert.equal(u.wickets, 1);
  assert.equal(u.strikerId, "ns");
  assert.equal(u.nonStrikerId, "p3");
  assert.equal(u.runs, 3);
  assert.equal(needsBatter(u), false);

  // Undo the single: back to the moment s was out, waiting for the next batter.
  u = replayInnings(r, { strikerId: "s", nonStrikerId: "ns", bowlerId: "b" }, balls.slice(0, 2));
  assert.equal(u.wickets, 1);
  assert.equal(u.strikerId, null);
  assert.equal(u.nonStrikerId, "ns");
  assert.equal(u.runs, 2);
  assert.equal(needsBatter(u), true);
  assert.deepEqual(u.dismissedIds, ["s"]);

  // Undo the first wicket: back to the openers, s on strike.
  u = replayInnings(r, { strikerId: "s", nonStrikerId: "ns", bowlerId: "b" }, balls.slice(0, 1));
  assert.equal(u.wickets, 0);
  assert.equal(u.strikerId, "s");
  assert.equal(u.nonStrikerId, "ns");
  assert.equal(u.runs, 2);
  assert.deepEqual(u.dismissedIds, []);
});

test("undo of a target-reaching ball reopens the chase and reverses the winning runs", () => {
  const r = rules({ overs: 2, teamSize: 4 });
  let s = createInningsState("s", "ns", "b", 3);
  const balls = [];
  const [s1, b1] = deliver(s, r, { runs: 2 });
  balls.push(b1);
  s = s1;
  const [s2, b2] = deliver(s, r, { runs: 1 });
  balls.push(b2);
  s = s2;
  assert.equal(s.endReason, "target");

  const u = replayInnings(
    r,
    { strikerId: "s", nonStrikerId: "ns", bowlerId: "b" },
    balls.slice(0, 1),
    { target: 3 }
  );
  assert.equal(u.endReason, null);
  assert.equal(u.runs, 2);
  assert.equal(u.strikerId, "s", "the two runs did not change strike");
  assert.equal(u.bowlerId, "b");
  assert.equal(runsNeeded(u), 1);
});

test("replay rejects saved records that do not fit together", () => {
  const r = rules();
  const bogus = [
    {
      id: "x",
      batterId: "someone-else",
      nonStrikerId: "ns",
      bowlerId: "b",
      runs: 1,
      extraType: "none",
      extraRuns: 0,
      wicket: null,
    },
  ];
  assert.throws(
    () => replayInnings(r, { strikerId: "s", nonStrikerId: "ns", bowlerId: "b" }, bogus),
    /do not add up/
  );
});

test("resume: saved next batter and next bowler fill only the slots waiting", () => {
  const r = rules({ overs: 2 });
  const balls = [];
  let s = start();
  for (let i = 0; i < 5; i += 1) {
    const [next, ball] = deliver(s, r, { runs: 0 });
    balls.push(ball);
    s = next;
  }
  // 6th ball: wicket + end of over. After replay, striker "ns", nonStriker null, bowler null.
  const [after, lastBall] = deliver(s, r, {
    wicket: { type: "bowled", outBatter: "striker" },
  });
  balls.push(lastBall);
  assert.equal(after.strikerId, "ns");
  assert.equal(after.nonStrikerId, null);
  assert.equal(after.bowlerId, null);

  const base = replayInnings(r, { strikerId: "s", nonStrikerId: "ns", bowlerId: "b" }, balls);
  assert.equal(base.strikerId, "ns");
  assert.equal(base.nonStrikerId, null);
  assert.equal(base.bowlerId, null);

  const resumed = resumeInnings(base, { strikerId: "p3", nonStrikerId: "p4", bowlerId: "b2" });
  assert.equal(resumed.strikerId, "ns", "known striker is kept");
  assert.equal(resumed.nonStrikerId, "p4", "new batter goes into the waiting non-striker slot");
  assert.equal(resumed.bowlerId, "b2");
  assert.equal(isReadyForBall(resumed), true);

  // Stale picks (already out or already at the crease) are ignored, not fatal.
  const stale = resumeInnings(base, { nonStrikerId: "s", bowlerId: null });
  assert.equal(stale.nonStrikerId, null);
  assert.equal(needsBatter(stale), true);
  assert.equal(stale.bowlerId, null);
});

test("next-over bowler choices follow the consecutive-over switch", () => {
  const over = (bowlerId) => [
    { bowlerId, extraType: "none" },
    { bowlerId, extraType: "wide" }, // wides / no-balls never count as an over
    { bowlerId, extraType: "none" },
    { bowlerId, extraType: "none" },
    { bowlerId, extraType: "no_ball" },
    { bowlerId, extraType: "none" },
    { bowlerId, extraType: "none" },
    { bowlerId, extraType: "bye" },
  ];
  const balls = over("b");
  assert.deepEqual(bowlerOverCounts(balls), { b: 1 });
  assert.deepEqual(bowlerOverCounts(balls.slice(0, 5)), { b: 0 }, "an unfinished over is not counted");

  // Consecutive-over switch on (default): last over's bowler cannot bowl now.
  assert.deepEqual(
    selectableBowlers({
      bowlers: ["b", "b2", "b3", "b4"],
      balls,
      previousOverBowlerId: "b",
      sameBowlerConsecutive: true,
      maxOversPerBowler: null,
    }),
    ["b2", "b3", "b4"]
  );

  // Switch off: the same bowler may bowl again.
  assert.deepEqual(
    selectableBowlers({
      bowlers: ["b", "b2", "b3", "b4"],
      balls,
      previousOverBowlerId: "b",
      sameBowlerConsecutive: false,
      maxOversPerBowler: null,
    }),
    ["b", "b2", "b3", "b4"]
  );
});

test("maximum overs per bowler caps how many overs each bowler can bowl", () => {
  const oneOverByB = Array.from({ length: 6 }, () => ({ bowlerId: "b", extraType: "none" }));
  assert.deepEqual(
    selectableBowlers({
      bowlers: ["b", "b2", "b3"],
      balls: oneOverByB,
      previousOverBowlerId: "b2",
      sameBowlerConsecutive: true,
      maxOversPerBowler: 1,
    }),
    ["b3"],
    "b has used the 1-over limit; b2 bowled the last over"
  );

  // With a 2-over limit and the consecutive switch off, b can bowl again.
  assert.deepEqual(
    selectableBowlers({
      bowlers: ["b", "b2", "b3"],
      balls: oneOverByB,
      previousOverBowlerId: "b",
      sameBowlerConsecutive: false,
      maxOversPerBowler: 2,
    }),
    ["b", "b2", "b3"]
  );

  // Wides and no-balls inside an over do not count towards the cap.
  const messy = [
    ...oneOverByB,
    { bowlerId: "b", extraType: "wide" },
    { bowlerId: "b", extraType: "no_ball" },
  ];
  assert.deepEqual(bowlerOverCounts(messy), { b: 1 });
});

// ── Rules helpers and result ───────────────────────────────────────────────
test("who bats first follows the toss winner and their choice", () => {
  assert.equal(battingFirst({ toss_winner: "A", toss_decision: "bat" }), "A");
  assert.equal(battingFirst({ toss_winner: "A", toss_decision: "bowl" }), "B");
  assert.equal(battingFirst({ toss_winner: "B", toss_decision: "bat" }), "B");
  assert.equal(battingFirst({ toss_winner: "B", toss_decision: "bowl" }), "A");
  assert.equal(battingFirst({ toss_winner: null, toss_decision: null }), null);
});

test("run rate, overs display, balls left and runs needed", () => {
  assert.equal(formatOvers(0), "0.0");
  assert.equal(formatOvers(1), "0.1");
  assert.equal(formatOvers(6), "1.0");
  assert.equal(formatOvers(13), "2.1");
  assert.equal(runRate({ runs: 0, legalBalls: 0 }), 0);
  assert.equal(runRate({ runs: 8, legalBalls: 6 }), 8);
  assert.equal(runRate({ runs: 10, legalBalls: 12 }), 5);

  const r = rules({ overs: 2 });
  const s = deliver(createInningsState("s", "ns", "b", 15), r, { runs: 4 })[0];
  assert.equal(ballsLeft(r, s), 11);
  assert.equal(runsNeeded(s), 11);

  // Required run rate: 11 runs from 11 balls is exactly 6 an over.
  assert.equal(requiredRunRate(s, r), 6);
  // 10 runs from 6 balls = 10 an over.
  assert.equal(requiredRunRate({ ...s, runs: 5, legalBalls: 0 }, rules({ overs: 1 })), 10);
  // First innings (no target) has no required rate.
  assert.equal(requiredRunRate({ ...s, target: null }, r), null);
  // Target already reached.
  assert.equal(requiredRunRate({ ...s, runs: 15 }, r), null);
  // No balls left.
  assert.equal(requiredRunRate({ ...s, legalBalls: 12 }, r), null);
});

test("match result: chasing side wins by wickets", () => {
  const first = { runs: 50, wickets: 4 };
  const res = matchResult({
    firstBattingTeam: "A",
    first,
    second: { runs: 51, wickets: 2 },
    chasingTeamSize: 6,
    chasingAllOutAt: 5,
  });
  assert.equal(res.outcome, "team_b_won");
  assert.equal(res.wicketsLeft, 3);
  assert.equal(res.runsMargin, null);
});

test("match result: side batting first wins by runs", () => {
  const res = matchResult({
    firstBattingTeam: "B",
    first: { runs: 80, wickets: 6 },
    second: { runs: 72, wickets: 5 },
    chasingTeamSize: 7,
    chasingAllOutAt: 6,
  });
  assert.equal(res.outcome, "team_b_won");
  assert.equal(res.runsMargin, 8);
  assert.equal(res.wicketsLeft, null);
});

test("match result: a tie is reported as a tie", () => {
  const res = matchResult({
    firstBattingTeam: "A",
    first: { runs: 64, wickets: 6 },
    second: { runs: 64, wickets: 4 },
    chasingTeamSize: 7,
    chasingAllOutAt: 6,
  });
  assert.equal(res.outcome, "tie");
  assert.equal(res.wicketsLeft, null);
  assert.equal(res.runsMargin, null);
});

test("match result: last-man-bats chase that finishes all out on the winning run has 0 wickets left", () => {
  const res = matchResult({
    firstBattingTeam: "A",
    first: { runs: 30, wickets: 4 },
    second: { runs: 31, wickets: 4 },
    chasingTeamSize: 4,
    chasingAllOutAt: 4,
  });
  assert.equal(res.outcome, "team_b_won");
  assert.equal(res.wicketsLeft, 0);
});

test("wrong striker, non-striker or bowler for the current state is rejected", () => {
  const r = rules();
  const s = start();
  assert.throws(() => applyBall(s, r, ballFor(s, { batterId: "ns" })), /striker/);
  assert.throws(() => applyBall(s, r, ballFor(s, { bowlerId: "other" })), /bowler/);
  assert.throws(() => applyBall(s, r, ballFor(s, { nonStrikerId: "p9" })), /non-striker/);
});

test("a new bowler is required after the over and cannot be set twice", () => {
  const r = rules();
  let s = start();
  for (let i = 0; i < 6; i += 1) s = dot(s, r);
  assert.equal(needsBowler(s), true);
  s = withNextBowler(s, "b2");
  assert.equal(needsBowler(s), false);
  assert.throws(() => withNextBowler(s, "b3"), /already set/);
});

test("createInningsState validates the openers", () => {
  assert.throws(() => createInningsState("", "ns", "b"), /Choose both/);
  assert.throws(() => createInningsState("s", "s", "b"), /different/);
});

// ── Over strip: every delivery keeps its own chip ──────────────────────────
test("consecutive wides and no-balls each keep their own chip in the over strip", () => {
  const r = rules({ overs: 10, freeHit: false });
  let s = start();
  s = deliver(s, r, { extraType: "wide", extraRuns: 1 })[0];
  assert.deepEqual(s.thisOver.map((b) => b.label), ["wd"]);
  s = deliver(s, r, { extraType: "wide", extraRuns: 2 })[0];
  assert.deepEqual(s.thisOver.map((b) => b.label), ["wd", "wd+1"]);
  s = deliver(s, r, { extraType: "no_ball", extraRuns: 1, runs: 2 })[0];
  assert.deepEqual(s.thisOver.map((b) => b.label), ["wd", "wd+1", "nb+2"]);
  // A legal ball after the extras is added to the same over, never replacing them.
  s = deliver(s, r, { runs: 1 })[0];
  assert.deepEqual(s.thisOver.map((b) => b.label), ["wd", "wd+1", "nb+2", "1"]);
  assert.equal(s.legalBalls, 1);
  assert.equal(s.ballInOver, 1);

  // Finish the over: 6 legal balls in total, with every chip still shown.
  for (let i = 0; i < 5; i += 1) s = dot(s, r);
  assert.equal(s.thisOver.length, 9);
  assert.deepEqual(s.thisOver.map((b) => b.label), ["wd", "wd+1", "nb+2", "1", "0", "0", "0", "0", "0"]);
  assert.equal(s.ballInOver, 0);
  assert.equal(needsBowler(s), true);

  // The next over starts fresh, even when it opens with illegal deliveries.
  s = withNextBowler(s, "b2");
  s = deliver(s, r, { extraType: "wide", extraRuns: 1 })[0];
  s = deliver(s, r, { extraType: "wide", extraRuns: 1 })[0];
  s = deliver(s, r, { extraType: "no_ball", extraRuns: 1 })[0];
  s = deliver(s, r, { runs: 0 })[0];
  assert.deepEqual(s.thisOver.map((b) => b.label), ["wd", "wd", "nb", "0"]);
  assert.equal(s.legalBalls, 7);
  assert.equal(s.thisOver.length, 4);
});

test("extras-only over: wides and no-balls keep adding up until 6 legal balls", () => {
  const r = rules({ overs: 10, wideRuns: false });
  let s = start();
  s = deliver(s, r, { extraType: "wide", extraRuns: 0 })[0];
  s = deliver(s, r, { extraType: "no_ball", extraRuns: 0 })[0];
  s = deliver(s, r, { extraType: "no_ball", extraRuns: 0, runs: 1 })[0];
  assert.deepEqual(s.thisOver.map((b) => b.label), ["wd", "nb", "nb+1"]);
  assert.equal(s.legalBalls, 0);
  assert.equal(s.ballInOver, 0);
  assert.equal(s.bowlerId, "b", "the same bowler keeps re-bowling");
});

// ── Replay stays valid when a team adds a player mid-match ─────────────────
test("saved deliveries replay with the last batter alone even after the squad grows", () => {
  const openers = { strikerId: "s", nonStrikerId: "ns", bowlerId: "b" };
  const balls = [
    {
      id: "r1",
      batterId: "s",
      nonStrikerId: "ns",
      bowlerId: "b",
      runs: 0,
      extraType: "none",
      extraRuns: 0,
      wicket: { type: "bowled", outBatter: "striker" },
    },
    { id: "r2", batterId: "ns", nonStrikerId: null, bowlerId: "b", runs: 1, extraType: "none", extraRuns: 0, wicket: null },
    { id: "r3", batterId: "ns", nonStrikerId: null, bowlerId: "b", runs: 2, extraType: "none", extraRuns: 0, wicket: null },
  ];
  for (const teamSize of [2, 3, 4]) {
    const s = replayInnings(rules({ overs: 5, teamSize, lastManBats: true }), openers, balls);
    assert.equal(s.loneBatter, true, `team size ${teamSize}`);
    assert.equal(s.strikerId, "ns");
    assert.equal(s.nonStrikerId, null);
    assert.equal(s.runs, 3);
    assert.equal(s.wickets, 1);
    assert.equal(s.endReason, null);
    assert.equal(isReadyForBall(s), true);
  }
});

test("an all-out innings still replays as all out after a player is added later", () => {
  const openers = { strikerId: "s", nonStrikerId: "ns", bowlerId: "b" };
  const balls = [
    {
      id: "a1",
      batterId: "s",
      nonStrikerId: "ns",
      bowlerId: "b",
      runs: 0,
      extraType: "none",
      extraRuns: 0,
      wicket: { type: "bowled", outBatter: "striker" },
    },
    {
      id: "a2",
      batterId: "ns",
      nonStrikerId: null,
      bowlerId: "b",
      runs: 2,
      extraType: "none",
      extraRuns: 0,
      wicket: null,
    },
    {
      id: "a3",
      batterId: "ns",
      nonStrikerId: null,
      bowlerId: "b",
      runs: 0,
      extraType: "none",
      extraRuns: 0,
      wicket: { type: "bowled", outBatter: "striker" },
    },
  ];
  const two = replayInnings(rules({ overs: 5, teamSize: 2, lastManBats: true }), openers, balls);
  assert.equal(two.endReason, "all_out");
  assert.equal(two.runs, 2);

  // A third player joins after the innings was saved: the old deliveries are
  // unchanged, so the innings still reads as all out with the same score.
  const three = replayInnings(rules({ overs: 5, teamSize: 3, lastManBats: true }), openers, balls);
  assert.equal(three.endReason, "all_out");
  assert.equal(three.runs, 2);
  assert.equal(three.wickets, 2);
});
