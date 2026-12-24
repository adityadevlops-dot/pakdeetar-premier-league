"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { PlayerAvatar } from "@/components/PlayerAvatar";
import { friendlyError } from "@/lib/errors";
import { teamName, type LineupRow, type Match } from "@/lib/matches";
import {
  allOutAt,
  ballsLeft,
  bowlerOverCounts,
  formatOvers,
  matchResult,
  runRate,
  runsNeeded,
} from "@/lib/scoring/engine";
import {
  SCORE_LOAD_ERROR,
  buildMatchPlayers,
  buildMatchSnapshot,
  indexPlayers,
  type BallRow,
  type InningsRow,
  type InningsSnapshot,
  type LeaguePlayerLite,
  type MatchPlayerOption,
  type MatchSnapshot,
} from "@/lib/scoring/match";
import { didNotBat, scorecardForInnings, type InningsCard } from "@/lib/scoring/scorecard";
import { createClient, withTimeout } from "@/lib/supabase/client";

type TimedBallRow = BallRow & { created_at?: string | null };

interface ViewerData {
  match: Match;
  players: MatchPlayerOption[];
  inningsRows: InningsRow[];
  ballRows: TimedBallRow[];
}

type LoadResult = { ok: true; data: ViewerData } | { ok: false; notFound: boolean };

/** Public read of everything a viewer needs. No login, no private fields. */
async function loadViewer(matchId: string): Promise<LoadResult> {
  const supabase = createClient();
  const { data: matchData, error: matchError } = await withTimeout(
    supabase.from("matches").select("*").eq("id", matchId).maybeSingle()
  );
  if (matchError) throw matchError;
  if (!matchData) return { ok: false, notFound: true };

  const [lineupRes, playersRes, inningsRes, ballsRes] = await Promise.all([
    withTimeout(
      supabase
        .from("match_players")
        .select("id, player_id, guest_name, team, is_captain")
        .eq("match_id", matchId)
    ),
    withTimeout(supabase.from("players").select("id, name, photo_url")),
    withTimeout(supabase.from("match_innings").select("*").eq("match_id", matchId)),
    withTimeout(supabase.from("balls").select("*").eq("match_id", matchId)),
  ]);
  if (lineupRes.error) throw lineupRes.error;
  if (playersRes.error) throw playersRes.error;
  if (inningsRes.error) throw inningsRes.error;
  if (ballsRes.error) throw ballsRes.error;

  return {
    ok: true,
    data: {
      match: matchData as Match,
      players: buildMatchPlayers(
        (lineupRes.data ?? []) as LineupRow[],
        (playersRes.data ?? []) as LeaguePlayerLite[]
      ),
      inningsRows: (inningsRes.data ?? []) as InningsRow[],
      ballRows: (ballsRes.data ?? []) as TimedBallRow[],
    },
  };
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function timeAgo(isoMs: number, now: number): string {
  const diff = Math.max(0, Math.floor((now - isoMs) / 1000));
  if (diff < 5) return "just now";
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  return new Date(isoMs).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
}

/* ------------------------------------------------------------------ */
/* Read-only score strip                                               */
/* ------------------------------------------------------------------ */

function LiveScore({
  rules,
  innings,
  snap,
  playerMap,
  battingName,
  bowlingName,
}: {
  rules: MatchSnapshot["rules"];
  innings: 1 | 2;
  snap: InningsSnapshot;
  playerMap: Map<string, MatchPlayerOption>;
  battingName: string;
  bowlingName: string;
}) {
  const { state, events } = snap;
  const striker = state.strikerId ? playerMap.get(state.strikerId) : undefined;
  const nonStriker = state.nonStrikerId ? playerMap.get(state.nonStrikerId) : undefined;
  const bowler = state.bowlerId ? playerMap.get(state.bowlerId) : undefined;
  const need = runsNeeded(state);
  const left = ballsLeft(rules, state);
  const bowlerOvers = state.bowlerId ? bowlerOverCounts(events)[state.bowlerId] ?? 0 : 0;

  return (
    <section className="card space-y-4 p-4 sm:p-5" aria-label="Live score">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p className="truncate text-base font-bold text-[#f5efdf]">{battingName} batting</p>
          <p className="truncate text-xs text-[#f5efdf]/60">vs {bowlingName}</p>
        </div>
        <p className="flex items-baseline gap-2">
          <span className="text-4xl font-extrabold leading-none text-[#d4a84b]" aria-live="polite">
            {state.runs}
            <span className="text-[#f5efdf]/60">/</span>
            {state.wickets}
          </span>
          <span className="text-lg font-bold text-[#f5efdf]/85">
            ({formatOvers(state.legalBalls)}/{rules.overs} ov)
          </span>
        </p>
      </div>

      <div className="flex flex-wrap gap-2 text-sm font-semibold">
        <span className="rounded-lg bg-white/5 px-3 py-1.5 ring-1 ring-white/10">
          Innings {innings} · Run rate {runRate(state).toFixed(2)}
        </span>
        {innings === 2 && need !== null && (
          <span className="rounded-lg bg-[#d4a84b]/15 px-3 py-1.5 text-[#d4a84b] ring-1 ring-[#d4a84b]/40">
            Need {plural(need, "run")} from {plural(left, "ball")}
          </span>
        )}
        {state.freeHitActive && (
          <span className="rounded-lg bg-[#d4a84b] px-3 py-1.5 font-extrabold text-[#06231b]">
            Free hit
          </span>
        )}
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <div className="flex items-center gap-3 rounded-xl bg-[#06231b]/70 p-2.5 ring-1 ring-white/10">
          <PlayerAvatar name={striker?.name ?? "New batter"} photoUrl={striker?.photoUrl} size="sm" />
          <div className="min-w-0">
            <p className="truncate font-extrabold">{striker?.name ?? "Next batter"}</p>
            <p className="text-xs font-bold uppercase tracking-wider text-[#d4a84b]">
              {striker ? "On strike" : "Waiting for batter"}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 rounded-xl bg-[#06231b]/70 p-2.5 ring-1 ring-white/10">
          {nonStriker ? (
            <PlayerAvatar name={nonStriker.name} photoUrl={nonStriker.photoUrl} size="sm" />
          ) : (
            <span
              aria-hidden="true"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/5 text-sm font-bold text-[#f5efdf]/50 ring-1 ring-white/15"
            >
              —
            </span>
          )}
          <div className="min-w-0">
            <p className="truncate font-extrabold">
              {nonStriker?.name ?? (state.loneBatter ? "Batting alone" : "Next batter")}
            </p>
            <p className="text-xs font-bold uppercase tracking-wider text-[#f5efdf]/55">
              {nonStriker
                ? "Non-striker"
                : state.loneBatter
                  ? "Last man batting"
                  : "Waiting for batter"}
            </p>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-3 rounded-xl bg-[#06231b]/70 p-2.5 ring-1 ring-white/10">
        <PlayerAvatar name={bowler?.name ?? "New bowler"} photoUrl={bowler?.photoUrl} size="sm" />
        <div className="min-w-0">
          <p className="truncate font-extrabold">{bowler?.name ?? "Next bowler"}</p>
          <p className="text-xs font-bold uppercase tracking-wider text-[#f5efdf]/55">
            {bowler ? `Bowling · ${plural(bowlerOvers, "over")} completed` : "Waiting for bowler"}
          </p>
        </div>
      </div>

      <div>
        <p className="mb-1.5 text-xs font-bold uppercase tracking-wider text-[#f5efdf]/60">
          This over
        </p>
        {state.thisOver.length === 0 ? (
          <p className="text-sm text-[#f5efdf]/55">No balls bowled yet.</p>
        ) : (
          <ol className="flex flex-wrap gap-1.5">
            {state.thisOver.map((ball) => (
              <li
                key={ball.id}
                title={ball.description}
                className={`flex h-10 min-w-10 items-center justify-center rounded-full px-2 text-sm font-extrabold ${
                  ball.wicket
                    ? "bg-[var(--color-danger)] text-white ring-1 ring-red-400/50"
                    : !ball.legal
                      ? "bg-white/5 text-[#d4a84b] ring-1 ring-[#d4a84b]/50"
                      : ball.runs >= 4
                        ? "bg-[#d4a84b] text-[#06231b]"
                        : ball.runs === 0
                          ? "bg-white/10 text-[#f5efdf]/85 ring-1 ring-white/15"
                          : "bg-[#114232] text-[#f5efdf] ring-1 ring-white/20"
                }`}
              >
                {ball.label}
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Scorecard                                                           */
/* ------------------------------------------------------------------ */

function ScorecardTable({
  title,
  card,
  squad,
}: {
  title: string;
  card: InningsCard;
  squad: MatchPlayerOption[];
}) {
  const dnb = didNotBat(card, squad);
  // Village cricket has no sixes; only show the 6s column for older matches that had one.
  const showSixes = card.batting.some((line) => line.sixes > 0);
  return (
    <section className="card space-y-3 p-4 sm:p-5" aria-label={title}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-bold text-[#d4a84b]">{title}</h2>
        <p className="text-lg font-extrabold text-[#f5efdf]">
          {card.total}
          <span className="text-[#f5efdf]/60">/{card.wickets}</span>{" "}
          <span className="text-sm font-semibold text-[#f5efdf]/65">
            ({formatOvers(card.legalBalls)} ov)
          </span>
        </p>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[300px] border-collapse text-left text-sm">
          <thead>
            <tr className="text-xs uppercase tracking-wider text-[#f5efdf]/55">
              <th className="py-1.5 pr-2 font-bold">Batter</th>
              <th className="px-1.5 py-1.5 text-right font-bold">R</th>
              <th className="px-1.5 py-1.5 text-right font-bold">B</th>
              <th className="px-1.5 py-1.5 text-right font-bold">4s</th>
              {showSixes && <th className="px-1.5 py-1.5 text-right font-bold">6s</th>}
              <th className="py-1.5 pl-2 text-right font-bold">SR</th>
            </tr>
          </thead>
          <tbody>
            {card.batting.map((line) => (
              <tr key={line.mpId} className="border-t border-white/10 align-top">
                <td className="py-2 pr-2">
                  <span className="block font-bold text-[#f5efdf]">{line.name}</span>
                  <span
                    className={`block text-xs ${
                      line.notOut ? "font-semibold text-[#d4a84b]" : "text-[#f5efdf]/60"
                    }`}
                  >
                    {line.dismissal}
                  </span>
                </td>
                <td className="px-1.5 py-2 text-right font-extrabold text-[#f5efdf]">{line.runs}</td>
                <td className="px-1.5 py-2 text-right text-[#f5efdf]/85">{line.balls}</td>
                <td className="px-1.5 py-2 text-right text-[#f5efdf]/85">{line.fours}</td>
                {showSixes && (
                  <td className="px-1.5 py-2 text-right text-[#f5efdf]/85">{line.sixes}</td>
                )}
                <td className="py-2 pl-2 text-right text-[#f5efdf]/85">
                  {line.strikeRate === null ? "—" : line.strikeRate.toFixed(1)}
                </td>
              </tr>
            ))}
            <tr className="border-t border-white/10">
              <td className="py-2 pr-2 font-semibold text-[#f5efdf]/80">Extras</td>
              <td className="px-1.5 py-2 text-right font-bold text-[#f5efdf]">{card.extras}</td>
              <td colSpan={showSixes ? 4 : 3} />
            </tr>
            <tr className="border-t border-white/10">
              <td className="py-2 pr-2 font-extrabold text-[#d4a84b]">Total</td>
              <td className="px-1.5 py-2 text-right font-extrabold text-[#d4a84b]">
                {card.total}/{card.wickets}
              </td>
              <td colSpan={showSixes ? 4 : 3} className="py-2 pl-2 text-right text-xs text-[#f5efdf]/60">
                {formatOvers(card.legalBalls)} overs
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {dnb.length > 0 && (
        <p className="text-sm text-[#f5efdf]/65">
          <span className="font-semibold text-[#f5efdf]/80">Did not bat:</span> {dnb.join(", ")}
        </p>
      )}

      {card.bowling.length > 0 && (
        <div className="overflow-x-auto">
          <p className="mb-1 text-xs font-bold uppercase tracking-wider text-[#f5efdf]/55">
            Bowling
          </p>
          <table className="w-full min-w-[240px] border-collapse text-left text-sm">
            <thead>
              <tr className="text-xs uppercase tracking-wider text-[#f5efdf]/55">
                <th className="py-1.5 pr-2 font-bold">Bowler</th>
                <th className="px-1.5 py-1.5 text-right font-bold">O</th>
                <th className="px-1.5 py-1.5 text-right font-bold">R</th>
                <th className="px-1.5 py-1.5 text-right font-bold">W</th>
                <th className="py-1.5 pl-2 text-right font-bold">Econ</th>
              </tr>
            </thead>
            <tbody>
              {card.bowling.map((line) => (
                <tr key={line.mpId} className="border-t border-white/10">
                  <td className="py-2 pr-2 font-bold text-[#f5efdf]">{line.name}</td>
                  <td className="px-1.5 py-2 text-right text-[#f5efdf]/85">
                    {formatOvers(line.balls)}
                  </td>
                  <td className="px-1.5 py-2 text-right text-[#f5efdf]/85">{line.runs}</td>
                  <td className="px-1.5 py-2 text-right font-extrabold text-[#f5efdf]">
                    {line.wickets}
                  </td>
                  <td className="py-2 pl-2 text-right text-[#f5efdf]/85">
                    {line.economy === null ? "—" : line.economy.toFixed(2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Anyone can continue scoring from this phone                         */
/* ------------------------------------------------------------------ */

function ScoreFromHere({ matchId }: { matchId: string }) {
  return (
    <section className="card space-y-3 p-4 text-center sm:p-5" aria-label="Continue scoring">
      <p className="text-sm text-[#f5efdf]/70">
        Anyone can score this match. If the scoring phone is busy or its battery is low, continue
        from this phone — the score stays in step for everyone.
      </p>
      <Link href={`/match/${matchId}/live`} className="btn-primary w-full">
        Score from this phone
      </Link>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Main viewer                                                         */
/* ------------------------------------------------------------------ */

export function MatchViewer({ matchId }: { matchId: string }) {
  const [data, setData] = useState<ViewerData | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const aliveRef = useRef(true);
  const busyRef = useRef(false);

  const refresh = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      const result = await loadViewer(matchId);
      if (!aliveRef.current) return;
      if (result.ok) {
        setData(result.data);
        setNotFound(false);
        setReconnecting(false);
      } else {
        setNotFound(true);
        setReconnecting(false);
      }
    } catch (err) {
      console.error("Viewer refresh failed:", err);
      if (aliveRef.current) setReconnecting(true);
    } finally {
      busyRef.current = false;
      if (aliveRef.current) setLoading(false);
    }
  }, [matchId]);

  useEffect(() => {
    aliveRef.current = true;
    (async () => {
      await Promise.resolve();
      if (aliveRef.current) await refresh();
    })();
    return () => {
      aliveRef.current = false;
    };
  }, [refresh]);

  // Live updates: listen to score changes from the scoring phone's saves.
  useEffect(() => {
    const supabase = createClient();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void refresh(), 250);
    };
    const channel = supabase
      .channel(`viewer:${matchId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "balls", filter: `match_id=eq.${matchId}` },
        schedule
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "match_innings", filter: `match_id=eq.${matchId}` },
        schedule
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "matches", filter: `id=eq.${matchId}` },
        schedule
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "match_players", filter: `match_id=eq.${matchId}` },
        schedule
      )
      .subscribe();

    // Safety net for flaky connections / sleeping tabs: refresh when the page
    // becomes visible again, when the network returns, and every 15 seconds.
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
      if (timer) clearTimeout(timer);
      clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
      void supabase.removeChannel(channel);
    };
  }, [matchId, refresh]);

  // Ticking clock for "Last update: 12s ago".
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);

  const built = useMemo(() => {
    if (!data) return null;
    try {
      const snapshot = buildMatchSnapshot({
        match: data.match,
        inningsRows: data.inningsRows,
        ballRows: data.ballRows,
        players: data.players,
      });
      return { ok: true as const, snapshot, playerMap: indexPlayers(data.players) };
    } catch (err) {
      console.error("Viewer score rebuild failed:", err);
      return { ok: false as const, message: friendlyError(err, SCORE_LOAD_ERROR) };
    }
  }, [data]);

  const lastUpdateMs = useMemo(() => {
    if (!data) return null;
    let latest = Date.parse(data.match.updated_at);
    for (const ball of data.ballRows) {
      if (ball.created_at) {
        const t = Date.parse(ball.created_at);
        if (Number.isFinite(t) && t > latest) latest = t;
      }
    }
    return Number.isFinite(latest) ? latest : null;
  }, [data]);

  if (loading && !data) {
    return <p className="py-10 text-center text-lg text-[#f5efdf]/80">Loading match…</p>;
  }

  if (notFound) {
    return (
      <div className="mx-auto max-w-lg space-y-5 py-8 text-center">
        <h1 className="h-gold text-3xl">Live match</h1>
        <p role="alert" className="alert-error text-left">
          We couldn&apos;t find this match.
        </p>
        <Link href="/" className="btn-primary w-full">
          Back to Home
        </Link>
      </div>
    );
  }

  if (!data && reconnecting) {
    return (
      <div className="mx-auto max-w-lg space-y-5 py-8 text-center">
        <h1 className="h-gold text-3xl">Live match</h1>
        <p role="alert" className="alert-error text-left">
          We couldn&apos;t load this match. Check your connection and try again.
        </p>
        <button type="button" onClick={() => void refresh()} className="btn-primary w-full">
          Try again
        </button>
        <Link href="/" className="btn-ghost w-full">
          Back to Home
        </Link>
      </div>
    );
  }

  if (!data || !built) {
    return <p className="py-10 text-center text-lg text-[#f5efdf]/80">Loading match…</p>;
  }

  const { match, players } = data;
  const updateLine = (
    <p className="text-sm text-[#f5efdf]/65" aria-live="off">
      {lastUpdateMs !== null ? (
        <>
          Last update:{" "}
          <span className="font-semibold text-[#f5efdf]/85">
            {timeAgo(lastUpdateMs, now)}
          </span>{" "}
          <span className="text-[#f5efdf]/45">
            (
            {new Date(lastUpdateMs).toLocaleTimeString("en-IN", {
              hour: "numeric",
              minute: "2-digit",
            })}
            )
          </span>
        </>
      ) : (
        "Waiting for the first update."
      )}
      {reconnecting && (
        <span className="ml-1 font-semibold text-[#d4a84b]">· Reconnecting…</span>
      )}
    </p>
  );

  if (!built.ok) {
    return (
      <div className="mx-auto max-w-lg space-y-5 py-8 text-center">
        <h1 className="h-gold text-3xl">
          {match.team_a_name} vs {match.team_b_name}
        </h1>
        <p role="alert" className="alert-error text-left">
          {built.message}
        </p>
        <button type="button" onClick={() => void refresh()} className="btn-primary w-full">
          Reload
        </button>
        <Link href="/" className="btn-ghost w-full">
          Back to Home
        </Link>
      </div>
    );
  }

  const snap = built.snapshot;
  const first = snap.first;
  const second = snap.second;
  const playerMap = built.playerMap;
  const resultView = Boolean(second && second.state.endReason !== null && match.status === "completed");
  const abandoned = match.status === "abandoned";
  const breakView = !abandoned && !resultView && !second && Boolean(first) && (match.status === "break" || first?.state.endReason !== null);
  const liveView = !abandoned && !resultView && !breakView && Boolean(first);
  const active = second ?? first;
  const canScore = !abandoned && !resultView;

  let phaseLabel = "Live";
  if (resultView) phaseLabel = "Match complete";
  else if (abandoned) phaseLabel = "Abandoned";
  else if (breakView) phaseLabel = "Innings break";
  else if (!first) phaseLabel = "Not started yet";
  else if (active) phaseLabel = `Innings ${second ? 2 : 1} · Live`;

  const firstCard =
    first &&
    scorecardForInnings({
      inningsRow: first.row,
      balls: data.ballRows.filter((b) => b.innings === 1),
      players,
    });
  const secondCard =
    second &&
    scorecardForInnings({
      inningsRow: second.row,
      balls: data.ballRows.filter((b) => b.innings === 2),
      players,
    });

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-bold uppercase tracking-wider text-[#d4a84b]">{phaseLabel}</p>
          <h1 className="h-gold text-2xl sm:text-3xl">
            {match.team_a_name} vs {match.team_b_name}
          </h1>
          <p className="mt-1 text-sm text-[#f5efdf]/65">
            {match.overs} over{match.overs === 1 ? "" : "s"} a side ·{" "}
            up to {match.players_per_side} players a side
          </p>
        </div>
        {(liveView || breakView) && !reconnecting && (
          <span className="inline-flex items-center gap-2 rounded-full bg-[var(--color-danger)]/90 px-3 py-1.5 text-xs font-extrabold uppercase tracking-wider text-white">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-white" />
            Live
          </span>
        )}
      </div>

      {updateLine}

      {abandoned && (
        <section className="card p-5 text-center">
          <p className="text-lg font-bold text-[#f5efdf]">This match was abandoned.</p>
        </section>
      )}

      {!abandoned && !first && (
        <section className="card space-y-3 p-5 text-center">
          <p className="text-lg font-bold text-[#f5efdf]">Match hasn&apos;t started yet.</p>
          {match.toss_done && match.toss_winner && match.toss_decision && (
            <p className="text-[#f5efdf]/80">
              {teamName(match, match.toss_winner)} won the toss and chose to {match.toss_decision}.
            </p>
          )}
          <p className="text-sm text-[#f5efdf]/65">
            The live score will appear here as soon as the first ball is bowled.
          </p>
        </section>
      )}

      {resultView && second && first && (
        (() => {
          const outcome = matchResult({
            firstBattingTeam: first.row.batting_team,
            first: first.state,
            second: second.state,
            chasingTeamSize: second.rules.teamSize,
            chasingAllOutAt: allOutAt(second.rules),
          });
          const title =
            outcome.outcome === "tie"
              ? "Match tied"
              : `${outcome.outcome === "team_a_won" ? match.team_a_name : match.team_b_name} won`;
          const margin =
            outcome.wicketsLeft !== null
              ? `by ${plural(outcome.wicketsLeft, "wicket")}`
              : outcome.runsMargin !== null
                ? `by ${plural(outcome.runsMargin, "run")}`
                : null;
          return (
            <section className="card space-y-3 p-5 text-center">
              <div>
                <p className="text-3xl font-extrabold text-[#d4a84b]">{title}</p>
                {margin && <p className="mt-1 text-xl font-bold text-[#f5efdf]">{margin}</p>}
                {outcome.outcome === "tie" && (
                  <p className="mt-1 text-lg text-[#f5efdf]/80">
                    Both teams finished on the same score.
                  </p>
                )}
              </div>
              <div className="grid gap-2 text-left">
                <div className="flex items-center justify-between gap-3 rounded-xl bg-[#06231b]/70 px-4 py-3 ring-1 ring-white/10">
                  <span className="min-w-0 truncate font-bold">
                    {teamName(match, second.row.batting_team)}
                  </span>
                  <span className="shrink-0 text-lg font-extrabold text-[#d4a84b]">
                    {second.state.runs}/{second.state.wickets}{" "}
                    <span className="text-sm font-semibold text-[#f5efdf]/65">
                      ({formatOvers(second.state.legalBalls)} ov)
                    </span>
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3 rounded-xl bg-[#06231b]/70 px-4 py-3 ring-1 ring-white/10">
                  <span className="min-w-0 truncate font-bold">
                    {teamName(match, first.row.batting_team)}
                  </span>
                  <span className="shrink-0 text-lg font-extrabold text-[#d4a84b]">
                    {first.state.runs}/{first.state.wickets}{" "}
                    <span className="text-sm font-semibold text-[#f5efdf]/65">
                      ({formatOvers(first.state.legalBalls)} ov)
                    </span>
                  </span>
                </div>
              </div>
            </section>
          );
        })()
      )}

      {liveView && active && (
        <LiveScore
          rules={active.rules}
          innings={second ? 2 : 1}
          snap={active}
          playerMap={playerMap}
          battingName={teamName(match, active.row.batting_team)}
          bowlingName={teamName(match, active.row.bowling_team)}
        />
      )}

      {breakView && first && (
        <section className="card space-y-3 p-5 text-center">
          <p className="text-lg font-bold text-[#f5efdf]">
            {teamName(match, first.row.batting_team)} — first innings
          </p>
          <p className="text-5xl font-extrabold text-[#d4a84b]">
            {first.state.runs}
            <span className="text-3xl text-[#f5efdf]/60">/{first.state.wickets}</span>
          </p>
          <p className="text-[#f5efdf]/80">
            {formatOvers(first.state.legalBalls)} overs ·{" "}
            {first.state.endReason === "all_out"
              ? "All out"
              : first.state.endReason === "overs"
                ? "Overs finished"
                : "Innings over"}
          </p>
          <p className="mx-auto max-w-md rounded-xl bg-[#d4a84b]/10 px-4 py-3 text-lg font-bold text-[#d4a84b] ring-1 ring-[#d4a84b]/30">
            {teamName(match, first.row.bowling_team)} need {plural(first.state.runs + 1, "run")} to
            win from {plural(snap.rules.overs, "over")}.
          </p>
        </section>
      )}

      {first && firstCard && (
        <ScorecardTable
          title={`${teamName(match, first.row.batting_team)} — 1st innings`}
          card={firstCard}
          squad={players}
        />
      )}
      {second && secondCard && (
        <ScorecardTable
          title={`${teamName(match, second.row.batting_team)} — 2nd innings`}
          card={secondCard}
          squad={players}
        />
      )}

      {canScore && <ScoreFromHere matchId={matchId} />}

      <Link href="/" className="btn-ghost w-full">
        Back to Home
      </Link>
    </div>
  );
}
