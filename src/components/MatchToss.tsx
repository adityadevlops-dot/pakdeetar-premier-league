"use client";

import { useEffect, useState, type CSSProperties } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MatchSteps } from "@/components/MatchSteps";
import { PlayerAvatar } from "@/components/PlayerAvatar";
import { ensureScorerUser } from "@/lib/auth";
import { friendlyError } from "@/lib/errors";
import {
  isBeforeToss,
  otherSide,
  teamName,
  titleCase,
  type LineupRow,
  type Match,
  type Side,
  type TossCall,
  type TossDecision,
} from "@/lib/matches";
import { createClient, withTimeout } from "@/lib/supabase/client";

interface Captain {
  name: string;
  photo_url: string | null;
}

/**
 * Step 3: the coin toss. The captain's call and the coin result are saved
 * before the text appears, and the database refuses to overwrite them — so a
 * refresh, back button or retry can never create a second toss.
 */
export function MatchToss({ matchId }: { matchId: string }) {
  const [match, setMatch] = useState<Match | null>(null);
  const [captains, setCaptains] = useState<Record<Side, Captain | null>>({ A: null, B: null });
  const [lineupReady, setLineupReady] = useState(false);

  const [caller, setCaller] = useState<Side>("A");
  const [call, setCall] = useState<TossCall | null>(null);
  const [flipping, setFlipping] = useState(false);
  const [busy, setBusy] = useState(false);
  // Animation target for the current flip: final angle and how long it spins.
  const [spin, setSpin] = useState({ endDeg: 0, ms: 1800 });

  const [loading, setLoading] = useState(true);
  const [fatal, setFatal] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [redirecting, setRedirecting] = useState(false);
  const router = useRouter();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const supabase = createClient();
        await ensureScorerUser(supabase);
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
        if (loadedMatch.status !== "setup" && loadedMatch.status !== "toss") {
          // The toss is done and the match has moved on to openers / scoring.
          setRedirecting(true);
          router.replace(`/match/${loadedMatch.id}/live`);
          return;
        }

        const [{ data: lineupRows, error: lineupError }, { data: playerRows, error: playersError }] =
          await Promise.all([
            withTimeout(
              supabase
                .from("match_players")
                .select("id, player_id, guest_name, team, is_captain")
                .eq("match_id", matchId)
            ),
            withTimeout(supabase.from("players").select("id, name, photo_url")),
          ]);
        if (lineupError) throw lineupError;
        if (playersError) throw playersError;
        if (cancelled) return;

        const rows = (lineupRows ?? []) as LineupRow[];
        const playerMap = new Map(
          ((playerRows ?? []) as { id: string; name: string; photo_url: string | null }[]).map(
            (p) => [p.id, p]
          )
        );
        const nextCaptains: Record<Side, Captain | null> = { A: null, B: null };
        for (const row of rows) {
          if (!row.is_captain) continue;
          const player = row.player_id ? playerMap.get(row.player_id) : undefined;
          nextCaptains[row.team] = {
            name: player?.name ?? row.guest_name ?? "Captain",
            photo_url: player?.photo_url ?? null,
          };
        }
        const countA = rows.filter((r) => r.team === "A").length;
        const countB = rows.filter((r) => r.team === "B").length;

        setMatch(loadedMatch);
        setCaptains(nextCaptains);
        setLineupReady(
          countA >= 2 &&
            countB >= 2 &&
            countA <= loadedMatch.players_per_side &&
            countB <= loadedMatch.players_per_side &&
            Boolean(nextCaptains.A) &&
            Boolean(nextCaptains.B)
        );
      } catch (err) {
        console.error("Toss load failed:", err);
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
  }, [matchId, router]);

  /**
   * True 50–50 draw from the browser's secure random generator.
   * A 32-bit number is split into two equal halves: 0 … 2^31−1 is Heads and
   * 2^31 … 2^32−1 is Tails, so each side has exactly the same number of
   * outcomes. Extra draws only vary the animation (spins and duration), so
   * every flip looks different and nothing about the next result can be guessed.
   */
  function secureCoinDraw(): { result: TossCall; turns: number; ms: number } {
    const buffer = new Uint32Array(4);
    crypto.getRandomValues(buffer);
    const result: TossCall = buffer[0] < 0x80000000 ? "heads" : "tails";
    const turns = 5 + (buffer[1] % 4); // 5 to 8 full spins
    const ms = 1700 + (buffer[2] % 601); // 1.7 to 2.3 seconds
    return { result, turns, ms };
  }

  /** Degrees to rotate the coin so its result face ends up showing. */
  function landingDeg(result: TossCall, turns: number): number {
    // Front face is Heads (even half-turns), back face is Tails (odd).
    return result === "heads" ? turns * 360 : turns * 360 + 180;
  }

  async function reconcile() {
    try {
      const supabase = createClient();
      const { data } = await withTimeout(
        supabase.from("matches").select("*").eq("id", matchId).maybeSingle()
      );
      if (data) setMatch(data as Match);
      return (data as Match | null) ?? null;
    } catch {
      return null;
    }
  }

  async function flipCoin() {
    if (!match || busy || flipping || !call) return;
    const calledBy = caller;
    const called = call;
    const { result, turns, ms } = secureCoinDraw();
    const endDeg = landingDeg(result, turns);

    setBusy(true);
    setError(null);
    setSpin({ endDeg, ms });
    setFlipping(true);

    const supabase = createClient();
    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const animation = new Promise<void>((resolve) =>
      setTimeout(resolve, reduceMotion ? 0 : ms)
    );

    try {
      // Save immediately (in parallel with the coin animation).
      const rpc = withTimeout(
        supabase.rpc("record_toss", {
          p_match_id: matchId,
          p_called_by: calledBy,
          p_call: called,
          p_result: result,
        })
      );
      const [rpcResult] = await Promise.all([rpc, animation]);
      if (rpcResult.error) throw rpcResult.error;
      setMatch(rpcResult.data as Match);
    } catch (err) {
      console.error("Toss save failed:", err);
      // The save may have reached the server even if the reply was lost.
      const latest = await reconcile();
      if (!latest?.toss_winner) {
        setError(
          friendlyError(
            err,
            "Couldn't save the toss. Check your connection and tap Flip coin again — a saved toss will never be re-done."
          )
        );
      }
    } finally {
      setFlipping(false);
      setBusy(false);
    }
  }

  async function chooseDecision(decision: TossDecision) {
    if (!match || busy) return;
    setBusy(true);
    setError(null);
    try {
      const supabase = createClient();
      const { data, error: rpcError } = await withTimeout(
        supabase.rpc("record_toss_decision", {
          p_match_id: matchId,
          p_decision: decision,
        })
      );
      if (rpcError) throw rpcError;
      setMatch(data as Match);
    } catch (err) {
      console.error("Toss decision save failed:", err);
      const latest = await reconcile();
      if (!latest?.toss_done) {
        setError(friendlyError(err, "Couldn't save the choice. Please try again."));
      }
    } finally {
      setBusy(false);
    }
  }

  if (loading || redirecting) {
    return <p className="py-10 text-center text-lg text-[#1e1912]/80">Loading toss…</p>;
  }

  if (fatal || !match) {
    return (
      <div className="mx-auto max-w-lg space-y-5 py-8 text-center">
        <h1 className="h-gold text-3xl">Toss</h1>
        <p role="alert" className="alert-error text-left">
          {fatal ?? "We couldn't find this match."}
        </p>
        <Link href="/" className="btn-primary w-full">Back to Home</Link>
      </div>
    );
  }

  const phase: "call" | "decision" | "done" = !match.toss_winner
    ? "call"
    : !match.toss_done
      ? "decision"
      : "done";

  const captainName = (side: Side) => captains[side]?.name ?? "Captain";

  // ── Before the toss: teams must be complete with a captain each ───────────
  if (phase === "call" && !lineupReady) {
    return (
      <div className="mx-auto max-w-lg space-y-5 py-8 text-center">
        <MatchSteps current={3} />
        <h1 className="h-gold text-3xl">Toss</h1>
        <p className="text-lg text-[#1e1912]/80">
          Each team needs at least 2 players and a captain before the coin toss.
        </p>
        <Link href={`/match/${match.id}/players`} className="btn-primary w-full">
          Finish picking teams
        </Link>
        <Link href="/" className="btn-ghost w-full">Back to Home</Link>
      </div>
    );
  }

  // Resting angle: before the toss the coin shows Heads; afterwards it shows
  // whichever face the saved result says. During a flip it uses that flip's angle.
  const restDeg =
    phase === "call" && !flipping
      ? 0
      : flipping
        ? spin.endDeg
        : landingDeg(match.toss_result ?? "heads", 6);
  const coinLabel = flipping
    ? "Coin flipping"
    : phase === "call"
      ? "Coin ready to flip"
      : `Coin shows ${titleCase(match.toss_result ?? "")}`;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="h-gold text-3xl">Toss</h1>
          <p className="mt-1 text-[#1e1912]/80">
            {match.team_a_name} vs {match.team_b_name} · {match.overs} over
            {match.overs === 1 ? "" : "s"} per side
          </p>
        </div>
        {phase === "call" && isBeforeToss(match) && (
          <Link href={`/match/${match.id}/players`} className="btn-ghost">
            Change players
          </Link>
        )}
      </div>

      {phase === "call" && isBeforeToss(match) && (
        <p className="rounded-xl bg-[#c8401f]/10 px-4 py-3 text-sm text-[#1e1912]/80 ring-1 ring-[#c8401f]/30">
          Both teams are already filled in. Need to add, remove or switch a player? Tap{" "}
          <span className="font-bold text-[#c8401f]">Change players</span> before the toss.
        </p>
      )}

      <MatchSteps current={3} />

      {error && (
        <p role="alert" className="alert-error">
          {error}
        </p>
      )}

      {/* Coin */}
      <section className="card flex flex-col items-center gap-4 p-6 text-center">
        <div className="coin-scene" role="img" aria-label={coinLabel}>
          <div
            className={`coin3d${flipping ? " coin3d-flipping" : ""}`}
            style={
              {
                transform: `rotateY(${restDeg}deg)`,
                "--coin-end": `${spin.endDeg}deg`,
                "--coin-dur": `${spin.ms}ms`,
              } as CSSProperties
            }
          >
            <span className="coin-face coin-face-heads" aria-hidden="true">
              <span className="coin-face-small">HEADS</span>
            </span>
            <span className="coin-face coin-face-tails" aria-hidden="true">
              <span className="coin-face-small">TAILS</span>
            </span>
          </div>
        </div>

        {phase === "call" && (
          <p className="text-lg font-semibold text-[#1e1912]/85" aria-live="polite">
            {flipping
              ? "The coin is in the air…"
              : call
                ? `${captainName(caller)} called ${titleCase(call)}. Flip when ready.`
                : "Choose who calls it and whether they call Heads or Tails."}
          </p>
        )}

        {phase === "decision" && (
          <>
            <p className="text-xl font-extrabold text-[#c8401f]" aria-live="polite">
              It&apos;s {titleCase(match.toss_result ?? "")}! {captainName(match.toss_winner as Side)}{" "}
              won the toss.
            </p>
            <p className="text-[#1e1912]/80">
              {captainName(match.toss_called_by as Side)} called {titleCase(match.toss_call ?? "")}{" "}
              for {teamName(match, match.toss_called_by as Side)}.
            </p>
          </>
        )}

        {phase === "done" && (
          <>
            <p className="text-xl font-extrabold text-[#c8401f]" aria-live="polite">
              Toss complete
            </p>
            <p className="text-lg text-[#1e1912]">
              {teamName(match, match.toss_winner as Side)} won the toss and chose to{" "}
              {match.toss_decision} first.
            </p>
          </>
        )}
      </section>

      {/* Step A: who calls, and what they call */}
      {phase === "call" && (
        <>
          <section className="card space-y-4 p-5">
            <h2 className="text-xl font-bold text-[#c8401f]">1. Who is calling?</h2>
            <div className="grid gap-3 sm:grid-cols-2">
              {(["A", "B"] as const).map((side) => {
                const selected = caller === side;
                return (
                  <button
                    key={side}
                    type="button"
                    aria-pressed={selected}
                    disabled={flipping || busy}
                    onClick={() => setCaller(side)}
                    className={`flex min-h-20 items-center gap-3 rounded-2xl p-3 text-left ring-1 disabled:opacity-60 ${
                      selected
                        ? "bg-[#c8401f] text-[#fff7e8] ring-[#c8401f]"
                        : "bg-[#ece0c6]/70 text-[#1e1912] ring-[#1e1912]/18 hover:bg-[#e2d3b2]"
                    }`}
                  >
                    <PlayerAvatar
                      name={captainName(side)}
                      photoUrl={captains[side]?.photo_url}
                      size="md"
                    />
                    <span className="min-w-0">
                      <span
                        className={`block text-xs font-bold uppercase tracking-wider ${
                          selected ? "text-[#fff7e8]/70" : "text-[#c8401f]"
                        }`}
                      >
                        {teamName(match, side)}
                      </span>
                      <span className="block truncate text-lg font-extrabold">
                        {captainName(side)}
                      </span>
                      <span className={`block text-sm ${selected ? "text-[#fff7e8]/75" : "text-[#1e1912]/65"}`}>
                        Captain
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="card space-y-4 p-5">
            <h2 className="text-xl font-bold text-[#c8401f]">2. Call Heads or Tails</h2>
            <div className="grid grid-cols-2 gap-3">
              {(["heads", "tails"] as const).map((option) => {
                const selected = call === option;
                return (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={selected}
                    disabled={flipping || busy}
                    onClick={() => setCall(option)}
                    className={`flex min-h-20 items-center justify-center rounded-2xl px-4 text-xl font-extrabold ring-1 disabled:opacity-60 ${
                      selected
                        ? "bg-[#c8401f] text-[#fff7e8] ring-[#c8401f]"
                        : "bg-[#ece0c6]/70 text-[#1e1912] ring-[#1e1912]/18 hover:bg-[#e2d3b2]"
                    }`}
                  >
                    {titleCase(option)}
                  </button>
                );
              })}
            </div>
            <p className="text-sm text-[#1e1912]/65">
              A true 50–50 draw. Once the coin is flipped the result is saved and cannot be
              tossed again.
            </p>
            <button
              type="button"
              onClick={() => void flipCoin()}
              disabled={!call || flipping || busy}
              className="btn-primary w-full"
            >
              {flipping || busy ? "Flipping…" : call ? `Flip coin — ${captainName(caller)} called ${titleCase(call)}` : "Flip coin"}
            </button>
          </section>
        </>
      )}

      {/* Step B: winner chooses bat or bowl */}
      {phase === "decision" && (
        <section className="card space-y-4 p-5">
          <div>
            <h2 className="text-xl font-bold text-[#c8401f]">
              {captainName(match.toss_winner as Side)}, what will{" "}
              {teamName(match, match.toss_winner as Side)} do?
            </h2>
            <p className="mt-1 text-sm text-[#1e1912]/65">
              The toss result is already saved. Pick once — this choice is final.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {(["bat", "bowl"] as const).map((decision) => (
              <button
                key={decision}
                type="button"
                disabled={busy}
                onClick={() => void chooseDecision(decision)}
                className="btn-primary w-full"
              >
                {busy ? "Saving…" : decision === "bat" ? "Bat first" : "Bowl first"}
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Done */}
      {phase === "done" && (
        <section className="card space-y-4 p-5">
          <div>
            <h2 className="text-xl font-bold text-[#c8401f]">Ready for the first ball</h2>
            <p className="mt-1 text-[#1e1912]/80">
              {teamName(match, match.toss_winner as Side)} will {match.toss_decision} first.{" "}
              {teamName(match, otherSide(match.toss_winner as Side))} will{" "}
              {match.toss_decision === "bat" ? "bowl" : "bat"} first.
            </p>
          </div>
          <dl className="grid gap-3 rounded-xl bg-[#ece0c6]/60 p-4 text-sm ring-1 ring-[#1e1912]/12 sm:grid-cols-2">
            <div>
              <dt className="text-[#1e1912]/60">Called by</dt>
              <dd className="font-bold text-[#1e1912]">
                {captainName(match.toss_called_by as Side)} ({teamName(match, match.toss_called_by as Side)})
              </dd>
            </div>
            <div>
              <dt className="text-[#1e1912]/60">Call</dt>
              <dd className="font-bold text-[#1e1912]">{titleCase(match.toss_call ?? "")}</dd>
            </div>
            <div>
              <dt className="text-[#1e1912]/60">Coin showed</dt>
              <dd className="font-bold text-[#1e1912]">{titleCase(match.toss_result ?? "")}</dd>
            </div>
            <div>
              <dt className="text-[#1e1912]/60">Toss winner</dt>
              <dd className="font-bold text-[#1e1912]">
                {teamName(match, match.toss_winner as Side)} — chose to {match.toss_decision} first
              </dd>
            </div>
          </dl>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Link href={`/match/${match.id}/openers`} className="btn-primary flex-1">
              Choose openers
            </Link>
            <Link href="/" className="btn-ghost flex-1">Back to Home</Link>
          </div>
        </section>
      )}
    </div>
  );
}
