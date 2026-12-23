"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MatchSteps } from "@/components/MatchSteps";
import { PlayerAvatar } from "@/components/PlayerAvatar";
import { getCurrentUser, isAdminUser } from "@/lib/auth";
import { friendlyError } from "@/lib/errors";
import { teamName, type LineupRow, type Match, type MatchStatus } from "@/lib/matches";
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
interface RawLoaded {
  match: Match;
  players: MatchPlayerOption[];
  inningsRows: InningsRow[];
  ballRows: BallRow[];
}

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
  | { kind: "wide" }
  | { kind: "no_ball" }
  | { kind: "bye" }
  | { kind: "leg_bye" }
  | { kind: "wicket_type" }
  | { kind: "wicket_out"; type: WicketType }
  | { kind: "wicket_fielder"; type: WicketType; outBatter: OutBatter };

const RUN_CHOICES = [0, 1, 2, 3, 4, 5, 6];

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
      className="flex min-h-16 items-center gap-3 rounded-2xl bg-[#06231b]/70 p-3 text-left text-[#f5efdf] ring-1 ring-white/15 transition-colors hover:bg-[#114232] disabled:cursor-not-allowed disabled:opacity-45"
    >
      <PlayerAvatar name={player.name} photoUrl={player.photoUrl} size="sm" />
      <span className="min-w-0">
        <span className="block truncate text-base font-extrabold sm:text-lg">{player.name}</span>
        {note && <span className="block text-xs font-semibold text-[#f5efdf]/65">{note}</span>}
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
    plain: "bg-[#0b3226] text-[#f5efdf] ring-white/15 hover:bg-[#114232]",
    gold: "bg-[#d4a84b] text-[#06231b] ring-[#d4a84b] hover:bg-[#b8893a]",
    danger: "bg-[var(--color-danger)] text-white ring-red-400/40 hover:brightness-110",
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
        <h2 className="text-xl font-bold text-[#d4a84b]">{title}</h2>
        {hint && <p className="mt-1 text-sm text-[#f5efdf]/70">{hint}</p>}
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
  const bowlerOvers = state.bowlerId ? bowlerOverCounts(events)[state.bowlerId] ?? 0 : 0;

  return (
    <section className="card space-y-4 p-4 sm:p-5" aria-label="Score">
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
          Run rate {runRate(state).toFixed(2)}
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
/* Main screen                                                         */
/* ------------------------------------------------------------------ */

export function MatchLive({ matchId }: { matchId: string }) {
  const router = useRouter();
  const [loaded, setLoaded] = useState<RawLoaded | null>(null);
  const [loading, setLoading] = useState(true);
  const [fatal, setFatal] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const aliveRef = useRef(true);
  const busyRef = useRef(false);

  const fetchMatch = useCallback(async (): Promise<{ loaded: RawLoaded } | { fatal: string }> => {
    const supabase = createClient();
    const user = await getCurrentUser(supabase);
    const { data: matchData, error: matchError } = await withTimeout(
      supabase.from("matches").select("*").eq("id", matchId).maybeSingle()
    );
    if (matchError) throw matchError;
    if (!matchData) return { fatal: "We couldn't find this match." };
    const match = matchData as Match;

    const admin = await isAdminUser(supabase, user);
    if (!user || (match.scorer_id !== user.id && !admin)) {
      return {
        fatal:
          "This match was started on another device. Only the phone that started it can score it.",
      };
    }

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

  useEffect(() => {
    aliveRef.current = true;
    (async () => {
      try {
        const result = await fetchMatch();
        if (!aliveRef.current) return;
        if ("fatal" in result) setFatal(result.fatal);
        else setLoaded(result.loaded);
      } catch (err) {
        console.error("Live screen load failed:", err);
        if (aliveRef.current) {
          setFatal("We couldn't load this match. Check your connection and try again.");
        }
      } finally {
        if (aliveRef.current) setLoading(false);
      }
    })();
    return () => {
      aliveRef.current = false;
    };
  }, [fetchMatch]);

  /** Reload everything from the database (after an error or a manual refresh). */
  const reconcile = useCallback(async (): Promise<boolean> => {
    try {
      const result = await fetchMatch();
      if (!aliveRef.current) return true;
      if ("fatal" in result) {
        setLoaded(null);
        setFatal(result.fatal);
      } else {
        setLoaded(result.loaded);
      }
      return true;
    } catch (err) {
      console.error("Score refresh failed:", err);
      return false;
    }
  }, [fetchMatch]);

  const built = useMemo(() => {
    if (!loaded) return null;
    try {
      const snapshot = buildMatchSnapshot({
        match: loaded.match,
        inningsRows: loaded.inningsRows,
        ballRows: loaded.ballRows,
        players: loaded.players,
      });
      return { ok: true as const, snapshot, playerMap: indexPlayers(loaded.players) };
    } catch (err) {
      console.error("Score rebuild failed:", err);
      return { ok: false as const, message: friendlyError(err, SCORE_LOAD_ERROR) };
    }
  }, [loaded]);

  const needsOpeners = Boolean(
    loaded &&
      built?.ok &&
      !built.snapshot.first &&
      loaded.match.status !== "abandoned"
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
      const ok = await reconcile();
      if (!ok && aliveRef.current) {
        setError("We couldn't refresh the score. Check your connection and try again.");
      }
    } finally {
      busyRef.current = false;
      if (aliveRef.current) setBusy(false);
    }
  }

  if (loading || needsOpeners) {
    return <p className="py-10 text-center text-lg text-[#f5efdf]/80">Loading match…</p>;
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

  if (!loaded || !built) {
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

  const { match, players } = loaded;
  const snap = built.snapshot;
  const first = snap.first;
  const second = snap.second;
  const playerMap = built.playerMap;

  if (match.status === "abandoned" || !first) {
    return (
      <div className="mx-auto max-w-lg space-y-5 py-8 text-center">
        <h1 className="h-gold text-3xl">Live scoring</h1>
        <p role="alert" className="alert-error text-left">
          {match.status === "abandoned"
            ? "This match was abandoned."
            : "This match hasn't started yet."}
        </p>
        <Link href="/" className="btn-primary w-full">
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

  /* ---------------- actions ---------------- */

  async function recordBall(input: BallInput) {
    if (busyRef.current) return;
    let plan;
    try {
      plan = planBall({
        rules: snap.rules,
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

    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const supabase = createClient();
      const { data, error: rpcError } = await withTimeout(
        supabase.rpc("record_match_ball", {
          p_match_id: matchId,
          p_innings: innings,
          p_ball: plan.payload,
          p_next: trioOf(plan.nextState),
          p_next_status: plan.nextStatus,
        })
      );
      if (rpcError) {
        await reconcile();
        if (aliveRef.current) {
          setError(
            friendlyError(rpcError, "Couldn't save that ball. Check your connection and try again.")
          );
        }
        return;
      }
      const result = data as RecordResult;
      if (!aliveRef.current) return;
      setLoaded((prev) =>
        prev
          ? {
              ...prev,
              match: { ...prev.match, status: result.status },
              inningsRows: replaceInnings(prev.inningsRows, result.innings),
              ballRows: [...prev.ballRows.filter((b) => b.id !== result.ball.id), result.ball],
            }
          : prev
      );
      setPanel(null);
    } catch (err) {
      console.error("Record ball failed:", err);
      await reconcile();
      if (aliveRef.current) {
        setError(
          friendlyError(err, "Couldn't save that ball. Check your connection and try again.")
        );
      }
    } finally {
      busyRef.current = false;
      if (aliveRef.current) setBusy(false);
    }
  }

  async function setNextPlayer(role: "striker" | "non_striker" | "bowler", mpId: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const supabase = createClient();
      const { data, error: rpcError } = await withTimeout(
        supabase.rpc("set_match_next_player", {
          p_match_id: matchId,
          p_innings: innings,
          p_role: role,
          p_mp_id: mpId,
        })
      );
      if (rpcError) {
        await reconcile();
        if (aliveRef.current) {
          setError(
            friendlyError(rpcError, "Couldn't save that choice. Check your connection and try again.")
          );
        }
        return;
      }
      if (data && aliveRef.current) {
        const row = data as InningsRow;
        setLoaded((prev) =>
          prev ? { ...prev, inningsRows: replaceInnings(prev.inningsRows, row) } : prev
        );
      }
    } catch (err) {
      console.error("Next player failed:", err);
      await reconcile();
      if (aliveRef.current) {
        setError(
          friendlyError(err, "Couldn't save that choice. Check your connection and try again.")
        );
      }
    } finally {
      busyRef.current = false;
      if (aliveRef.current) setBusy(false);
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
        snap.rules,
        active.openers,
        remainingEvents,
        innings === 2 ? active.state.target : null
      );
    } catch (err) {
      console.error("Undo replay failed:", err);
      setError("Couldn't undo the last ball. Refresh the screen and try again.");
      return;
    }

    busyRef.current = true;
    setBusy(true);
    setError(null);
    setPanel(null);
    try {
      const supabase = createClient();
      const { data, error: rpcError } = await withTimeout(
        supabase.rpc("undo_last_ball", {
          p_match_id: matchId,
          p_innings: innings,
          p_next: trioOf(nextState),
        })
      );
      if (rpcError) {
        await reconcile();
        if (aliveRef.current) {
          setError(
            friendlyError(rpcError, "Couldn't undo the last ball. Check your connection and try again.")
          );
        }
        return;
      }
      const result = data as UndoResult;
      if (!aliveRef.current) return;
      setLoaded((prev) =>
        prev
          ? {
              ...prev,
              match: { ...prev.match, status: result.status },
              inningsRows: replaceInnings(prev.inningsRows, result.innings),
              ballRows: prev.ballRows.filter((b) => b.id !== result.removed_ball_id),
            }
          : prev
      );
    } catch (err) {
      console.error("Undo failed:", err);
      await reconcile();
      if (aliveRef.current) {
        setError(
          friendlyError(err, "Couldn't undo the last ball. Check your connection and try again.")
        );
      }
    } finally {
      busyRef.current = false;
      if (aliveRef.current) setBusy(false);
    }
  }

  /* ---------------- result screen ---------------- */

  if (second && resultView && second.state.endReason !== null) {
    const outcome = matchResult({
      firstBattingTeam: first.row.batting_team,
      first: first.state,
      second: second.state,
      chasingTeamSize: snap.rules.teamSize,
      chasingAllOutAt: allOutAt(snap.rules),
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
          <p className="text-sm font-bold uppercase tracking-wider text-[#d4a84b]">Match complete</p>
          <h1 className="h-gold text-2xl sm:text-3xl">
            {match.team_a_name} vs {match.team_b_name}
          </h1>
        </div>
        <MatchSteps current={5} />
        {error && (
          <p role="alert" className="alert-error">
            {error}
          </p>
        )}
        <section className="card space-y-4 p-5 text-center">
          <div>
            <p className="text-3xl font-extrabold text-[#d4a84b]">{title}</p>
            {margin && <p className="mt-1 text-xl font-bold text-[#f5efdf]">{margin}</p>}
            {outcome.outcome === "tie" && (
              <p className="mt-1 text-lg text-[#f5efdf]/80">Both teams finished on the same score.</p>
            )}
          </div>
          <div className="grid gap-2 text-left">
            <div className="flex items-center justify-between gap-3 rounded-xl bg-[#06231b]/70 px-4 py-3 ring-1 ring-white/10">
              <span className="min-w-0 truncate font-bold">{firstName}</span>
              <span className="shrink-0 text-lg font-extrabold text-[#d4a84b]">
                {first.state.runs}/{first.state.wickets}{" "}
                <span className="text-sm font-semibold text-[#f5efdf]/65">
                  ({formatOvers(first.state.legalBalls)} ov)
                </span>
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 rounded-xl bg-[#06231b]/70 px-4 py-3 ring-1 ring-white/10">
              <span className="min-w-0 truncate font-bold">{secondName}</span>
              <span className="shrink-0 text-lg font-extrabold text-[#d4a84b]">
                {second.state.runs}/{second.state.wickets}{" "}
                <span className="text-sm font-semibold text-[#f5efdf]/65">
                  ({formatOvers(second.state.legalBalls)} ov)
                </span>
              </span>
            </div>
          </div>
        </section>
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
          <Link href="/" className="btn-primary w-full">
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
          <p className="text-sm font-bold uppercase tracking-wider text-[#d4a84b]">Innings break</p>
          <h1 className="h-gold text-2xl sm:text-3xl">
            {match.team_a_name} vs {match.team_b_name}
          </h1>
        </div>
        <MatchSteps current={5} />
        {error && (
          <p role="alert" className="alert-error">
            {error}
          </p>
        )}
        <section className="card space-y-3 p-5 text-center">
          <p className="text-lg font-bold text-[#f5efdf]">{firstBattingName} — first innings</p>
          <p className="text-5xl font-extrabold text-[#d4a84b]">
            {first.state.runs}
            <span className="text-3xl text-[#f5efdf]/60">/{first.state.wickets}</span>
          </p>
          <p className="text-[#f5efdf]/80">
            {formatOvers(first.state.legalBalls)} overs · {reasonText}
          </p>
          <p className="mx-auto max-w-md rounded-xl bg-[#d4a84b]/10 px-4 py-3 text-lg font-bold text-[#d4a84b] ring-1 ring-[#d4a84b]/30">
            {bowlingName} need {plural(target, "run")} to win from {plural(snap.rules.overs, "over")}.
          </p>
        </section>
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

  const extraButtons: { panel: Panel; label: string; sub?: string }[] = [
    { panel: { kind: "wide" }, label: "Wide", sub: "re-bowled" },
    { panel: { kind: "no_ball" }, label: "No Ball", sub: "re-bowled" },
    { panel: { kind: "bye" }, label: "Bye" },
    { panel: { kind: "leg_bye" }, label: "Leg Bye" },
  ];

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
    <div className="mx-auto max-w-2xl space-y-4 pb-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-bold uppercase tracking-wider text-[#d4a84b]">
            Innings {innings} · Live
          </p>
          <h1 className="h-gold text-2xl sm:text-3xl">
            {match.team_a_name} vs {match.team_b_name}
          </h1>
        </div>
        <button
          type="button"
          onClick={() => void refreshScore()}
          disabled={busy}
          className="btn-ghost min-h-12 px-4 text-sm"
        >
          Refresh
        </button>
      </div>

      {error && (
        <p role="alert" className="alert-error">
          {error}
        </p>
      )}

      <ScoreStrip
        rules={snap.rules}
        innings={innings}
        snap={active}
        playerMap={playerMap}
        battingName={battingName}
        bowlingName={bowlingName}
      />

      {panel === null && needsBatter(state) && slot && (
        <section className="card space-y-3 p-4 sm:p-5">
          <div>
            <h2 className="text-xl font-bold text-[#d4a84b]">
              {slot === "striker"
                ? "Who is the new batter on strike?"
                : "Who is the new batter at the other end?"}
            </h2>
            <p className="mt-1 text-sm text-[#f5efdf]/70">
              {lastOutName
                ? `${lastOutName} is out. Pick the batter who comes in next.`
                : "Pick the batter who comes in next."}
            </p>
          </div>
          {candidates.length === 0 ? (
            <p className="text-[#f5efdf]/80">No batters are left to come in.</p>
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
            <h2 className="text-xl font-bold text-[#d4a84b]">
              Over complete. Who bowls the next over?
            </h2>
            {previousBowlerId && playerMap.get(previousBowlerId) && (
              <p className="mt-1 text-sm text-[#f5efdf]/70">
                {playerMap.get(previousBowlerId)?.name} has finished the over.
              </p>
            )}
          </div>
          {eligibleBowlers.length === 0 ? (
            <p className="text-[#f5efdf]/80">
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
          <div className="grid grid-cols-4 gap-2">
            {RUN_CHOICES.map((runs) => (
              <button
                key={runs}
                type="button"
                disabled={busy}
                aria-label={runs === 0 ? "Dot ball, no runs" : plural(runs, "run")}
                onClick={() =>
                  void recordBall({ runs, extraType: "none", extraRuns: 0, wicket: null })
                }
                className={`flex min-h-16 items-center justify-center rounded-2xl bg-[#0b3226] text-3xl font-extrabold ring-1 ring-white/15 transition-colors hover:bg-[#114232] disabled:cursor-not-allowed disabled:opacity-45 ${
                  runs >= 4 ? "text-[#d4a84b]" : "text-[#f5efdf]"
                }`}
              >
                {runs}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {extraButtons.map((item) => (
              <button
                key={item.label}
                type="button"
                disabled={busy}
                onClick={() => setPanel(item.panel)}
                className="flex min-h-16 flex-col items-center justify-center rounded-2xl bg-white/5 px-2 text-base font-extrabold text-[#f5efdf] ring-1 ring-white/15 transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <span>{item.label}</span>
                {item.sub && (
                  <span className="text-[11px] font-semibold text-[#f5efdf]/60">{item.sub}</span>
                )}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => setPanel({ kind: "wicket_type" })}
            className="btn-danger min-h-16 w-full text-lg"
          >
            Wicket
          </button>
        </section>
      )}

      {panel !== null && ready && panel.kind === "wide" && (
        <PanelShell
          title="Wide"
          hint={
            penalty > 0
              ? "The ball is bowled again. Pick the total runs added to the score."
              : "No automatic run for a wide in this match. The ball is still bowled again."
          }
          onCancel={closePanel}
          busy={busy}
        >
          <div className="grid grid-cols-2 gap-2 min-[420px]:grid-cols-3">
            {[0, 1, 2, 3, 4].map((added) => (
              <ChoiceButton
                key={added}
                label={added === 0 ? (penalty > 0 ? "Just the wide" : "No runs") : `+${plural(added, "run")}`}
                sub={`+${penalty + added} to the total`}
                disabled={busy}
                onClick={() =>
                  void recordBall({ runs: 0, extraType: "wide", extraRuns: penalty + added, wicket: null })
                }
              />
            ))}
          </div>
        </PanelShell>
      )}

      {panel !== null && ready && panel.kind === "no_ball" && (
        <PanelShell
          title="No ball"
          hint={
            penalty > 0
              ? "The ball is bowled again and 1 run is added for the no-ball. Pick any runs scored off the bat."
              : "The ball is bowled again. Pick any runs scored off the bat."
          }
          onCancel={closePanel}
          busy={busy}
        >
          <div>
            <p className="mb-1.5 text-xs font-bold uppercase tracking-wider text-[#f5efdf]/60">
              Runs off the bat
            </p>
            <div className="grid grid-cols-4 gap-2">
              {RUN_CHOICES.map((runs) => (
                <ChoiceButton
                  key={runs}
                  label={String(runs)}
                  sub={runs === 0 ? "no bat" : `+${runs + penalty} total`}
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
          </div>
          <div>
            <p className="mb-1.5 text-xs font-bold uppercase tracking-wider text-[#f5efdf]/60">
              Byes run (batter did not hit it)
            </p>
            <div className="grid grid-cols-4 gap-2">
              {[1, 2, 3, 4].map((byes) => (
                <ChoiceButton
                  key={byes}
                  label={String(byes)}
                  sub={`+${byes + penalty} total`}
                  disabled={busy}
                  onClick={() =>
                    void recordBall({
                      runs: 0,
                      extraType: "no_ball",
                      extraRuns: penalty + byes,
                      wicket: null,
                    })
                  }
                />
              ))}
            </div>
          </div>
        </PanelShell>
      )}

      {(panel?.kind === "bye" || panel?.kind === "leg_bye") && ready && (
        <PanelShell
          title={panel.kind === "bye" ? "Bye" : "Leg bye"}
          hint="The ball is legal and the batters ran. Pick how many runs were run."
          onCancel={closePanel}
          busy={busy}
        >
          <div className="grid grid-cols-4 gap-2">
            {[1, 2, 3, 4].map((runs) => (
              <ChoiceButton
                key={runs}
                label={String(runs)}
                sub={plural(runs, "run")}
                disabled={busy}
                onClick={() =>
                  void recordBall({
                    runs: 0,
                    extraType: panel.kind === "bye" ? "bye" : "leg_bye",
                    extraRuns: runs,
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
