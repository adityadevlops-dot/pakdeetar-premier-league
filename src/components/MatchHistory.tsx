"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  summarizeHistory,
  type HistoryBallInput,
  type HistoryInningsInput,
  type HistoryMatchInput,
  type HistoryRow,
} from "@/lib/history";
import { RemoveMatchButton } from "@/components/RemoveMatchButton";
import { useIsAdmin } from "@/lib/useIsAdmin";
import { formatOvers } from "@/lib/scoring/engine";
import { createClient, withTimeout } from "@/lib/supabase/client";

const HISTORY_STATUSES = ["completed", "abandoned"] as const;

async function loadHistory(limit: number): Promise<HistoryRow[]> {
  const supabase = createClient();
  const { data: matchRows, error: matchError } = await withTimeout(
    supabase
      .from("matches")
      .select("id, team_a_name, team_b_name, status, overs, updated_at")
      .in("status", [...HISTORY_STATUSES])
      .order("updated_at", { ascending: false })
      .limit(limit)
  );
  if (matchError) throw matchError;
  const matches = (matchRows ?? []) as HistoryMatchInput[];
  if (matches.length === 0) return [];

  const ids = matches.map((m) => m.id);
  const [inningsRes, ballsRes] = await Promise.all([
    withTimeout(
      supabase.from("match_innings").select("match_id, innings, batting_team").in("match_id", ids)
    ),
    withTimeout(
      supabase
        .from("balls")
        .select("match_id, innings, runs, extra_runs, is_legal_ball, is_wicket")
        .in("match_id", ids)
    ),
  ]);
  if (inningsRes.error) throw inningsRes.error;
  if (ballsRes.error) throw ballsRes.error;

  return summarizeHistory(
    matches,
    (inningsRes.data ?? []) as HistoryInningsInput[],
    (ballsRes.data ?? []) as HistoryBallInput[]
  );
}

function dateText(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

/**
 * Completed matches with their result and both innings scores.
 * Tap a match to open its full scorecard.
 */
export function MatchHistory({
  limit = 20,
  title = "Match history",
  viewAll = false,
  allowAdminDelete = false,
}: {
  limit?: number;
  title?: string;
  viewAll?: boolean;
  /** Show the admin-only Remove button under each match (history page). */
  allowAdminDelete?: boolean;
}) {
  const admin = useIsAdmin(allowAdminDelete);
  const [rows, setRows] = useState<HistoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const aliveRef = useRef(true);
  const busyRef = useRef(false);

  const refresh = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      const next = await loadHistory(limit);
      if (!aliveRef.current) return;
      setRows(next);
      setError(null);
    } catch (err) {
      console.error("Match history failed:", err);
      if (aliveRef.current) {
        setError("Match history couldn't be refreshed. Check your connection.");
      }
    } finally {
      busyRef.current = false;
      if (aliveRef.current) setLoading(false);
    }
  }, [limit]);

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
      .channel("home:history")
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
    }, 20000);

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
    <section className="w-full max-w-2xl space-y-3 text-left" aria-label={title}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 className="text-xl font-bold text-[#c8401f]">{title}</h2>
        {rows.length > 0 && (
          <span className="text-sm font-semibold text-[#1e1912]/65">
            Tap a match to see the scorecard
          </span>
        )}
      </div>

      {rows.length === 0 ? (
        <p className="card p-4 text-center text-base text-[#1e1912]/80">
          {loading ? "Loading match history…" : "No completed matches yet."}
        </p>
      ) : (
        <ul className="space-y-2">
          {rows.map((row) => (
            <li key={row.id} className="card overflow-hidden">
              <Link
                href={`/match/${row.id}`}
                className="block space-y-2 p-4 transition-colors hover:bg-[#e2d3b2]"
              >
                <span className="flex items-start justify-between gap-3">
                  <span className="min-w-0">
                    <span className="block truncate text-lg font-bold text-[#1e1912]">
                      {row.teamAName} vs {row.teamBName}
                    </span>
                    <span className="block text-xs font-semibold uppercase tracking-wider text-[#1e1912]/60">
                      {dateText(row.playedAt)} · {row.overs} over{row.overs === 1 ? "" : "s"} a side
                    </span>
                  </span>
                  <span className="shrink-0 rounded-full bg-[#c8401f]/15 px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wider text-[#c8401f] ring-1 ring-[#c8401f]/40">
                    {row.status === "abandoned" ? "Abandoned" : "Result"}
                  </span>
                </span>

                <span className="block text-base font-extrabold text-[#c8401f]">
                  {row.resultTitle}
                </span>

                {[row.first, row.second].map((score) =>
                  score ? (
                    <span
                      key={score.team}
                      className="flex items-center justify-between gap-3 text-sm"
                    >
                      <span className="min-w-0 truncate font-semibold text-[#1e1912]/85">
                        {score.teamName}
                      </span>
                      <span className="score-num shrink-0 font-extrabold text-[#1e1912]">
                        {score.runs}/{score.wickets}{" "}
                        <span className="font-semibold text-[#1e1912]/60">
                          ({formatOvers(score.legalBalls)} ov)
                        </span>
                      </span>
                    </span>
                  ) : null
                )}
              </Link>
              {admin && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1e1912]/12 px-4 py-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[#1e1912]/45">
                    Admin
                  </span>
                  <RemoveMatchButton
                    matchId={row.id}
                    matchLabel={`${row.teamAName} vs ${row.teamBName}`}
                    onRemoved={() => {
                      setRows((prev) => prev.filter((r) => r.id !== row.id));
                      void refresh();
                    }}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {error && (
        <p role="status" className="text-center text-sm text-[#1e1912]/65">
          {error}
        </p>
      )}

      {viewAll && (
        <Link href="/history" className="btn-ghost w-full">
          See all matches
        </Link>
      )}
    </section>
  );
}
