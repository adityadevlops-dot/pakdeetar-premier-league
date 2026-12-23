/**
 * Phone-side storage for the live scoring screen:
 *  - a cached copy of the match, so the screen still opens and keeps scoring
 *    when the network drops
 *  - a queue of scoring taps made while offline, sent to the server in the
 *    same order once the connection is back
 *
 * Everything here is best-effort browser storage: if localStorage is full or
 * blocked, the app still works, it just can't survive a full reload offline.
 */

import type { Match, MatchStatus } from "@/lib/matches";
import type { NextTrio } from "@/lib/scoring/live";
import type { BallRow, InningsRow, MatchPlayerOption } from "@/lib/scoring/match";

/** Everything the scoring screen reads for one match. */
export interface MatchData {
  match: Match;
  players: MatchPlayerOption[];
  inningsRows: InningsRow[];
  ballRows: BallRow[];
}

export type PendingRole = "striker" | "non_striker" | "bowler";

export interface PendingBall {
  kind: "ball";
  /** Arguments for record_match_ball. The ball id is fixed, so a retry is safe. */
  rpc: {
    p_match_id: string;
    p_innings: number;
    p_ball: Record<string, unknown>;
    p_next: NextTrio;
    p_next_status: string;
  };
  optimistic: {
    ball: BallRow;
    innings: InningsRow;
    status: MatchStatus;
  };
}

export interface PendingNextPlayer {
  kind: "next_player";
  rpc: {
    p_match_id: string;
    p_innings: number;
    p_role: PendingRole;
    p_mp_id: string;
  };
  optimistic: {
    innings: InningsRow;
  };
}

export interface PendingUndo {
  kind: "undo";
  rpc: {
    p_match_id: string;
    p_innings: number;
    p_next: NextTrio;
  };
  optimistic: {
    removed_ball_id: string | null;
    innings: InningsRow;
    status: MatchStatus;
  };
}

export type PendingAction = PendingBall | PendingNextPlayer | PendingUndo;

export function replaceInningsRow(rows: InningsRow[], row: InningsRow): InningsRow[] {
  const exists = rows.some((r) => r.innings === row.innings);
  return exists ? rows.map((r) => (r.innings === row.innings ? row : r)) : [...rows, row];
}

/**
 * Show the match as it will look once the queued taps reach the server.
 * Each queued tap already carries the exact innings / ball row it produces,
 * so applying them in order gives the same result the server replay will.
 */
export function applyPending<T extends MatchData>(data: T, pending: PendingAction[]): T {
  if (pending.length === 0) return data;
  let match = data.match;
  let inningsRows = data.inningsRows;
  let ballRows = data.ballRows;

  for (const action of pending) {
    if (action.kind === "ball") {
      match = { ...match, status: action.optimistic.status };
      inningsRows = replaceInningsRow(inningsRows, action.optimistic.innings);
      ballRows = [
        ...ballRows.filter((b) => b.id !== action.optimistic.ball.id),
        action.optimistic.ball,
      ];
    } else if (action.kind === "next_player") {
      inningsRows = replaceInningsRow(inningsRows, action.optimistic.innings);
    } else {
      match = { ...match, status: action.optimistic.status };
      inningsRows = replaceInningsRow(inningsRows, action.optimistic.innings);
      if (action.optimistic.removed_ball_id) {
        ballRows = ballRows.filter((b) => b.id !== action.optimistic.removed_ball_id);
      }
    }
  }

  return { ...data, match, inningsRows, ballRows };
}

/* ------------------------------------------------------------------ */
/* Browser storage                                                     */
/* ------------------------------------------------------------------ */

const CACHE_PREFIX = "ppl.match.cache.";
const QUEUE_PREFIX = "ppl.match.queue.";

function storage(): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadCachedMatch(matchId: string): MatchData | null {
  try {
    const raw = storage()?.getItem(CACHE_PREFIX + matchId);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { data?: Partial<MatchData> };
    const data = parsed?.data;
    if (
      !data ||
      !data.match ||
      data.match.id !== matchId ||
      !Array.isArray(data.players) ||
      !Array.isArray(data.inningsRows) ||
      !Array.isArray(data.ballRows)
    ) {
      return null;
    }
    return {
      match: data.match,
      players: data.players,
      inningsRows: data.inningsRows,
      ballRows: data.ballRows,
    };
  } catch {
    return null;
  }
}

export function saveCachedMatch(matchId: string, data: MatchData): void {
  try {
    storage()?.setItem(
      CACHE_PREFIX + matchId,
      JSON.stringify({ savedAt: new Date().toISOString(), data })
    );
  } catch {
    // Storage full or blocked: scoring still works while the page stays open.
  }
}

export function clearCachedMatch(matchId: string): void {
  try {
    storage()?.removeItem(CACHE_PREFIX + matchId);
  } catch {
    // ignore
  }
}

function isPendingAction(value: unknown): value is PendingAction {
  if (!value || typeof value !== "object") return false;
  const action = value as { kind?: unknown; rpc?: unknown; optimistic?: unknown };
  if (!action.rpc || typeof action.rpc !== "object") return false;
  if (!action.optimistic || typeof action.optimistic !== "object") return false;
  return action.kind === "ball" || action.kind === "next_player" || action.kind === "undo";
}

export function loadQueue(matchId: string): PendingAction[] {
  try {
    const raw = storage()?.getItem(QUEUE_PREFIX + matchId);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isPendingAction);
  } catch {
    return [];
  }
}

export function saveQueue(matchId: string, queue: PendingAction[]): void {
  try {
    const store = storage();
    if (!store) return;
    if (queue.length === 0) store.removeItem(QUEUE_PREFIX + matchId);
    else store.setItem(QUEUE_PREFIX + matchId, JSON.stringify(queue));
  } catch {
    // ignore
  }
}

export function clearQueue(matchId: string): void {
  saveQueue(matchId, []);
}
