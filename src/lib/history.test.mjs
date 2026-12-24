// Unit tests for the match history summary helper.
// Run with: npm test
import test from "node:test";
import assert from "node:assert/strict";
import { summarizeHistory } from "./history.ts";

const match = (over = {}) => ({
  id: "m1",
  team_a_name: "Tigers",
  team_b_name: "Lions",
  status: "completed",
  overs: 2,
  updated_at: "2026-12-24T10:00:00.000Z",
  ...over,
});

const ball = (over = {}) => ({
  match_id: "m1",
  innings: 1,
  runs: 0,
  extra_runs: 0,
  is_legal_ball: true,
  is_wicket: false,
  ...over,
});

test("completed match: scores add up and a tie is called a tie", () => {
  const rows = summarizeHistory(
    [match()],
    [
      { match_id: "m1", innings: 1, batting_team: "A" },
      { match_id: "m1", innings: 2, batting_team: "B" },
    ],
    [
      ball({ innings: 1, runs: 4 }),
      ball({ innings: 1, runs: 2, extra_runs: 1, is_legal_ball: false }),
      ball({ innings: 1, is_wicket: true }),
      ball({ innings: 2, runs: 6 }),
      ball({ innings: 2, runs: 1 }),
    ]
  );
  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.equal(row.status, "completed");
  assert.equal(row.first.teamName, "Tigers");
  assert.equal(row.first.runs, 7);
  assert.equal(row.first.wickets, 1);
  assert.equal(row.first.legalBalls, 2);
  assert.equal(row.second.teamName, "Lions");
  assert.equal(row.second.runs, 7);
  assert.equal(row.resultTitle, "Match tied");
});

test("completed match: team batting first wins when chase falls short", () => {
  const rows = summarizeHistory(
    [match()],
    [
      { match_id: "m1", innings: 1, batting_team: "B" },
      { match_id: "m1", innings: 2, batting_team: "A" },
    ],
    [ball({ innings: 1, runs: 4 }), ball({ innings: 2, runs: 2 })]
  );
  assert.equal(rows[0].first.teamName, "Lions");
  assert.equal(rows[0].second.teamName, "Tigers");
  assert.equal(rows[0].resultTitle, "Lions won");
});

test("chasing team wins when it scores more", () => {
  const rows = summarizeHistory(
    [match()],
    [
      { match_id: "m1", innings: 1, batting_team: "A" },
      { match_id: "m1", innings: 2, batting_team: "B" },
    ],
    [
      ball({ innings: 1, runs: 4 }),
      ball({ innings: 2, runs: 4 }),
      ball({ innings: 2, runs: 1 }),
    ]
  );
  assert.equal(rows[0].resultTitle, "Lions won");
});

test("abandoned match is labelled abandoned", () => {
  const rows = summarizeHistory([match({ status: "abandoned" })], [], []);
  assert.equal(rows[0].status, "abandoned");
  assert.equal(rows[0].resultTitle, "Match abandoned");
  assert.equal(rows[0].first, null);
  assert.equal(rows[0].second, null);
});

test("balls without an innings row are ignored", () => {
  const rows = summarizeHistory([match()], [], [ball({ runs: 4 })]);
  assert.equal(rows[0].first, null);
  assert.equal(rows[0].resultTitle, "No score recorded");
});
