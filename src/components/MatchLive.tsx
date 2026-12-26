"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MatchSteps } from "@/components/MatchSteps";
import { PlayerAvatar } from "@/components/PlayerAvatar";
import { MatchScorecards } from "@/components/ScorecardTable";
import { ChaseSummary } from "@/components/ChaseSummary";
import { EditMatchPanel } from "@/components/EditMatchPanel";
import { PlayAgainButton } from "@/components/PlayAgainButton";
import { ensureScorerUser } from "@/lib/auth";
import { friendlyError } from "@/lib/errors";
import { teamName, type LineupRow, type Match, type MatchStatus } from "@/lib/matches";
import {
  applyPending,
  clearCachedMatch,
  loadCachedMatch,
  loadQueue,
  saveCachedMatch,
  saveQueue,
  type MatchData,
  type PendingAction,
  type PendingBall,
  type PendingNextPlayer,
  type PendingUndo,
} from "@/lib/offline";
import {
  ScoringError,
  WICKET_LABELS,
  allOutAt,
  allowedWicketTypes,
  ballsLeft,
  bowlerOverCounts,
  canDismissNonStriker,
  formatOvers,
  isIllegalDelivery,
  isReadyForBall,
  matchResult,
  needsBatter,
  needsBowler,
  needsFielder,
  requiredRunRate,
  runRate,
  runsNeeded,
  selectableBowlers,
  type BallEvent,
  type InningsState,
  type OutBatter,
  type WicketType,
} from "@/lib/scoring/engine";
import {
  nextBatterCandidates,
  planBall,
  stateForUndo,
  trioOf,
  waitingBatterSlot,
  type BallInput,
} from "@/lib/scoring/live";
import {
  SCORE_LOAD_ERROR,
  ballRowToEvent,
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
import { createClient, withTimeout } from "@/lib/supabase/client";

/** Everything loaded from the database for this match. */
type RawLoaded = MatchData;

interface RecordResult {
  ball: BallRow;
  innings: InningsRow;
  status: MatchStatus;
}

interface UndoResult {
  removed_ball_id: string;
  innings: InningsRow;
  status: MatchStatus;
}

/** Which chooser is open in place of the scoring pad. */
type Panel =
  | { kind: "no_ball" }
  | { kind: "wicket_type" }
  | { kind: "wicket_out"; type: WicketType }
  | { kind: "wicket_fielder"; type: WicketType; outBatter: OutBatter };

// Village cricket is underarm and has no six: runs off the bat are 0 to 4 only.
const RUN_CHOICES = [0, 1, 2, 3, 4];

function replaceInnings(rows: InningsRow[], row: InningsRow): InningsRow[] {
  const exists = rows.some((r) => r.innings === row.innings);
  return exists ? rows.map((r) => (r.innings === row.innings ? row : r)) : [...rows, row];
}

/** A fresh id for one delivery (also makes a retry safe to send twice). */
function newBallId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** How long a scoring tap waits for the server before it is kept on the phone instead. */
const RPC_TIMEOUT = 8000;

/** True unless the phone clearly knows it has no internet. */
function isOnlineNow(): boolean {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

/**
 * A database error always carries a code; a network failure hides inside an
 * error object with an empty code. That difference decides whether a ball was
 * refused by the server or simply never reached it.
 */
function errorCode(err: unknown): string | null {
  if (err && typeof err === "object" && "code" in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === "string" && code.length > 0) return code;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* Small building blocks                                               */
/* ------------------------------------------------------------------ */

function PlayerButton({
  player,
  note,
  disabled,
  onClick,
}: {
  player: MatchPlayerOption;
  note?: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex min-h-16 items-center gap-3 rounded-2xl bg-[#ece0c6]/70 p-3 text-left text-[#1e1912] ring-1 ring-[#1e1912]/18 transition-colors hover:bg-[#e2d3b2] disabled:cursor-not-allowed disabled:opacity-45"
    >
      <PlayerAvatar name={player.name} photoUrl={player.photoUrl} size="sm" />
      <span className="min-w-0">
        <span className="block truncate text-base font-extrabold sm:text-lg">{player.name}</span>
        {note && <span className="block text-xs font-semibold text-[#1e1912]/65">{note}</span>}
      </span>
    </button>
  );
}

function ChoiceButton({
  label,
  sub,
  disabled,
  onClick,
  tone = "plain",
}: {
  label: string;
  sub?: string;
  disabled: boolean;
  onClick: () => void;
  tone?: "plain" | "gold" | "danger";
}) {
  const tones = {
    plain: "bg-[#fffaf0] text-[#1e1912] ring-[#1e1912] shadow-[0_2px_0_0_#1e1912] hover:bg-[#f3e8d0]",
    gold: "bg-[#c8401f] text-[#fff7e8] ring-[#1e1912] shadow-[0_2px_0_0_#1e1912] hover:bg-[#e0623f]",
    danger: "bg-[var(--color-danger)] text-[#fff7e8] ring-[#1e1912] shadow-[0_2px_0_0_#1e1912] hover:brightness-110",
  } as const;
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`flex min-h-16 flex-col items-center justify-center rounded-2xl px-2 text-center ring-1 transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${tones[tone]}`}
    >
      <span className="text-lg font-extrabold leading-tight">{label}</span>
      {sub && <span className="mt-0.5 text-xs font-semibold opacity-75">{sub}</span>}
    </button>
  );
}

function PanelShell({
  title,
  hint,
  children,
  onCancel,
  busy,
}: {
  title: string;
  hint?: string;
  children: ReactNode;
  onCancel: () => void;
  busy: boolean;
}) {
  return (
    <section className="card space-y-3 p-4 sm:p-5">
      <div>
        <h2 className="text-xl font-bold text-[#c8401f]">{title}</h2>
        {hint && <p className="mt-1 text-sm text-[#1e1912]/70">{hint}</p>}
      </div>
      {children}
      <button type="button" onClick={onCancel} disabled={busy} className="btn-ghost min-h-14 w-full">
        Back
      </button>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Score strip                                                         */
/* ------------------------------------------------------------------ */

function ScoreStrip({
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
  const chasing = innings === 2 && requiredRunRate(state, rules) !== null;
  const bowlerOvers = state.bowlerId ? bowlerOverCounts(events)[state.bowlerId] ?? 0 : 0;

  return (
    <section className="card space-y-3 p-3 sm:space-y-4 sm:p-5" aria-label="Score">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p className="truncate text-base font-bold text-[#1e1912]">{battingName} batting</p>
          <p className="truncate text-xs text-[#1e1912]/60">vs {bowlingName}</p>
        </div>
        <p className="flex items-baseline gap-2">
          <span className="score-num text-4xl font-extrabold leading-none text-[#c8401f]" aria-live="polite">
            {state.runs}
            <span className="text-[#1e1912]/60">/</span>
            {state.wickets}
          </span>
          <span className="text-lg font-bold text-[#1e1912]/85">
            ({formatOvers(state.legalBalls)}/{rules.overs} ov)
          </span>
        </p>
      </div>

      {chasing && <ChaseSummary rules={rules} state={state} />}

      {(!chasing || state.freeHitActive) && (
        <div className="flex flex-wrap gap-2 text-sm font-semibold">
          {!chasing && (
            <span className="rounded-lg bg-[#1e1912]/5 px-3 py-1.5 ring-1 ring-[#1e1912]/12">
              Run rate {runRate(state).toFixed(2)}
            </span>
          )}
          {!chasing && innings === 2 && need !== null && (
            <span className="rounded-lg bg-[#c8401f]/15 px-3 py-1.5 text-[#c8401f] ring-1 ring-[#c8401f]/40">
              Need {plural(need, "run")} from {plural(left, "ball")}
            </span>
          )}
          {state.freeHitActive && (
            <span className="rounded-lg bg-[#c8401f] px-3 py-1.5 font-extrabold text-[#fff7e8]">
              Free hit
            </span>
          )}
        </div>
      )}

      <div className="grid gap-2 sm:grid-cols-2">
        <div className="flex items-center gap-2.5 rounded-xl bg-[#ece0c6]/70 p-2 ring-1 ring-[#1e1912]/12 sm:gap-3 sm:p-2.5">
          <PlayerAvatar name={striker?.name ?? "New batter"} photoUrl={striker?.photoUrl} size="sm" />
          <div className="min-w-0">
            <p className="truncate font-extrabold">{striker?.name ?? "Next batter"}</p>
            <p className="text-xs font-bold uppercase tracking-wider text-[#c8401f]">
              {striker ? "On strike" : "Waiting for batter"}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2.5 rounded-xl bg-[#ece0c6]/70 p-2 ring-1 ring-[#1e1912]/12 sm:gap-3 sm:p-2.5">
          {nonStriker ? (
            <PlayerAvatar name={nonStriker.name} photoUrl={nonStriker.photoUrl} size="sm" />
          ) : (
            <span
              aria-hidden="true"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#1e1912]/5 text-sm font-bold text-[#1e1912]/50 ring-1 ring-[#1e1912]/18"
            >
              —
            </span>
          )}
          <div className="min-w-0">
            <p className="truncate font-extrabold">
              {nonStriker?.name ?? (state.loneBatter ? "Batting alone" : "Next batter")}
            </p>
            <p className="text-xs font-bold uppercase tracking-wider text-[#1e1912]/55">
              {nonStriker
                ? "Non-striker"
                : state.loneBatter
                  ? "Last man batting"
                  : "Waiting for batter"}
            </p>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2.5 rounded-xl bg-[#ece0c6]/70 p-2 ring-1 ring-[#1e1912]/12 sm:gap-3 sm:p-2.5">
        <PlayerAvatar name={bowler?.name ?? "New bowler"} photoUrl={bowler?.photoUrl} size="sm" />
        <div className="min-w-0">
          <p className="truncate font-extrabold">{bowler?.name ?? "Next bowler"}</p>
          <p className="text-xs font-bold uppercase tracking-wider text-[#1e1912]/55">
            {bowler ? `Bowling · ${plural(bowlerOvers, "over")} completed` : "Waiting for bowler"}
          </p>
        </div>
      </div>

      <div>
        <p className="mb-1.5 text-xs font-bold uppercase tracking-wider text-[#1e1912]/60">
          This over
        </p>
        {state.thisOver.length === 0 ? (
          <p className="text-sm text-[#1e1912]/55">No balls bowled yet.</p>
        ) : (
          <ol className="flex flex-wrap gap-1.5">
            {state.thisOver.map((ball) => (
              <li
                key={ball.id}
                title={ball.description}
                className={`flex h-10 min-w-10 items-center justify-center rounded-lg px-2 text-sm font-extrabold ${
                  ball.wicket
                    ? "bg-[var(--color-danger)] text-[#fff7e8] ring-1 ring-[#1e1912]"
                    : !ball.legal
                      ? "bg-[#fffaf0] text-[#c8401f] ring-1 ring-[#c8401f]"
                      : ball.runs >= 4
                        ? "bg-[#c8401f] text-[#fff7e8]"
                        : ball.runs === 0
                          ? "bg-[#1e1912]/8 text-[#1e1912]/85 ring-1 ring-[#1e1912]/25"
                          : "bg-[#e2d3b2] text-[#1e1912] ring-1 ring-[#1e1912]/25"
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
/* Main screen                                                         */
/* ------------------------------------------------------------------ */

export function MatchLive({ matchId }: { matchId: string }) {
  const router = useRouter();
  const [loaded, setLoaded] = useState<RawLoaded | null>(null);
  const [pending, setPending] = useState<PendingAction[]>([]);
  const [online, setOnline] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [fatal, setFatal] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [showScorecard, setShowScorecard] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const aliveRef = useRef(true);
  const busyRef = useRef(false);
  const loadedRef = useRef<RawLoaded | null>(null);
  const pendingRef = useRef<PendingAction[]>([]);
  const flushingRef = useRef(false);

  /** Replace the last-known server state (and the copy saved on this phone). */
  const commitLoaded = useCallback(
    (next: RawLoaded | null) => {
      loadedRef.current = next;
      setLoaded(next);
      if (next) saveCachedMatch(matchId, next);
      else clearCachedMatch(matchId);
    },
    [matchId]
  );

  /** Replace the queue of taps waiting to reach the server. */
  const commitPending = useCallback(
    (next: PendingAction[]) => {
      pendingRef.current = next;
      setPending(next);
      saveQueue(matchId, next);
    },
    [matchId]
  );

  const fetchMatch = useCallback(async (): Promise<{ loaded: RawLoaded } | { fatal: string }> => {
    const supabase = createClient();
    // Any phone can score: it just gets a silent scoring session (no account).
    await ensureScorerUser(supabase);
    const { data: matchData, error: matchError } = await withTimeout(
      supabase.from("matches").select("*").eq("id", matchId).maybeSingle()
    );
    if (matchError) throw matchError;
    if (!matchData) return { fatal: "We couldn't find this match." };
    const match = matchData as Match;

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
      loaded: {
        match,
        players: buildMatchPlayers(
          (lineupRes.data ?? []) as LineupRow[],
          (playersRes.data ?? []) as LeaguePlayerLite[]
        ),
        inningsRows: (inningsRes.data ?? []) as InningsRow[],
        ballRows: (ballsRes.data ?? []) as BallRow[],
      },
    };
  }, [matchId]);

  /** Reload everything from the database (after an error or a manual refresh). */
  const reconcile = useCallback(async (): Promise<boolean> => {
    try {
      const result = await fetchMatch();
      if (!aliveRef.current) return true;
      if ("fatal" in result) {
        commitLoaded(null);
        commitPending([]);
        setFatal(result.fatal);
      } else {
        commitLoaded(result.loaded);
      }
      return true;
    } catch (err) {
      console.error("Score refresh failed:", err);
      return false;
    }
  }, [fetchMatch, commitLoaded, commitPending]);

  /**
   * Send the taps saved on this phone to the server, oldest first. Stops at the
   * first network problem and keeps the rest for later. A tap the server
   * refuses (score moved on, or another phone took over) is never retried
   * blindly: the real score is reloaded instead.
   */
  const flushQueue = useCallback(async (): Promise<void> => {
    if (flushingRef.current) return;
    if (pendingRef.current.length === 0) return;
    if (!isOnlineNow()) {
      if (aliveRef.current) setOnline(false);
      return;
    }
    flushingRef.current = true;
    if (aliveRef.current) setSyncing(true);
    const supabase = createClient();

    /** The server accepted this tap: move it from the queue into the saved score. */
    const confirmAction = (action: PendingAction) => {
      const base = loadedRef.current;
      if (base) commitLoaded(applyPending(base, [action]));
      commitPending(pendingRef.current.slice(1));
    };

    try {
      while (pendingRef.current.length > 0 && aliveRef.current) {
        const action = pendingRef.current[0];
        let response: { data: unknown; error: unknown } | null = null;
        try {
          const call =
            action.kind === "ball"
              ? supabase.rpc("record_match_ball", action.rpc)
              : action.kind === "next_player"
                ? supabase.rpc("set_match_next_player", action.rpc)
                : supabase.rpc("undo_last_ball", action.rpc);
          const res = await withTimeout(call, RPC_TIMEOUT);
          response = { data: res.data, error: res.error };
        } catch (err) {
          console.error("Sync request failed:", err);
          if (aliveRef.current) setOnline(false);
          return;
        }

        const rpcError = response.error;
        if (rpcError) {
          const code = errorCode(rpcError);
          if (!code) {
            // Never reached the server: keep the tap and try again later.
            if (aliveRef.current) setOnline(false);
            return;
          }
          const message =
            rpcError && typeof rpcError === "object" && "message" in rpcError
              ? String((rpcError as { message?: unknown }).message ?? "")
              : "";
          if (action.kind === "next_player" && /already set/i.test(message)) {
            // A slow earlier try did reach the server. The player is already in place.
            confirmAction(action);
            continue;
          }
          // The server refused this tap. Drop the queue and reload the real score.
          commitPending([]);
          if (code === "42501") {
            await reconcile();
            return;
          }
          await reconcile();
          if (aliveRef.current) {
            setError(
              friendlyError(
                rpcError,
                "The saved balls could not be added to the score. Check the score and score them again."
              )
            );
          }
          return;
        }
        confirmAction(action);
      }

      if (aliveRef.current && pendingRef.current.length === 0) {
        setOnline(true);
        // Pull the server's own copy (exact times, saved rows) once everything is in.
        await reconcile();
      }
    } finally {
      flushingRef.current = false;
      if (aliveRef.current) setSyncing(false);
    }
  }, [commitLoaded, commitPending, reconcile]);

  // Open straight from what this phone saved, so scoring works even with no
  // internet, then catch up with the server in the background.
  useEffect(() => {
    aliveRef.current = true;

    (async () => {
      // Let the first paint finish, then open from what this phone saved.
      await Promise.resolve();
      if (!aliveRef.current) return;
      const cached = loadCachedMatch(matchId);
      if (cached) {
        loadedRef.current = cached;
        setLoaded(cached);
      }
      const queued = loadQueue(matchId);
      if (queued.length > 0) {
        pendingRef.current = queued;
        setPending(queued);
      }
      if (!isOnlineNow()) setOnline(false);

      try {
        const result = await fetchMatch();
        if (!aliveRef.current) return;
        if ("fatal" in result) {
          commitLoaded(null);
          commitPending([]);
          setFatal(result.fatal);
        } else {
          commitLoaded(result.loaded);
          setOnline(true);
          if (pendingRef.current.length > 0) void flushQueue();
        }
      } catch (err) {
        console.error("Live screen load failed:", err);
        if (!aliveRef.current) return;
        if (loadedRef.current) {
          // Saved match on this phone: keep scoring and sync when the internet returns.
          setOnline(false);
        } else {
          setFatal("We couldn't load this match. Check your connection and try again.");
        }
      } finally {
        if (aliveRef.current) setLoading(false);
      }
    })();
    return () => {
      aliveRef.current = false;
    };
  }, [fetchMatch, flushQueue, commitLoaded, commitPending, matchId]);

  // Try again as soon as the connection comes back, or when the app is reopened.
  useEffect(() => {
    const handleOnline = () => {
      setOnline(true);
      void flushQueue();
    };
    const handleOffline = () => setOnline(false);
    const handleVisible = () => {
      if (document.visibilityState === "visible" && pendingRef.current.length > 0) {
        void flushQueue();
      }
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    document.addEventListener("visibilitychange", handleVisible);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      document.removeEventListener("visibilitychange", handleVisible);
    };
  }, [flushQueue]);

  // While taps are waiting, keep retrying quietly (a weak signal often drops
  // the first try and lets the next one through).
  useEffect(() => {
    if (pending.length === 0) return;
    const timer = setInterval(() => void flushQueue(), 5000);
    return () => clearInterval(timer);
  }, [pending.length, flushQueue]);

  /** The match as it looks with the taps saved on this phone included. */
  const viewData = useMemo(
    () => (loaded ? applyPending(loaded, pending) : null),
    [loaded, pending]
  );

  const built = useMemo(() => {
    if (!viewData) return null;
    try {
      const snapshot = buildMatchSnapshot({
        match: viewData.match,
        inningsRows: viewData.inningsRows,
        ballRows: viewData.ballRows,
        players: viewData.players,
      });
      return { ok: true as const, snapshot, playerMap: indexPlayers(viewData.players) };
    } catch (err) {
      console.error("Score rebuild failed:", err);
      return { ok: false as const, message: friendlyError(err, SCORE_LOAD_ERROR) };
    }
  }, [viewData]);

  const needsOpeners = Boolean(
    viewData &&
      built?.ok &&
      !built.snapshot.first &&
      viewData.match.status !== "abandoned"
  );

  useEffect(() => {
    if (needsOpeners) router.replace(`/match/${matchId}/openers`);
  }, [needsOpeners, router, matchId]);

  async function refreshScore() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      if (pendingRef.current.length > 0) {
        // Saved taps go first; the queue reloads the real score when it is done.
        await flushQueue();
        if (aliveRef.current && pendingRef.current.length > 0 && isOnlineNow()) {
          setError("We couldn't sync the saved balls yet. We'll keep trying.");
        }
        return;
      }
      const ok = await reconcile();
      if (!ok && aliveRef.current) {
        setError("We couldn't refresh the score. Check your connection and try again.");
      }
    } finally {
      busyRef.current = false;
      if (aliveRef.current) setBusy(false);
    }
  }

  if ((loading && !loaded) || needsOpeners) {
    return <p className="py-10 text-center text-lg text-[#1e1912]/80">Loading match…</p>;
  }

  if (fatal) {
    return (
      <div className="mx-auto max-w-lg space-y-5 py-8 text-center">
        <h1 className="h-gold text-3xl">Live scoring</h1>
        <p role="alert" className="alert-error text-left">
          {fatal}
        </p>
        <Link href="/" className="btn-primary w-full">
          Back to Home
        </Link>
      </div>
    );
  }

  if (!viewData || !built) {
    return (
      <div className="mx-auto max-w-lg space-y-5 py-8 text-center">
        <p role="alert" className="alert-error text-left">
          We couldn&apos;t find this match.
        </p>
        <Link href="/" className="btn-primary w-full">
          Back to Home
        </Link>
      </div>
    );
  }

  if (!built.ok) {
    return (
      <div className="mx-auto max-w-lg space-y-5 py-8 text-center">
        <h1 className="h-gold text-3xl">Live scoring</h1>
        <p role="alert" className="alert-error text-left">
          {built.message}
        </p>
        <button type="button" onClick={() => window.location.reload()} className="btn-primary w-full">
          Reload
        </button>
        <Link href="/" className="btn-ghost w-full">
          Back to Home
        </Link>
      </div>
    );
  }

  const { match, players } = viewData;
  const snap = built.snapshot;
  const first = snap.first;
  const second = snap.second;
  const playerMap = built.playerMap;

  // Fewest overs the match can be set to from "Edit match": the overs already
  // bowled in the furthest innings can never be taken away.
  const legalByInnings = new Map<number, number>();
  for (const ball of viewData.ballRows) {
    if (ball.is_legal_ball) {
      legalByInnings.set(ball.innings, (legalByInnings.get(ball.innings) ?? 0) + 1);
    }
  }
  const maxLegalBalls = Math.max(0, ...Array.from(legalByInnings.values()));
  const minOvers = Math.max(1, Math.ceil(maxLegalBalls / 6));
  // Editing waits while scoring taps are still on their way to the server.
  const editLocked = busy || pending.length > 0;
  const editPanel = editOpen ? (
    <EditMatchPanel
      match={match}
      players={players}
      minOvers={minOvers}
      locked={editLocked}
      onClose={() => setEditOpen(false)}
      onChanged={reconcile}
    />
  ) : null;

  if (match.status === "abandoned" || !first) {
    return (
      <div className="mx-auto max-w-lg space-y-5 py-8 text-center">
        <h1 className="h-gold text-3xl">Live scoring</h1>
        <p role="alert" className="alert-error text-left">
          {match.status === "abandoned"
            ? "This match was abandoned."
            : "This match hasn't started yet."}
        </p>
        {match.status === "abandoned" && <PlayAgainButton matchId={matchId} />}
        <Link href="/" className={match.status === "abandoned" ? "btn-ghost w-full" : "btn-primary w-full"}>
          Back to Home
        </Link>
      </div>
    );
  }

  const innings: 1 | 2 = second ? 2 : 1;
  const active = second ?? first;
  const state = active.state;
  const battingTeam = active.row.batting_team;
  const bowlingTeam = active.row.bowling_team;
  const battingName = teamName(match, battingTeam);
  const bowlingName = teamName(match, bowlingTeam);

  const canUndo =
    !busy &&
    active.balls.length > 0 &&
    (innings === 2
      ? match.status === "innings_2" || match.status === "completed"
      : (match.status === "innings_1" || match.status === "break") && !second);

  const resultView = Boolean(second && second.state.endReason !== null);
  const breakView = !second && (match.status === "break" || first.state.endReason !== null);

  // Taps saved on this phone that have not reached the server yet.
  const waitingCount = pending.length;
  const syncText =
    waitingCount > 0
      ? !online
        ? `Offline — ${plural(waitingCount, "saved tap")} on this phone. Will sync when the internet returns.`
        : syncing
          ? `Syncing ${plural(waitingCount, "saved tap")}…`
          : `${plural(waitingCount, "saved tap")} waiting to sync…`
      : online
        ? null
        : "Offline — you can keep scoring. Everything will sync when the internet returns.";
  const syncBanner = syncText ? (
    <p
      role="status"
      className="rounded-2xl bg-[#c8401f]/15 px-4 py-3 text-sm font-semibold text-[#1e1912] ring-1 ring-[#c8401f]/40"
    >
      {syncText}
    </p>
  ) : null;

  // Scorer can open the scorecard at any time — during the match, at the break or after the result.
  const scorecardBlock = (
    <>
      <button
        type="button"
        onClick={() => setShowScorecard((open) => !open)}
        aria-expanded={showScorecard}
        className="btn-ghost w-full"
      >
        {showScorecard ? "Hide scorecard" : "Show scorecard"}
      </button>
      {showScorecard && (
        <MatchScorecards
          match={match}
          players={players}
          ballRows={viewData.ballRows}
          first={first}
          second={second}
        />
      )}
    </>
  );

  /* ---------------- actions ---------------- */

  async function recordBall(input: BallInput) {
    if (busyRef.current) return;
    let plan;
    try {
      plan = planBall({
        rules: active.rules,
        innings,
        state,
        ballSeq: active.balls.length + 1,
        ballId: newBallId(),
        input,
      });
    } catch (err) {
      if (err instanceof ScoringError) {
        setError(err.message);
        return;
      }
      console.error("Plan ball failed:", err);
      setError("That ball can't be scored right now. Refresh the screen and try again.");
      return;
    }

    const payload = plan.payload;
    // The row this ball will become, so the score moves at once even offline.
    const nameOf = (mpId: string | null) => (mpId ? playerMap.get(mpId)?.name ?? null : null);
    const idOf = (mpId: string | null) => (mpId ? playerMap.get(mpId)?.playerId ?? null : null);
    const legalBefore = active.balls.filter((ball) => ball.is_legal_ball).length;
    const optimisticBall: BallRow = {
      id: payload.id,
      match_id: matchId,
      innings,
      ball_seq: payload.ball_seq,
      over_no: Math.floor(legalBefore / 6),
      ball_in_over: legalBefore % 6,
      batter_id: idOf(payload.batter_mp_id),
      batter_name: nameOf(payload.batter_mp_id),
      non_striker_id: idOf(payload.non_striker_mp_id),
      non_striker_name: nameOf(payload.non_striker_mp_id),
      bowler_id: idOf(payload.bowler_mp_id),
      bowler_name: nameOf(payload.bowler_mp_id),
      runs: payload.runs,
      extra_type: payload.extra_type,
      extra_runs: payload.extra_runs,
      is_legal_ball: payload.extra_type !== "wide" && payload.extra_type !== "no_ball",
      is_wicket: payload.is_wicket,
      wicket_type: payload.wicket_type,
      fielder_id: idOf(payload.fielder_mp_id),
      fielder_name: nameOf(payload.fielder_mp_id),
      out_batter_id: idOf(payload.out_batter_mp_id),
      out_batter_name: nameOf(payload.out_batter_mp_id),
      batter_mp_id: payload.batter_mp_id,
      non_striker_mp_id: payload.non_striker_mp_id,
      bowler_mp_id: payload.bowler_mp_id,
      fielder_mp_id: payload.fielder_mp_id,
      out_batter_mp_id: payload.out_batter_mp_id,
    };
    const nextTrio = trioOf(plan.nextState);
    const optimisticInnings: InningsRow = {
      ...active.row,
      striker_mp_id: nextTrio.striker_mp_id,
      non_striker_mp_id: nextTrio.non_striker_mp_id,
      bowler_mp_id: nextTrio.bowler_mp_id,
    };
    const action: PendingBall = {
      kind: "ball",
      rpc: {
        p_match_id: matchId,
        p_innings: innings,
        p_ball: payload,
        p_next: nextTrio,
        p_next_status: plan.nextStatus,
      },
      optimistic: { ball: optimisticBall, innings: optimisticInnings, status: plan.nextStatus },
    };

    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      if (pendingRef.current.length === 0 && isOnlineNow()) {
        const supabase = createClient();
        let response: { data: unknown; error: unknown } | null = null;
        try {
          const res = await withTimeout(supabase.rpc("record_match_ball", action.rpc), RPC_TIMEOUT);
          response = { data: res.data, error: res.error };
        } catch (err) {
          console.error("Record ball failed:", err);
        }
        if (response && !response.error) {
          const result = response.data as RecordResult;
          const base = loadedRef.current;
          if (base && aliveRef.current) {
            commitLoaded({
              ...base,
              match: { ...base.match, status: result.status },
              inningsRows: replaceInnings(base.inningsRows, result.innings),
              ballRows: [...base.ballRows.filter((b) => b.id !== result.ball.id), result.ball],
            });
          }
          setPanel(null);
          return;
        }
        if (response && errorCode(response.error)) {
          // The server refused the ball, so it never happened. Reload the real score.
          await reconcile();
          if (aliveRef.current) {
            setError(
              friendlyError(response.error, "Couldn't save that ball. Check your connection and try again.")
            );
          }
          return;
        }
        // Network trouble: keep the ball on this phone and send it later.
        if (aliveRef.current) setOnline(false);
      }
      // Saved on this phone; it goes to the server in order.
      commitPending([...pendingRef.current, action]);
      setPanel(null);
    } finally {
      busyRef.current = false;
      if (aliveRef.current) setBusy(false);
      if (pendingRef.current.length > 0 && isOnlineNow()) void flushQueue();
    }
  }

  async function setNextPlayer(role: "striker" | "non_striker" | "bowler", mpId: string) {
    if (busyRef.current) return;
    const optimisticInnings: InningsRow = {
      ...active.row,
      ...(role === "striker"
        ? { striker_mp_id: mpId }
        : role === "non_striker"
          ? { non_striker_mp_id: mpId }
          : { bowler_mp_id: mpId }),
    };
    const action: PendingNextPlayer = {
      kind: "next_player",
      rpc: { p_match_id: matchId, p_innings: innings, p_role: role, p_mp_id: mpId },
      optimistic: { innings: optimisticInnings },
    };

    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      if (pendingRef.current.length === 0 && isOnlineNow()) {
        const supabase = createClient();
        let response: { data: unknown; error: unknown } | null = null;
        try {
          const res = await withTimeout(
            supabase.rpc("set_match_next_player", action.rpc),
            RPC_TIMEOUT
          );
          response = { data: res.data, error: res.error };
        } catch (err) {
          console.error("Next player failed:", err);
        }
        if (response && !response.error) {
          const row = response.data as InningsRow | null;
          const base = loadedRef.current;
          if (row && base && aliveRef.current) {
            commitLoaded({ ...base, inningsRows: replaceInnings(base.inningsRows, row) });
          }
          return;
        }
        if (response && errorCode(response.error)) {
          await reconcile();
          if (aliveRef.current) {
            setError(
              friendlyError(response.error, "Couldn't save that choice. Check your connection and try again.")
            );
          }
          return;
        }
        if (aliveRef.current) setOnline(false);
      }
      commitPending([...pendingRef.current, action]);
    } finally {
      busyRef.current = false;
      if (aliveRef.current) setBusy(false);
      if (pendingRef.current.length > 0 && isOnlineNow()) void flushQueue();
    }
  }

  async function undoLast() {
    if (busyRef.current) return;
    const remainingEvents: BallEvent[] = [];
    for (const row of active.balls.slice(0, -1)) {
      const event = ballRowToEvent(row, players);
      if (!event) {
        setError(SCORE_LOAD_ERROR);
        return;
      }
      remainingEvents.push(event);
    }

    let nextState: InningsState;
    try {
      nextState = stateForUndo(
        active.rules,
        active.openers,
        remainingEvents,
        innings === 2 ? active.state.target : null
      );
    } catch (err) {
      console.error("Undo replay failed:", err);
      setError("Couldn't undo the last ball. Refresh the screen and try again.");
      return;
    }

    const nextTrio = trioOf(nextState);
    const lastBall = active.balls[active.balls.length - 1];
    const action: PendingUndo = {
      kind: "undo",
      rpc: { p_match_id: matchId, p_innings: innings, p_next: nextTrio },
      optimistic: {
        removed_ball_id: lastBall ? lastBall.id : null,
        innings: {
          ...active.row,
          striker_mp_id: nextTrio.striker_mp_id,
          non_striker_mp_id: nextTrio.non_striker_mp_id,
          bowler_mp_id: nextTrio.bowler_mp_id,
        },
        status: innings === 2 ? "innings_2" : "innings_1",
      },
    };

    busyRef.current = true;
    setBusy(true);
    setError(null);
    setPanel(null);
    try {
      if (pendingRef.current.length === 0 && isOnlineNow()) {
        const supabase = createClient();
        let response: { data: unknown; error: unknown } | null = null;
        try {
          const res = await withTimeout(supabase.rpc("undo_last_ball", action.rpc), RPC_TIMEOUT);
          response = { data: res.data, error: res.error };
        } catch (err) {
          console.error("Undo failed:", err);
        }
        if (response && !response.error) {
          const result = response.data as UndoResult;
          const base = loadedRef.current;
          if (base && aliveRef.current) {
            commitLoaded({
              ...base,
              match: { ...base.match, status: result.status },
              inningsRows: replaceInnings(base.inningsRows, result.innings),
              ballRows: base.ballRows.filter((b) => b.id !== result.removed_ball_id),
            });
          }
          return;
        }
        if (response && errorCode(response.error)) {
          await reconcile();
          if (aliveRef.current) {
            setError(
              friendlyError(response.error, "Couldn't undo the last ball. Check your connection and try again.")
            );
          }
          return;
        }
        if (aliveRef.current) setOnline(false);
      }
      commitPending([...pendingRef.current, action]);
    } finally {
      busyRef.current = false;
      if (aliveRef.current) setBusy(false);
      if (pendingRef.current.length > 0 && isOnlineNow()) void flushQueue();
    }
  }

  /* ---------------- result screen ---------------- */

  if (second && resultView && second.state.endReason !== null) {
    const outcome = matchResult({
      firstBattingTeam: first.row.batting_team,
      first: first.state,
      second: second.state,
      chasingTeamSize: second.rules.teamSize,
      chasingAllOutAt: allOutAt(second.rules),
    });
    const firstName = teamName(match, first.row.batting_team);
    const secondName = teamName(match, second.row.batting_team);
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
      <div className="mx-auto max-w-2xl space-y-4 pb-4">
        <div>
          <p className="text-sm font-bold uppercase tracking-wider text-[#c8401f]">Match complete</p>
          <h1 className="h-gold text-2xl sm:text-3xl">
            {match.team_a_name} vs {match.team_b_name}
          </h1>
        </div>
        <MatchSteps current={5} />
        {syncBanner}
        {error && (
          <p role="alert" className="alert-error">
            {error}
          </p>
        )}
        <section className="card space-y-4 p-5 text-center">
          <div>
            <p className="text-3xl font-extrabold text-[#c8401f]">{title}</p>
            {margin && <p className="mt-1 text-xl font-bold text-[#1e1912]">{margin}</p>}
            {outcome.outcome === "tie" && (
              <p className="mt-1 text-lg text-[#1e1912]/80">Both teams finished on the same score.</p>
            )}
          </div>
          <div className="grid gap-2 text-left">
            <div className="flex items-center justify-between gap-3 rounded-xl bg-[#ece0c6]/70 px-4 py-3 ring-1 ring-[#1e1912]/12">
              <span className="min-w-0 truncate font-bold">{firstName}</span>
              <span className="shrink-0 text-lg font-extrabold text-[#c8401f]">
                {first.state.runs}/{first.state.wickets}{" "}
                <span className="text-sm font-semibold text-[#1e1912]/65">
                  ({formatOvers(first.state.legalBalls)} ov)
                </span>
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 rounded-xl bg-[#ece0c6]/70 px-4 py-3 ring-1 ring-[#1e1912]/12">
              <span className="min-w-0 truncate font-bold">{secondName}</span>
              <span className="shrink-0 text-lg font-extrabold text-[#c8401f]">
                {second.state.runs}/{second.state.wickets}{" "}
                <span className="text-sm font-semibold text-[#1e1912]/65">
                  ({formatOvers(second.state.legalBalls)} ov)
                </span>
              </span>
            </div>
          </div>
        </section>
        {scorecardBlock}
        <div className="grid gap-2">
          {canUndo && (
            <button
              type="button"
              onClick={() => void undoLast()}
              disabled={busy}
              className="btn-ghost w-full"
            >
              {busy ? "Working…" : "Undo last ball"}
            </button>
          )}
          <PlayAgainButton matchId={matchId} />
          <Link href="/" className="btn-ghost w-full">
            Back to Home
          </Link>
        </div>
      </div>
    );
  }

  /* ---------------- innings break ---------------- */

  if (breakView) {
    const target = first.state.runs + 1;
    const firstBattingName = teamName(match, first.row.batting_team);
    const reasonText =
      first.state.endReason === "all_out"
        ? "All out"
        : first.state.endReason === "overs"
          ? "Overs finished"
          : "Innings over";
    return (
      <div className="mx-auto max-w-2xl space-y-4 pb-4">
        <div>
          <p className="text-sm font-bold uppercase tracking-wider text-[#c8401f]">Innings break</p>
          <h1 className="h-gold text-2xl sm:text-3xl">
            {match.team_a_name} vs {match.team_b_name}
          </h1>
        </div>
        <MatchSteps current={5} />
        {syncBanner}
        {error && (
          <p role="alert" className="alert-error">
            {error}
          </p>
        )}
        <section className="card space-y-3 p-5 text-center">
          <p className="text-lg font-bold text-[#1e1912]">{firstBattingName} — first innings</p>
          <p className="text-5xl font-extrabold text-[#c8401f]">
            {first.state.runs}
            <span className="text-3xl text-[#1e1912]/60">/{first.state.wickets}</span>
          </p>
          <p className="text-[#1e1912]/80">
            {formatOvers(first.state.legalBalls)} overs · {reasonText}
          </p>
          <p className="mx-auto max-w-md rounded-xl bg-[#c8401f]/10 px-4 py-3 text-lg font-bold text-[#c8401f] ring-1 ring-[#c8401f]/30">
            {bowlingName} need {plural(target, "run")} to win from {plural(snap.rules.overs, "over")}
            <span className="mt-1 block text-sm font-semibold text-[#1e1912]/75">
              Required rate {(target / snap.rules.overs).toFixed(2)} an over
            </span>
          </p>
        </section>
        {scorecardBlock}
        {match.status === "break" && (
          <button
            type="button"
            onClick={() => setEditOpen((o) => !o)}
            aria-expanded={editOpen}
            className="btn-ghost w-full"
          >
            {editOpen ? "Close edit" : "Edit match"}
          </button>
        )}
        {editPanel}
        <div className="grid gap-2">
          {match.status === "break" && (
            <Link href={`/match/${matchId}/openers`} className="btn-primary w-full">
              Start the second innings
            </Link>
          )}
          {canUndo && (
            <button
              type="button"
              onClick={() => void undoLast()}
              disabled={busy}
              className="btn-ghost w-full"
            >
              {busy ? "Working…" : "Undo last ball"}
            </button>
          )}
          <Link href="/" className="btn-ghost w-full">
            Back to Home
          </Link>
        </div>
      </div>
    );
  }

  /* ---------------- live scoring ---------------- */

  const battingSquad = players.filter((p) => p.team === battingTeam);
  const bowlingSquad = players.filter((p) => p.team === bowlingTeam);

  const candidates = nextBatterCandidates({
    battingTeamPlayerIds: battingSquad.map((p) => p.mpId),
    dismissedIds: state.dismissedIds,
    strikerId: state.strikerId,
    nonStrikerId: state.nonStrikerId,
  })
    .map((id) => playerMap.get(id))
    .filter((p): p is MatchPlayerOption => Boolean(p));

  const lastLegal = [...active.events]
    .reverse()
    .find((ball) => !isIllegalDelivery(ball.extraType));
  const previousBowlerId = lastLegal?.bowlerId ?? null;
  const oversByBowler = bowlerOverCounts(active.events);
  const eligibleBowlers = selectableBowlers({
    bowlers: bowlingSquad.map((p) => p.mpId),
    balls: active.events,
    previousOverBowlerId: previousBowlerId,
    sameBowlerConsecutive: snap.rules.sameBowlerConsecutive,
    maxOversPerBowler: snap.rules.maxOversPerBowler,
  })
    .map((id) => playerMap.get(id))
    .filter((p): p is MatchPlayerOption => Boolean(p));

  const strikerName = state.strikerId ? playerMap.get(state.strikerId)?.name ?? "Striker" : "Striker";
  const nonStrikerName = state.nonStrikerId
    ? playerMap.get(state.nonStrikerId)?.name ?? "Non-striker"
    : "Non-striker";
  const slot = waitingBatterSlot(state);
  const lastOutId = state.dismissedIds[state.dismissedIds.length - 1];
  const lastOutName = lastOutId ? playerMap.get(lastOutId)?.name : undefined;
  const penalty = snap.rules.wideRuns ? 1 : 0;
  const wicketTypes = allowedWicketTypes(snap.rules, state);
  const ready = isReadyForBall(state);

  function closePanel() {
    if (!busyRef.current) setPanel(null);
  }

  function chooseWicketType(type: WicketType) {
    if (type === "run_out" && canDismissNonStriker(type) && state.nonStrikerId !== null && !state.loneBatter) {
      setPanel({ kind: "wicket_out", type });
      return;
    }
    advanceWicket(type, "striker");
  }

  function advanceWicket(type: WicketType, outBatter: OutBatter) {
    if (needsFielder(type)) {
      setPanel({ kind: "wicket_fielder", type, outBatter });
      return;
    }
    void recordBall({ runs: 0, extraType: "none", extraRuns: 0, wicket: { type, outBatter, fielderId: null } });
  }

  return (
    <div className="mx-auto max-w-2xl space-y-3 pb-6 sm:space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2 sm:gap-3">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-wider text-[#c8401f] sm:text-sm">
            Innings {innings} · Live
          </p>
          <h1 className="h-gold text-xl sm:text-3xl">
            {match.team_a_name} vs {match.team_b_name}
          </h1>
        </div>
        <div className="grid w-full grid-cols-3 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center">
          <Link
            href={`/match/${matchId}`}
            className="btn-ghost px-2! text-[13px] whitespace-nowrap sm:px-4! sm:text-sm"
          >
            Watch live
          </Link>
          <button
            type="button"
            onClick={() => setEditOpen((o) => !o)}
            aria-expanded={editOpen}
            className="btn-ghost px-2! text-[13px] whitespace-nowrap sm:px-4! sm:text-sm"
          >
            Edit match
          </button>
          <button
            type="button"
            onClick={() => void refreshScore()}
            disabled={busy}
            className="btn-ghost px-2! text-[13px] whitespace-nowrap sm:px-4! sm:text-sm"
          >
            Refresh
          </button>
        </div>
      </div>

      {syncBanner}

      {error && (
        <p role="alert" className="alert-error">
          {error}
        </p>
      )}

      {editPanel}

      <ScoreStrip
        rules={active.rules}
        innings={innings}
        snap={active}
        playerMap={playerMap}
        battingName={battingName}
        bowlingName={bowlingName}
      />

      {panel === null && needsBatter(state) && slot && (
        <section className="card space-y-3 p-4 sm:p-5">
          <div>
            <h2 className="text-xl font-bold text-[#c8401f]">
              {slot === "striker"
                ? "Who is the new batter on strike?"
                : "Who is the new batter at the other end?"}
            </h2>
            <p className="mt-1 text-sm text-[#1e1912]/70">
              {lastOutName
                ? `${lastOutName} is out. Pick the batter who comes in next.`
                : "Pick the batter who comes in next."}
            </p>
          </div>
          {candidates.length === 0 ? (
            <p className="text-[#1e1912]/80">No batters are left to come in.</p>
          ) : (
            <div className="grid gap-2 min-[420px]:grid-cols-2">
              {candidates.map((p) => (
                <PlayerButton
                  key={p.mpId}
                  player={p}
                  disabled={busy}
                  onClick={() => void setNextPlayer(slot, p.mpId)}
                />
              ))}
            </div>
          )}
        </section>
      )}

      {panel === null && !needsBatter(state) && needsBowler(state) && (
        <section className="card space-y-3 p-4 sm:p-5">
          <div>
            <h2 className="text-xl font-bold text-[#c8401f]">
              Over complete. Who bowls the next over?
            </h2>
            {previousBowlerId && playerMap.get(previousBowlerId) && (
              <p className="mt-1 text-sm text-[#1e1912]/70">
                {playerMap.get(previousBowlerId)?.name} has finished the over.
              </p>
            )}
          </div>
          {eligibleBowlers.length === 0 ? (
            <p className="text-[#1e1912]/80">
              No eligible bowler is available for the next over. Undo the last ball or check the
              match rules.
            </p>
          ) : (
            <div className="grid gap-2 min-[420px]:grid-cols-2">
              {eligibleBowlers.map((p) => (
                <PlayerButton
                  key={p.mpId}
                  player={p}
                  note={`${plural(oversByBowler[p.mpId] ?? 0, "over")} bowled`}
                  disabled={busy}
                  onClick={() => void setNextPlayer("bowler", p.mpId)}
                />
              ))}
            </div>
          )}
        </section>
      )}

      {panel === null && ready && (
        <section className="card space-y-3 p-4 sm:p-5" aria-label="Scoring pad">
          <div className="grid grid-cols-5 gap-2">
            {RUN_CHOICES.map((runs) => (
              <button
                key={runs}
                type="button"
                disabled={busy}
                aria-label={runs === 0 ? "Dot ball, no runs" : plural(runs, "run")}
                onClick={() =>
                  void recordBall({ runs, extraType: "none", extraRuns: 0, wicket: null })
                }
                className={`flex min-h-16 items-center justify-center rounded-xl bg-[#fffaf0] text-3xl font-extrabold ring-1 ring-[#1e1912] shadow-[0_2px_0_0_#1e1912] transition-all hover:bg-[#f3e8d0] active:translate-y-0.5 active:shadow-none disabled:cursor-not-allowed disabled:opacity-45 ${
                  runs >= 4 ? "text-[#c8401f]" : "text-[#1e1912]"
                }`}
              >
                {runs}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void recordBall({ runs: 0, extraType: "wide", extraRuns: penalty, wicket: null })
              }
              className="flex min-h-16 flex-col items-center justify-center rounded-xl bg-[#fffaf0] px-2 text-base font-extrabold text-[#1e1912] ring-1 ring-[#1e1912] shadow-[0_2px_0_0_#1e1912] transition-all hover:bg-[#f3e8d0] active:translate-y-0.5 active:shadow-none disabled:cursor-not-allowed disabled:opacity-45"
            >
              <span>Wide</span>
              <span className="text-[11px] font-semibold text-[#1e1912]/60">
                {penalty > 0 ? "+1 run · re-bowled" : "re-bowled"}
              </span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setPanel({ kind: "no_ball" })}
              className="flex min-h-16 flex-col items-center justify-center rounded-xl bg-[#fffaf0] px-2 text-base font-extrabold text-[#1e1912] ring-1 ring-[#1e1912] shadow-[0_2px_0_0_#1e1912] transition-all hover:bg-[#f3e8d0] active:translate-y-0.5 active:shadow-none disabled:cursor-not-allowed disabled:opacity-45"
            >
              <span>No Ball</span>
              <span className="text-[11px] font-semibold text-[#1e1912]/60">
                {penalty > 0 ? "1 run + bat runs" : "bat runs"}
              </span>
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void recordBall({
                  runs: 0,
                  extraType: "none",
                  extraRuns: 0,
                  wicket: { type: "rule_out", outBatter: "striker", fielderId: null },
                })
              }
              className="flex min-h-16 flex-col items-center justify-center rounded-xl bg-[#fffaf0] px-2 text-base font-extrabold text-[#c8401f] ring-1 ring-[#c8401f] shadow-[0_2px_0_0_#c8401f] transition-all hover:bg-[#c8401f]/10 active:translate-y-0.5 active:shadow-none disabled:cursor-not-allowed disabled:opacity-45"
            >
              <span>Rule out</span>
              <span className="text-[11px] font-semibold text-[#1e1912]/65">one tap out</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setPanel({ kind: "wicket_type" })}
              className="btn-danger min-h-16 w-full text-lg"
            >
              Wicket
            </button>
          </div>
        </section>
      )}

      {panel !== null && ready && panel.kind === "no_ball" && (
        <PanelShell
          title="No ball"
          hint={
            penalty > 0
              ? "1 run is added for the no-ball. Now pick how many runs the batter scored. The ball is bowled again."
              : "The ball is bowled again. Pick how many runs the batter scored."
          }
          onCancel={closePanel}
          busy={busy}
        >
          <p className="text-xs font-bold uppercase tracking-wider text-[#1e1912]/60">
            Runs scored by the batter
          </p>
          <div className="grid grid-cols-5 gap-2">
            {RUN_CHOICES.map((runs) => (
              <ChoiceButton
                key={runs}
                label={String(runs)}
                sub={`${runs + penalty} total`}
                disabled={busy}
                onClick={() =>
                  void recordBall({
                    runs,
                    extraType: "no_ball",
                    extraRuns: penalty,
                    wicket: null,
                  })
                }
              />
            ))}
          </div>
        </PanelShell>
      )}

      {panel?.kind === "wicket_type" && ready && (
        <PanelShell
          title="Wicket"
          hint={
            state.freeHitActive
              ? "Free hit: only a run out is possible on this ball."
              : "How was the batter out?"
          }
          onCancel={closePanel}
          busy={busy}
        >
          <div className="grid grid-cols-2 gap-2 min-[420px]:grid-cols-3">
            {wicketTypes.map((type) => (
              <ChoiceButton
                key={type}
                label={WICKET_LABELS[type]}
                disabled={busy}
                onClick={() => chooseWicketType(type)}
              />
            ))}
          </div>
        </PanelShell>
      )}

      {panel?.kind === "wicket_out" && ready && (
        <PanelShell
          title="Run out — who is out?"
          hint="Pick the batter who was run out."
          onCancel={closePanel}
          busy={busy}
        >
          <div className="grid gap-2 min-[420px]:grid-cols-2">
            <ChoiceButton
              label={`${strikerName} (striker)`}
              disabled={busy}
              onClick={() => advanceWicket(panel.type, "striker")}
            />
            {state.nonStrikerId && (
              <ChoiceButton
                label={`${nonStrikerName} (non-striker)`}
                disabled={busy}
                onClick={() => advanceWicket(panel.type, "non_striker")}
              />
            )}
          </div>
        </PanelShell>
      )}

      {panel?.kind === "wicket_fielder" && ready && (
        <PanelShell
          title="Who made the play?"
          hint={`${WICKET_LABELS[panel.type]} — pick the fielder from ${bowlingName}.`}
          onCancel={closePanel}
          busy={busy}
        >
          <div className="grid gap-2 min-[420px]:grid-cols-2">
            {panel.type === "run_out" && (
              <ChoiceButton
                label="Direct hit"
                sub="no fielder"
                disabled={busy}
                onClick={() =>
                  void recordBall({
                    runs: 0,
                    extraType: "none",
                    extraRuns: 0,
                    wicket: { type: panel.type, outBatter: panel.outBatter, fielderId: null },
                  })
                }
              />
            )}
            {bowlingSquad.map((p) => (
              <PlayerButton
                key={p.mpId}
                player={p}
                disabled={busy}
                onClick={() =>
                  void recordBall({
                    runs: 0,
                    extraType: "none",
                    extraRuns: 0,
                    wicket: { type: panel.type, outBatter: panel.outBatter, fielderId: p.mpId },
                  })
                }
              />
            ))}
          </div>
        </PanelShell>
      )}

      {scorecardBlock}

      <button
        type="button"
        onClick={() => void undoLast()}
        disabled={!canUndo}
        className="btn-ghost w-full"
      >
        {busy ? "Working…" : "Undo last ball"}
      </button>
    </div>
  );
}
