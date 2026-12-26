"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { otherSide, teamName, type Match } from "@/lib/matches";
import { battingFirst, formatOvers } from "@/lib/scoring/engine";
import { createClient, withTimeout } from "@/lib/supabase/client";

const LIVE_STATUSES = ["toss", "innings_1", "break", "innings_2"] as const;

type LiveMatch = Pick<
  Match,
  | "id"
  | "team_a_name"
  | "team_b_name"
  | "status"
  | "overs"
  | "toss_winner"
  | "toss_decision"
  | "toss_done"
  | "updated_at"
>;

interface InningsTally {
  runs: number;
  wickets: number;
  legalBalls: number;
}

interface LiveRow {
  match: LiveMatch;
  first: InningsTally | null;
  second: InningsTally | null;
}

interface BallLite {
  match_id: string;
  innings: number;
  runs: number;
  extra_runs: number;
  is_legal_ball: boolean;
  is_wicket: boolean;
}

function tally(rows: BallLite[], innings: number): InningsTally | null {
  let found = false;
  const total: InningsTally = { runs: 0, wickets: 0, legalBalls: 0 };
  for (const row of rows) {
    if (row.innings !== innings) continue;
    found = true;
    total.runs += row.runs + row.extra_runs;
    total.wickets += row.is_wicket ? 1 : 0;
    total.legalBalls += row.is_legal_ball ? 1 : 0;
  }
  return found ? total : null;
}

async function loadLive(): Promise<LiveRow[]> {
  const supabase = createClient();
  const { data: matchRows, error: matchError } = await withTimeout(
    supabase
      .from("matches")
      .select(
        "id, team_a_name, team_b_name, status, overs, toss_winner, toss_decision, toss_done, updated_at"
      )
      .in("status", [...LIVE_STATUSES])
      .order("updated_at", { ascending: false })
      .limit(12)
  );
  if (matchError) throw matchError;
  const matches = (matchRows ?? []) as LiveMatch[];
  if (matches.length === 0) return [];

  const { data: ballRows, error: ballError } = await withTimeout(
    supabase
      .from("balls")
      .select("match_id, innings, runs, extra_runs, is_legal_ball, is_wicket")
      .in(
        "match_id",
        matches.map((m) => m.id)
      )
  );
  if (ballError) throw ballError;
  const balls = (ballRows ?? []) as BallLite[];

  return matches.map((match) => {
    const own = balls.filter((b) => b.match_id === match.id);
    return { match, first: tally(own, 1), second: tally(own, 2) };
  });
}

function phaseText(match: LiveMatch): string {
  if (match.status === "toss") return "Starting soon";
  if (match.status === "break") return "Innings break";
  if (match.status === "innings_2") return "2nd innings";
  return "1st innings";
}

function scoreLines(row: LiveRow): string[] {
  const { match, first, second } = row;
  const bat = battingFirst(match);
  if (!bat) return [];
  const lines: string[] = [];
  const line = (side: "A" | "B", t: InningsTally) =>
    `${teamName(match, side)} ${t.runs}/${t.wickets} (${formatOvers(t.legalBalls)} ov)`;
  if (first) lines.push(line(bat, first));
  if (second) lines.push(line(otherSide(bat), second));
  return lines;
}

/** Chase line shown on the home card while the second innings is running. */
function chaseLine(row: LiveRow): string | null {
  const { match, first, second } = row;
  if (!first || !second || match.status !== "innings_2") return null;
  const need = first.runs + 1 - second.runs;
  const left = match.overs * 6 - second.legalBalls;
  if (need <= 0 || left <= 0) return null;
  return `Need ${need} ${need === 1 ? "run" : "runs"} from ${left} ${left === 1 ? "ball" : "balls"} · rate ${((need * 6) / left).toFixed(2)}`;
}

/**
 * "Live now" list on the home page: matches in progress, with the score so
 * far. Anyone can tap a match to watch it, or to continue scoring.
 */
export function LiveMatches() {
  const [rows, setRows] = useState<LiveRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const aliveRef = useRef(true);
  const busyRef = useRef(false);

  const refresh = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      const next = await loadLive();
      if (!aliveRef.current) return;
      setRows(next);
      setError(null);
    } catch (err) {
      console.error("Live list failed:", err);
      if (aliveRef.current) {
        setError("Live matches couldn't be refreshed. Check your connection.");
      }
    } finally {
      busyRef.current = false;
      if (aliveRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    aliveRef.current = true;
    (async () => {
      await Promise.resolve();
      if (aliveRef.current) await refresh();
    })();

    const supabase = createClient();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void refresh(), 400);
    };
    const channel = supabase
      .channel("home:live")
      .on("postgres_changes", { event: "*", schema: "public", table: "matches" }, schedule)
      .on("postgres_changes", { event: "*", schema: "public", table: "balls" }, schedule)
      .subscribe();

    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const onOnline = () => void refresh();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    const poll = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 15000);

    return () => {
      aliveRef.current = false;
      if (timer) clearTimeout(timer);
      clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
      void supabase.removeChannel(channel);
    };
  }, [refresh]);

  return (
    <section id="live" className="w-full max-w-2xl scroll-mt-24 space-y-3 text-left" aria-label="Live matches">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-xl font-bold text-[#c8401f]">Live now</h2>
        {rows.length > 0 && (
          <span className="text-sm font-semibold text-[#1e1912]/65">
            Tap a match to watch or score
          </span>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="card p-4 text-center text-base text-[#1e1912]/80">
          {loading ? "Checking for live matches…" : "No live matches right now."}
        </p>
      ) : (
        <ul className="space-y-2">
          {rows.map((row) => {
            const lines = scoreLines(row);
            const chase = chaseLine(row);
            return (
              <li key={row.match.id}>
                <Link
                  href={`/match/${row.match.id}`}
                  className="card flex items-start justify-between gap-3 p-4 transition-colors hover:bg-[#e2d3b2]"
                >
                  <span className="min-w-0">
                    <span className="block truncate text-lg font-bold text-[#1e1912]">
                      {row.match.team_a_name} vs {row.match.team_b_name}
                    </span>
                    <span className="block text-xs font-semibold uppercase tracking-wider text-[#1e1912]/60">
                      {phaseText(row.match)} · {row.match.overs} over
                      {row.match.overs === 1 ? "" : "s"} a side
                    </span>
                    {lines.map((text) => (
                      <span
                        key={text}
                        className="score-num mt-1 block text-base font-extrabold text-[#c8401f]"
                      >
                        {text}
                      </span>
                    ))}
                    {chase && (
                      <span className="mt-1 inline-block rounded-md bg-[#1e1912] px-2 py-1 text-xs font-bold text-[#fff7e8]">
                        {chase}
                      </span>
                    )}
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--color-danger)]/90 px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wider text-white">
                    <span aria-hidden="true" className="live-dot h-1.5 w-1.5 rounded-full bg-white" />
                    Live
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {error && (
        <p role="status" className="text-center text-sm text-[#1e1912]/65">
          {error}
        </p>
      )}
    </section>
  );
}
