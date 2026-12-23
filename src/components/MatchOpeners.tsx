"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MatchSteps } from "@/components/MatchSteps";
import { PlayerAvatar } from "@/components/PlayerAvatar";
import { getCurrentUser, isAdminUser } from "@/lib/auth";
import { friendlyError } from "@/lib/errors";
import { otherSide, teamName, type LineupRow, type Match, type Side } from "@/lib/matches";
import { battingFirst } from "@/lib/scoring/engine";
import {
  buildMatchPlayers,
  type InningsRow,
  type LeaguePlayerLite,
  type MatchPlayerOption,
} from "@/lib/scoring/match";
import { createClient, withTimeout } from "@/lib/supabase/client";

interface Loaded {
  match: Match;
  players: MatchPlayerOption[];
  innings: InningsRow[];
  firstScore: { runs: number; wickets: number } | null;
}

type View =
  | { kind: "wait" }
  | { kind: "redirect" }
  | { kind: "message"; message: string }
  | { kind: "notReady"; text: string; href: string; label: string }
  | {
      kind: "openers";
      innings: 1 | 2;
      battingTeam: Side;
      bowlingTeam: Side;
      firstBattingTeam: Side | null;
    };

interface Picks {
  key: string;
  striker: string | null;
  nonStriker: string | null;
  bowler: string | null;
}

function PickButton({
  player,
  selected,
  disabled,
  onPick,
}: {
  player: MatchPlayerOption;
  selected: boolean;
  disabled: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      disabled={disabled}
      onClick={onPick}
      className={`flex min-h-16 items-center gap-3 rounded-2xl p-3 text-left ring-1 transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
        selected
          ? "bg-[#d4a84b] text-[#06231b] ring-[#d4a84b]"
          : "bg-[#06231b]/70 text-[#f5efdf] ring-white/15 hover:bg-[#114232]"
      }`}
    >
      <PlayerAvatar name={player.name} photoUrl={player.photoUrl} size="sm" />
      <span className="min-w-0">
        <span className="block truncate text-base font-extrabold sm:text-lg">{player.name}</span>
        {player.isCaptain && (
          <span
            className={`block text-xs font-bold uppercase tracking-wider ${
              selected ? "text-[#06231b]/70" : "text-[#d4a84b]"
            }`}
          >
            Captain
          </span>
        )}
      </span>
    </button>
  );
}

/**
 * Step 4: pick the two batters and the bowler for the first ball of an
 * innings. Saving is one database call that also marks the innings started,
 * so a double tap can never overwrite the openers.
 */
export function MatchOpeners({ matchId }: { matchId: string }) {
  const router = useRouter();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [loading, setLoading] = useState(true);
  const [fatal, setFatal] = useState<string | null>(null);
  const [picks, setPicks] = useState<Picks | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const supabase = createClient();
        const user = await getCurrentUser(supabase);
        const { data: matchData, error: matchError } = await withTimeout(
          supabase.from("matches").select("*").eq("id", matchId).maybeSingle()
        );
        if (matchError) throw matchError;
        if (cancelled) return;
        if (!matchData) {
          setFatal("We couldn't find this match.");
          return;
        }
        const loadedMatch = matchData as Match;
        const admin = await isAdminUser(supabase, user);
        if (!user || (loadedMatch.scorer_id !== user.id && !admin)) {
          setFatal(
            "This match was started on another device. Only the phone that started it can choose the openers."
          );
          return;
        }

        const [
          { data: lineupRows, error: lineupError },
          { data: playerRows, error: playersError },
          { data: inningsRows, error: inningsError },
        ] = await Promise.all([
          withTimeout(
            supabase
              .from("match_players")
              .select("id, player_id, guest_name, team, is_captain")
              .eq("match_id", matchId)
          ),
          withTimeout(supabase.from("players").select("id, name, photo_url")),
          withTimeout(supabase.from("match_innings").select("*").eq("match_id", matchId)),
        ]);
        if (lineupError) throw lineupError;
        if (playersError) throw playersError;
        if (inningsError) throw inningsError;
        if (cancelled) return;

        const roster = buildMatchPlayers(
          (lineupRows ?? []) as LineupRow[],
          (playerRows ?? []) as LeaguePlayerLite[]
        );
        const innings = (inningsRows ?? []) as InningsRow[];

        // First-innings total (for the target shown before the chase starts).
        let firstScore: { runs: number; wickets: number } | null = null;
        if (innings.some((row) => row.innings === 1)) {
          const { data: ballRows, error: ballError } = await withTimeout(
            supabase
              .from("balls")
              .select("runs, extra_runs, is_wicket")
              .eq("match_id", matchId)
              .eq("innings", 1)
          );
          if (ballError) throw ballError;
          if (cancelled) return;
          const list = (ballRows ?? []) as {
            runs: number;
            extra_runs: number;
            is_wicket: boolean;
          }[];
          firstScore = {
            runs: list.reduce((sum, ball) => sum + ball.runs + ball.extra_runs, 0),
            wickets: list.filter((ball) => ball.is_wicket).length,
          };
        }

        setLoaded({ match: loadedMatch, players: roster, innings, firstScore });
      } catch (err) {
        console.error("Openers load failed:", err);
        if (!cancelled) {
          setFatal("We couldn't load this match. Check your connection and try again.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [matchId]);

  const view = useMemo<View>(() => {
    if (!loaded) return { kind: "wait" };
    const { match, innings } = loaded;
    const inn1 = innings.find((row) => row.innings === 1) ?? null;
    const inn2 = innings.find((row) => row.innings === 2) ?? null;

    if (match.status === "abandoned") {
      return { kind: "message", message: "This match was abandoned." };
    }
    if (match.status === "completed" || match.status === "innings_2") {
      return inn2
        ? { kind: "redirect" }
        : { kind: "message", message: "This match has already moved on." };
    }
    if (match.status === "innings_1") {
      return inn1
        ? { kind: "redirect" }
        : { kind: "message", message: "This match has already moved on." };
    }
    if (match.status === "break") {
      if (inn2) return { kind: "redirect" };
      if (!inn1) return { kind: "message", message: "There is no first innings to follow." };
      return {
        kind: "openers",
        innings: 2,
        battingTeam: inn1.bowling_team,
        bowlingTeam: inn1.batting_team,
        firstBattingTeam: inn1.batting_team,
      };
    }

    // Setup / toss: the coin must be done first.
    if (match.status !== "toss" || !match.toss_done) {
      return {
        kind: "notReady",
        text: "Finish the toss first, then choose the openers.",
        href: `/match/${match.id}/toss`,
        label: "Go to Toss",
      };
    }
    if (inn1) return { kind: "redirect" };
    const bat = battingFirst(match);
    if (!bat) {
      return {
        kind: "notReady",
        text: "Finish the toss first, then choose the openers.",
        href: `/match/${match.id}/toss`,
        label: "Go to Toss",
      };
    }
    return {
      kind: "openers",
      innings: 1,
      battingTeam: bat,
      bowlingTeam: otherSide(bat),
      firstBattingTeam: null,
    };
  }, [loaded]);

  useEffect(() => {
    if (view.kind === "redirect") router.replace(`/match/${matchId}/live`);
  }, [view, router, matchId]);

  const openersKey =
    view.kind === "openers" ? `${view.innings}:${view.battingTeam}` : null;
  const activePicks: Picks =
    picks && picks.key === openersKey
      ? picks
      : { key: openersKey ?? "", striker: null, nonStriker: null, bowler: null };

  function updatePicks(patch: Partial<Omit<Picks, "key">>) {
    if (!openersKey) return;
    setPicks({ ...activePicks, ...patch, key: openersKey });
    setError(null);
  }

  async function startInnings(innings: 1 | 2) {
    if (busy) return;
    const { striker, nonStriker, bowler } = activePicks;
    if (!striker || !nonStriker || !bowler) return;
    setBusy(true);
    setError(null);
    try {
      const supabase = createClient();
      const { error: rpcError } = await withTimeout(
        supabase.rpc("start_match_innings", {
          p_match_id: matchId,
          p_innings: innings,
          p_striker_mp: striker,
          p_non_striker_mp: nonStriker,
          p_bowler_mp: bowler,
        })
      );
      if (rpcError) {
        setError(
          friendlyError(rpcError, "Couldn't start the innings. Refresh the screen and try again.")
        );
        return;
      }
      router.push(`/match/${matchId}/live`);
    } catch (err) {
      console.error("Start innings failed:", err);
      setError(
        friendlyError(err, "Couldn't start the innings. Check your connection and try again.")
      );
    } finally {
      setBusy(false);
    }
  }

  if (loading || view.kind === "wait" || view.kind === "redirect") {
    return <p className="py-10 text-center text-lg text-[#f5efdf]/80">Loading openers…</p>;
  }

  if (fatal || view.kind === "message") {
    return (
      <div className="mx-auto max-w-lg space-y-5 py-8 text-center">
        <h1 className="h-gold text-3xl">Openers</h1>
        <p role="alert" className="alert-error text-left">
          {fatal ?? (view.kind === "message" ? view.message : "We couldn't find this match.")}
        </p>
        <Link href="/" className="btn-primary w-full">Back to Home</Link>
      </div>
    );
  }

  const match = loaded?.match;
  if (!match) {
    return (
      <div className="mx-auto max-w-lg space-y-5 py-8 text-center">
        <p role="alert" className="alert-error text-left">We couldn&apos;t find this match.</p>
        <Link href="/" className="btn-primary w-full">Back to Home</Link>
      </div>
    );
  }

  if (view.kind === "notReady") {
    return (
      <div className="mx-auto max-w-lg space-y-5 py-8 text-center">
        <MatchSteps current={3} />
        <h1 className="h-gold text-3xl">Openers</h1>
        <p className="text-lg text-[#f5efdf]/80">{view.text}</p>
        <Link href={view.href} className="btn-primary w-full">{view.label}</Link>
        <Link href="/" className="btn-ghost w-full">Back to Home</Link>
      </div>
    );
  }

  const players = loaded?.players ?? [];
  const batters = players.filter((p) => p.team === view.battingTeam);
  const bowlers = players.filter((p) => p.team === view.bowlingTeam);
  const { striker, nonStriker, bowler } = activePicks;
  const ready = Boolean(striker && nonStriker && bowler && striker !== nonStriker);
  const firstScore = loaded?.firstScore ?? null;
  const target = firstScore ? firstScore.runs + 1 : null;
  const battingName = teamName(match, view.battingTeam);
  const bowlingName = teamName(match, view.bowlingTeam);
  const second = view.innings === 2;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div>
        <h1 className="h-gold text-3xl">{second ? "Second innings openers" : "Openers"}</h1>
        <p className="mt-1 text-[#f5efdf]/80">
          {match.team_a_name} vs {match.team_b_name} · {match.overs} over
          {match.overs === 1 ? "" : "s"} per side
        </p>
      </div>

      <MatchSteps current={4} />

      {second && firstScore && view.firstBattingTeam && (
        <section className="card space-y-2 p-5">
          <p className="text-[#f5efdf]/80">
            {teamName(match, view.firstBattingTeam)} scored{" "}
            <span className="font-extrabold text-[#f5efdf]">
              {firstScore.runs}/{firstScore.wickets}
            </span>{" "}
            in the first innings.
          </p>
          {target !== null && (
            <p className="text-xl font-extrabold text-[#d4a84b]">
              {battingName} need {target} run{target === 1 ? "" : "s"} to win from {match.overs}{" "}
              over{match.overs === 1 ? "" : "s"}.
            </p>
          )}
        </section>
      )}

      {error && (
        <p role="alert" className="alert-error">
          {error}
        </p>
      )}

      <section className="card space-y-3 p-5">
        <div>
          <h2 className="text-xl font-bold text-[#d4a84b]">1. Who is on strike?</h2>
          <p className="mt-1 text-sm text-[#f5efdf]/65">
            Batting: {battingName}. The striker faces the first ball.
          </p>
        </div>
        <div className="grid gap-2 min-[420px]:grid-cols-2">
          {batters.map((p) => (
            <PickButton
              key={p.mpId}
              player={p}
              selected={striker === p.mpId}
              disabled={busy || nonStriker === p.mpId}
              onPick={() => updatePicks({ striker: p.mpId })}
            />
          ))}
        </div>
      </section>

      <section className="card space-y-3 p-5">
        <div>
          <h2 className="text-xl font-bold text-[#d4a84b]">2. Who is at the other end?</h2>
          <p className="mt-1 text-sm text-[#f5efdf]/65">The non-striker.</p>
        </div>
        <div className="grid gap-2 min-[420px]:grid-cols-2">
          {batters.map((p) => (
            <PickButton
              key={p.mpId}
              player={p}
              selected={nonStriker === p.mpId}
              disabled={busy || striker === p.mpId}
              onPick={() => updatePicks({ nonStriker: p.mpId })}
            />
          ))}
        </div>
      </section>

      <section className="card space-y-3 p-5">
        <div>
          <h2 className="text-xl font-bold text-[#d4a84b]">3. Opening bowler</h2>
          <p className="mt-1 text-sm text-[#f5efdf]/65">Bowling: {bowlingName}.</p>
        </div>
        <div className="grid gap-2 min-[420px]:grid-cols-2">
          {bowlers.map((p) => (
            <PickButton
              key={p.mpId}
              player={p}
              selected={bowler === p.mpId}
              disabled={busy}
              onPick={() => updatePicks({ bowler: p.mpId })}
            />
          ))}
        </div>
      </section>

      <div className="space-y-2">
        {!ready && (
          <p className="text-center text-sm text-[#f5efdf]/65">
            Pick both batters and the opening bowler to start.
          </p>
        )}
        <button
          type="button"
          onClick={() => void startInnings(view.innings)}
          disabled={!ready || busy}
          className="btn-primary w-full"
        >
          {busy ? "Starting…" : second ? "Start the second innings" : "Start the innings"}
        </button>
      </div>
    </div>
  );
}
