"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MatchSteps, type MatchStep } from "@/components/MatchSteps";
import { NumberStepper } from "@/components/NumberStepper";
import { PlayerAvatar } from "@/components/PlayerAvatar";
import { getCurrentUser, isAdminUser } from "@/lib/auth";
import { friendlyError } from "@/lib/errors";
import {
  isBeforeToss,
  teamName,
  type LineupEntry,
  type LineupRow,
  type Match,
  type Side,
} from "@/lib/matches";
import { ROLE_LABELS, type Player } from "@/lib/players";
import { createClient, withTimeout } from "@/lib/supabase/client";

/**
 * Step 2 of starting a match: pick players (or add guests) for both teams and
 * choose a captain. Every change is saved immediately, so a refresh keeps the
 * line-ups. Continue unlocks only when both teams are full with a captain each.
 */
export function MatchPlayers({ matchId }: { matchId: string }) {
  const router = useRouter();

  const [match, setMatch] = useState<Match | null>(null);
  const [players, setPlayers] = useState<Player[]>([]);
  const [lineup, setLineup] = useState<LineupEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [fatal, setFatal] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savingSize, setSavingSize] = useState(false);
  const [search, setSearch] = useState("");
  const [guestName, setGuestName] = useState("");

  /** True while any save is in flight; all picker buttons wait for it. */
  const busy = saving || savingSize;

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
          setFatal("This match was started on another device. Only the phone that started it can pick the teams.");
          return;
        }

        const [{ data: playerRows, error: playersError }, { data: lineupRows, error: lineupError }] =
          await Promise.all([
            withTimeout(
              supabase.from("players").select("*").eq("is_active", true).order("name", { ascending: true })
            ),
            withTimeout(
              supabase
                .from("match_players")
                .select("id, player_id, guest_name, team, is_captain")
                .eq("match_id", matchId)
                .order("created_at", { ascending: true })
            ),
          ]);
        if (playersError) throw playersError;
        if (lineupError) throw lineupError;
        if (cancelled) return;

        setMatch(loadedMatch);
        setPlayers((playerRows ?? []) as Player[]);
        setLineup(
          ((lineupRows ?? []) as LineupRow[]).map((row) => ({
            key: row.player_id ?? `guest:${row.id}`,
            player_id: row.player_id,
            guest_name: row.guest_name,
            team: row.team,
            is_captain: row.is_captain,
          }))
        );
      } catch (err) {
        console.error("Line-up load failed:", err);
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

  const playerById = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);

  const countA = lineup.filter((e) => e.team === "A").length;
  const countB = lineup.filter((e) => e.team === "B").length;
  const captainA = lineup.find((e) => e.team === "A" && e.is_captain) ?? null;
  const captainB = lineup.find((e) => e.team === "B" && e.is_captain) ?? null;

  const filteredPlayers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return players;
    return players.filter((p) => {
      const text = [
        p.name,
        ROLE_LABELS[p.role],
        p.batting_hand === "right" ? "right-hand bat" : "left-hand bat",
        p.bowling_style ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return text.includes(q);
    });
  }, [players, search]);

  if (loading) {
    return <p className="py-10 text-center text-lg text-[#f5efdf]/80">Loading match…</p>;
  }

  if (fatal || !match) {
    return (
      <div className="mx-auto max-w-lg space-y-5 py-8 text-center">
        <h1 className="h-gold text-3xl">Pick players</h1>
        <p role="alert" className="alert-error text-left">
          {fatal ?? "We couldn't find this match."}
        </p>
        <Link href="/" className="btn-primary w-full">Back to Home</Link>
      </div>
    );
  }

  const editable = isBeforeToss(match);
  const pps = match.players_per_side;
  const ready = countA === pps && countB === pps && !!captainA && !!captainB;
  const canUseGuest = Boolean(guestName.trim()) && !busy;
  const pickedMax = Math.max(countA, countB);
  const sizeMin = Math.max(2, pickedMax);

  const formatOvers = (n: number) => `${n} over${n === 1 ? "" : "s"}`;

  function nameOfEntry(entry: LineupEntry): string {
    if (entry.player_id) return playerById.get(entry.player_id)?.name ?? "Player";
    return entry.guest_name ?? "Guest";
  }

  if (!editable) {
    const done = match.toss_done;
    const beforeScoring = match.status === "setup" || match.status === "toss";
    const step: MatchStep = beforeScoring ? 3 : 5;
    return (
      <div className="mx-auto max-w-lg space-y-5 py-8 text-center">
        <MatchSteps current={step} />
        <h1 className="h-gold text-3xl">Line-ups are locked</h1>
        <p className="text-lg text-[#f5efdf]/80">
          The teams for {match.team_a_name} vs {match.team_b_name} can&apos;t be changed now
          that the toss has started.
        </p>
        <div className="flex flex-col gap-3">
          {beforeScoring ? (
            <Link href={`/match/${match.id}/toss`} className="btn-primary w-full">
              {done ? "View toss result" : "Go to Toss"}
            </Link>
          ) : (
            <Link href={`/match/${match.id}/live`} className="btn-primary w-full">
              Continue match
            </Link>
          )}
          <Link href="/" className="btn-ghost w-full">Back to Home</Link>
        </div>
      </div>
    );
  }

  async function saveLineup(next: LineupEntry[]) {
    if (saving || savingSize) return;
    const previous = lineup;
    setLineup(next);
    setSaving(true);
    setError(null);
    try {
      const supabase = createClient();
      const { error: rpcError } = await withTimeout(
        supabase.rpc("save_match_lineup", {
          p_match_id: matchId,
          p_entries: next.map((e) => ({
            player_id: e.player_id,
            guest_name: e.guest_name,
            team: e.team,
            is_captain: e.is_captain,
          })),
        })
      );
      if (rpcError) throw rpcError;
    } catch (err) {
      console.error("Line-up save failed:", err);
      setLineup(previous);
      setError(friendlyError(err, "Couldn't save the line-up. Check your connection and try again."));
    } finally {
      setSaving(false);
    }
  }

  function teamCount(side: Side) {
    return side === "A" ? countA : countB;
  }

  /**
   * Change "players per side" right from this screen. Saved to the match
   * immediately (before the toss) and rolled back if the save fails.
   */
  async function changeTeamSize(next: number) {
    const m = match;
    if (!m || busy) return;
    const target = Math.min(11, Math.max(2, next));
    if (target === m.players_per_side) return;
    if (target < pickedMax) {
      setError(
        `Remove players first — a team already has ${pickedMax} selected, so it can't be less than ${pickedMax}.`
      );
      return;
    }
    const previous = m;
    setMatch({ ...m, players_per_side: target });
    setSavingSize(true);
    setError(null);
    try {
      const supabase = createClient();
      const { data, error: updateError } = await withTimeout(
        supabase
          .from("matches")
          .update({ players_per_side: target })
          .eq("id", matchId)
          .eq("status", "setup")
          .is("toss_winner", null)
          .is("toss_done", false)
          .select("*")
          .maybeSingle()
      );
      if (updateError) throw updateError;
      if (!data) {
        setMatch(previous);
        setError("The match settings can no longer be changed because the toss has started.");
        return;
      }
      setMatch(data as Match);
    } catch (err) {
      console.error("Team size save failed:", err);
      setMatch(previous);
      setError(
        friendlyError(err, "Couldn't change the team size. Check your connection and try again.")
      );
    } finally {
      setSavingSize(false);
    }
  }

  /** Add a player, or move them straight from the other team. */
  function addPlayer(player: Player, side: Side) {
    if (!match || busy) return;
    const current = lineup.find((e) => e.player_id === player.id);
    if (current?.team === side) return;
    if (teamCount(side) >= pps) {
      setError(`${teamName(match, side)} is full (${pps} players). Remove someone first.`);
      return;
    }
    setError(null);
    const next: LineupEntry[] = current
      ? lineup.map((e) =>
          e.key === current.key ? { ...e, team: side, is_captain: false } : e
        )
      : [
          ...lineup,
          { key: player.id, player_id: player.id, guest_name: null, team: side, is_captain: false },
        ];
    void saveLineup(next);
  }

  function removeEntry(key: string) {
    if (busy) return;
    setError(null);
    void saveLineup(lineup.filter((e) => e.key !== key));
  }

  function makeCaptain(entry: LineupEntry) {
    if (busy || entry.is_captain) return;
    setError(null);
    void saveLineup(
      lineup.map((e) =>
        e.team === entry.team ? { ...e, is_captain: e.key === entry.key } : e
      )
    );
  }

  function addGuest(side: Side) {
    if (!match || busy) return;
    const name = guestName.trim().replace(/\s+/g, " ");
    if (!name) {
      setError("Enter the guest's name first.");
      return;
    }
    if (name.length > 80) {
      setError("Guest names can be up to 80 characters.");
      return;
    }
    if (teamCount(side) >= pps) {
      setError(`${teamName(match, side)} is full (${pps} players). Remove someone first.`);
      return;
    }
    if (lineup.some((e) => e.guest_name && e.guest_name.toLowerCase() === name.toLowerCase())) {
      setError(`Guest "${name}" is already in this match.`);
      return;
    }
    setError(null);
    const next: LineupEntry[] = [
      ...lineup,
      {
        key: `new-guest:${crypto.randomUUID()}`,
        player_id: null,
        guest_name: name,
        team: side,
        is_captain: false,
      },
    ];
    setGuestName("");
    void saveLineup(next);
  }

  function renderTeam(side: Side) {
    const m = match;
    if (!m) return null;
    const entries = lineup.filter((e) => e.team === side);
    const count = entries.length;
    const captain = side === "A" ? captainA : captainB;
    const full = count >= pps;

    return (
      <section className="card overflow-hidden">
        <header className="flex items-center justify-between gap-3 bg-[#114232] px-5 py-4">
          <div className="min-w-0">
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#d4a84b]">
              {side === "A" ? "Team A" : "Team B"}
            </p>
            <h2 className="truncate text-xl font-extrabold text-[#f5efdf]">
              {teamName(m, side)}
            </h2>
          </div>
          <span
            className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-extrabold ${
              full ? "bg-[#d4a84b] text-[#06231b]" : "bg-white/10 text-[#f5efdf] ring-1 ring-white/15"
            }`}
          >
            {count} / {pps}
          </span>
        </header>

        <div className="space-y-3 p-4">
          {entries.length === 0 ? (
            <p className="rounded-xl bg-[#06231b]/50 p-4 text-[#f5efdf]/70">
              No players yet. Add from the list below or add a guest.
            </p>
          ) : (
            <ul className="space-y-3">
              {entries.map((entry) => {
                const player = entry.player_id ? playerById.get(entry.player_id) : undefined;
                const displayName = nameOfEntry(entry);
                const isGuest = !entry.player_id;
                return (
                  <li key={entry.key} className="rounded-xl bg-[#06231b]/60 p-3 ring-1 ring-white/10">
                    <div className="flex items-center gap-3">
                      <PlayerAvatar
                        name={displayName}
                        photoUrl={player?.photo_url}
                        size="md"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate font-bold text-[#f5efdf]">{displayName}</p>
                          {entry.is_captain && (
                            <span className="rounded-full bg-[#d4a84b] px-2 py-0.5 text-xs font-extrabold text-[#06231b]">
                              Captain
                            </span>
                          )}
                          {isGuest && (
                            <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs font-bold text-[#f5efdf]/85 ring-1 ring-white/15">
                              Guest
                            </span>
                          )}
                        </div>
                        <p className="truncate text-sm text-[#f5efdf]/65">
                          {player
                            ? `${ROLE_LABELS[player.role]} · ${
                                player.batting_hand === "right" ? "Right-hand bat" : "Left-hand bat"
                              }${player.bowling_style ? ` · ${player.bowling_style}` : ""}`
                            : isGuest
                              ? "Guest player · this match only"
                              : "Player"}
                        </p>
                      </div>
                    </div>
                    <div className="mt-3 flex gap-2">
                      <button
                        type="button"
                        onClick={() => makeCaptain(entry)}
                        disabled={busy || entry.is_captain}
                        className={`flex min-h-14 flex-1 items-center justify-center rounded-xl px-3 text-sm font-bold sm:text-base ${
                          entry.is_captain
                            ? "bg-[#d4a84b] text-[#06231b]"
                            : "bg-white/10 text-[#f5efdf] ring-1 ring-white/20 disabled:opacity-60"
                        }`}
                      >
                        {entry.is_captain ? "Captain" : "Make captain"}
                      </button>
                      <button
                        type="button"
                        onClick={() => removeEntry(entry.key)}
                        disabled={busy}
                        className="flex min-h-14 flex-1 items-center justify-center rounded-xl bg-white/5 px-3 text-sm font-bold text-[#fecaca] ring-1 ring-white/15 disabled:opacity-50 sm:text-base"
                      >
                        Remove
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="text-sm text-[#f5efdf]/70">
            Captain:{" "}
            <span className={captain ? "font-bold text-[#d4a84b]" : "font-bold text-[#fecaca]"}>
              {captain ? nameOfEntry(captain) : "not chosen yet"}
            </span>
          </p>
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="h-gold text-3xl">Pick players</h1>
          <p className="mt-1 text-[#f5efdf]/80">
            {match.team_a_name} vs {match.team_b_name} · {formatOvers(match.overs)} ·{" "}
            {pps} players per side
          </p>
        </div>
        <Link href={`/match/${match.id}/setup`} className="btn-ghost">
          Match settings
        </Link>
      </div>

      <MatchSteps current={2} />

      {error && (
        <p role="alert" className="alert-error">
          {error}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {renderTeam("A")}
        {renderTeam("B")}
      </div>

      <section className="card space-y-4 p-5">
        <div>
          <h2 className="text-xl font-bold text-[#d4a84b]">Add players</h2>
          <p className="mt-0.5 text-sm text-[#f5efdf]/70">
            Tap a team to add a player. Tap the gold team again to remove them, or tap the
            other team to move them straight there. A player cannot be in both teams.
          </p>
        </div>

        <div className="rounded-xl bg-[#06231b]/50 p-4 ring-1 ring-white/10">
          <NumberStepper
            label="Players per side"
            value={pps}
            min={sizeMin}
            max={11}
            disabled={busy}
            suffix={pps === 1 ? "player" : "players"}
            onChange={(next) => void changeTeamSize(next)}
            hint={
              sizeMin > 2
                ? `Can't go below ${sizeMin} while a team already has ${pickedMax} selected. Remove players to shrink further.`
                : "Change the team size any time before the toss."
            }
          />
        </div>

        <div>
          <label htmlFor="player-search" className="sr-only">
            Search players
          </label>
          <input
            id="player-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, role or bowling style…"
            className="input"
            autoComplete="off"
          />
        </div>

        {filteredPlayers.length === 0 ? (
          <p className="rounded-xl bg-[#06231b]/50 p-4 text-[#f5efdf]/75">
            {players.length === 0
              ? "No league players yet. You can still add guests below."
              : `No players match “${search.trim()}”.`}
          </p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {filteredPlayers.map((player) => {
              const currentEntry = lineup.find((e) => e.player_id === player.id) ?? null;
              const currentTeam = currentEntry?.team ?? null;
              return (
                <article
                  key={player.id}
                  className={`rounded-2xl bg-[#0b3226] p-4 ring-1 ${
                    currentTeam ? "ring-[#d4a84b]/60" : "ring-white/10"
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <PlayerAvatar name={player.name} photoUrl={player.photo_url} size="md" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-lg font-bold leading-tight text-[#f5efdf]">
                          {player.name}
                        </h3>
                        {currentTeam && (
                          <span className="shrink-0 rounded-full bg-[#d4a84b] px-2.5 py-1 text-xs font-extrabold text-[#06231b]">
                            {teamName(match, currentTeam)}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-sm text-[#f5efdf]/75">{ROLE_LABELS[player.role]}</p>
                      <p className="text-sm text-[#f5efdf]/60">
                        {player.batting_hand === "right" ? "Right-hand bat" : "Left-hand bat"}
                        {player.bowling_style ? ` · ${player.bowling_style}` : ""}
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2">
                    {(["A", "B"] as const).map((side) => {
                      const inThisTeam = currentTeam === side;
                      const inOtherTeam = currentTeam !== null && !inThisTeam;
                      const teamFull = teamCount(side) >= pps;
                      const blocked = !inThisTeam && teamFull;
                      const label = teamName(match, side);
                      return (
                        <button
                          key={side}
                          type="button"
                          disabled={busy}
                          aria-pressed={inThisTeam}
                          aria-disabled={blocked || undefined}
                          onClick={() =>
                            currentEntry && inThisTeam
                              ? removeEntry(currentEntry.key)
                              : addPlayer(player, side)
                          }
                          aria-label={
                            inThisTeam
                              ? `Remove ${player.name} from ${label}`
                              : inOtherTeam
                                ? `Move ${player.name} to ${label}`
                                : `Add ${player.name} to ${label}`
                          }
                          title={
                            blocked
                              ? `${label} is full`
                              : inThisTeam
                                ? `Remove ${player.name} from ${label}`
                                : `${player.name} → ${label}`
                          }
                          className={`flex min-h-14 min-w-0 flex-col items-center justify-center rounded-xl px-3 py-1.5 text-sm font-bold leading-tight disabled:opacity-60 sm:text-base ${
                            inThisTeam
                              ? "bg-[#d4a84b] text-[#06231b]"
                              : blocked
                                ? "bg-white/5 text-[#f5efdf]/55 ring-1 ring-white/10"
                                : "bg-white/10 text-[#f5efdf] ring-1 ring-white/20 hover:bg-white/15"
                          }`}
                        >
                          <span className="max-w-full truncate">
                            {inThisTeam
                              ? `In ${label}`
                              : inOtherTeam
                                ? `Move to ${label}`
                                : `Add to ${label}`}
                          </span>
                          {inThisTeam ? (
                            <span className="text-xs font-semibold opacity-80">Tap to remove</span>
                          ) : blocked ? (
                            <span className="text-xs font-semibold opacity-80">Team is full</span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="card space-y-3 p-5">
        <div>
          <h2 className="text-xl font-bold text-[#d4a84b]">Add a guest</h2>
          <p className="mt-0.5 text-sm text-[#f5efdf]/70">
            Plays this match only and won&apos;t appear in the Players list. Just enter a name.
          </p>
        </div>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1">
            <label htmlFor="guest-name" className="mb-1 block font-bold">
              Guest name
            </label>
            <input
              id="guest-name"
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
              maxLength={80}
              autoComplete="off"
              placeholder="e.g. Rohit (guest)"
              className="input"
            />
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            {(["A", "B"] as const).map((side) => {
              const label = teamName(match, side);
              const disabled = !canUseGuest || teamCount(side) >= pps;
              return (
                <button
                  key={side}
                  type="button"
                  disabled={disabled}
                  onClick={() => addGuest(side)}
                  aria-label={`Add guest to ${label}`}
                  title={teamCount(side) >= pps ? `${label} is full` : `Add guest to ${label}`}
                  className="btn-ghost min-w-0"
                >
                  <span className="max-w-44 truncate">Add to {label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      <section className="card space-y-4 p-5">
        <div className="grid gap-1 text-sm text-[#f5efdf]/80 sm:grid-cols-2 sm:text-base">
          <p>
            <span className="font-bold text-[#f5efdf]">{match.team_a_name}:</span>{" "}
            {countA} of {pps} players
            {captainA ? ` · Captain ${nameOfEntry(captainA)}` : " · Captain needed"}
          </p>
          <p>
            <span className="font-bold text-[#f5efdf]">{match.team_b_name}:</span>{" "}
            {countB} of {pps} players
            {captainB ? ` · Captain ${nameOfEntry(captainB)}` : " · Captain needed"}
          </p>
        </div>
        {!ready && (
          <p className="text-sm text-[#f5efdf]/65">
            Fill both teams and choose a captain for each to continue.
          </p>
        )}
        <button
          type="button"
          disabled={!ready || busy}
          onClick={() => router.push(`/match/${match.id}/toss`)}
          className="btn-primary w-full"
        >
          {busy ? "Saving…" : "Continue to toss"}
        </button>
      </section>
    </div>
  );
}
