/**
 * Pure helpers for the match history list: turn saved matches, innings and
 * balls into a small result summary (winner + both innings scores).
 */

export type HistorySide = "A" | "B";

export interface HistoryMatchInput {
  id: string;
  team_a_name: string;
  team_b_name: string;
  status: string;
  overs: number;
  updated_at: string;
}

export interface HistoryInningsInput {
  match_id: string;
  innings: number;
  batting_team: HistorySide;
}

export interface HistoryBallInput {
  match_id: string;
  innings: number;
  runs: number;
  extra_runs: number;
  is_legal_ball: boolean;
  is_wicket: boolean;
}

export interface HistoryScore {
  team: HistorySide;
  teamName: string;
  runs: number;
  wickets: number;
  legalBalls: number;
}

export interface HistoryRow {
  id: string;
  teamAName: string;
  teamBName: string;
  status: "completed" | "abandoned";
  overs: number;
  playedAt: string;
  first: HistoryScore | null;
  second: HistoryScore | null;
  resultTitle: string;
}

function teamNameOf(match: HistoryMatchInput, side: HistorySide): string {
  return side === "A" ? match.team_a_name : match.team_b_name;
}

export function summarizeHistory(
  matches: HistoryMatchInput[],
  inningsRows: HistoryInningsInput[],
  ballRows: HistoryBallInput[]
): HistoryRow[] {
  const inningsByKey = new Map<string, HistoryInningsInput>();
  for (const row of inningsRows) inningsByKey.set(`${row.match_id}:${row.innings}`, row);

  const tally = new Map<string, HistoryScore>();
  for (const ball of ballRows) {
    const key = `${ball.match_id}:${ball.innings}`;
    const inningsRow = inningsByKey.get(key);
    if (!inningsRow) continue;
    const match = matches.find((m) => m.id === ball.match_id);
    if (!match) continue;
    let score = tally.get(key);
    if (!score) {
      score = {
        team: inningsRow.batting_team,
        teamName: teamNameOf(match, inningsRow.batting_team),
        runs: 0,
        wickets: 0,
        legalBalls: 0,
      };
      tally.set(key, score);
    }
    score.runs += ball.runs + ball.extra_runs;
    if (ball.is_wicket) score.wickets += 1;
    if (ball.is_legal_ball) score.legalBalls += 1;
  }

  return matches.map((match) => {
    const status: HistoryRow["status"] = match.status === "abandoned" ? "abandoned" : "completed";
    const first = tally.get(`${match.id}:1`) ?? null;
    const second = tally.get(`${match.id}:2`) ?? null;

    let resultTitle: string;
    if (status === "abandoned") {
      resultTitle = "Match abandoned";
    } else if (first && second) {
      if (second.runs > first.runs) resultTitle = `${second.teamName} won`;
      else if (first.runs > second.runs) resultTitle = `${first.teamName} won`;
      else resultTitle = "Match tied";
    } else if (first) {
      resultTitle = `${first.teamName} batted first`;
    } else {
      resultTitle = "No score recorded";
    }

    return {
      id: match.id,
      teamAName: match.team_a_name,
      teamBName: match.team_b_name,
      status,
      overs: match.overs,
      playedAt: match.updated_at,
      first,
      second,
      resultTitle,
    };
  });
}
