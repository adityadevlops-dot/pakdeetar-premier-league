"use client";

import { useEffect, useMemo, useState } from "react";
import { NumberStepper } from "@/components/NumberStepper";
import { Select, type SelectOption } from "@/components/Select";
import { friendlyError } from "@/lib/errors";
import { teamName, type Match, type Side } from "@/lib/matches";
import type { MatchPlayerOption } from "@/lib/scoring/match";
import { createClient, withTimeout } from "@/lib/supabase/client";

interface LeaguePlayerLite {
  id: string;
  name: string;
}

type Saving = "settings" | "addA" | "addB" | null;

function isOfflineNow(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/**
 * "Edit match" inside live scoring: change the overs, change the players per
 * side limit, and add league players or guests to either team while the match
 * is being played. The score itself is never touched — only the match
 * settings and the line-up.
 */
export function EditMatchPanel({
  match,
  players,
  minOvers,
  locked = false,
  onClose,
  onChanged,
}: {
  match: Match;
  players: MatchPlayerOption[];
  /** Fewest overs the match can be set to right now (balls already bowled). */
  minOvers: number;
  /** True while scoring taps are waiting to sync or another save is running. */
  locked?: boolean;
  onClose: () => void;
  /** Reload the score after a saved change. Resolves false if reloading failed. */
  onChanged: () => Promise<boolean> | boolean | void;
}) {
  const [overs, setOvers] = useState(match.overs);
  const [pps, setPps] = useState(match.players_per_side);
  const [league, setLeague] = useState<LeaguePlayerLite[]>([]);
  const [leagueLoaded, setLeagueLoaded] = useState(false);
  const [leagueError, setLeagueError] = useState<string | null>(null);
  const [pickA, setPickA] = useState("");
  const [pickB, setPickB] = useState("");
  const [guestA, setGuestA] = useState("");
  const [guestB, setGuestB] = useState("");
  const [saving, setSaving] = useState<Saving>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const busy = saving !== null || locked;

  // League players who are not already part of this match.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const supabase = createClient();
        const { data, error: loadError } = await withTimeout(
          supabase
            .from("players")
            .select("id, name")
            .eq("is_active", true)
            .order("name", { ascending: true })
        );
        if (loadError) throw loadError;
        if (!cancelled) setLeague((data ?? []) as LeaguePlayerLite[]);
      } catch (err) {
        console.error("League player list load failed:", err);
        if (!cancelled) {
          setLeagueError(
            "We couldn't load the league players. Check your connection and try again."
          );
        }
      } finally {
        if (!cancelled) setLeagueLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const countA = players.filter((p) => p.team === "A").length;
  const countB = players.filter((p) => p.team === "B").length;
  const pickedMax = Math.max(countA, countB);
  const sizeMin = Math.max(2, pickedMax);
  const oversMin = Math.max(1, Math.min(50, minOvers));

  const available = useMemo(() => {
    const taken = new Set(players.map((p) => p.playerId).filter(Boolean));
    return league.filter((p) => !taken.has(p.id));
  }, [league, players]);

  const leagueOptions: SelectOption<string>[] = [
    {
      value: "",
      label:
        available.length === 0
          ? leagueLoaded
            ? "No league players left to add"
            : "Loading league players…"
          : "Choose a league player",
    },
    ...available.map((p) => ({ value: p.id, label: p.name })),
  ];

  const settingsChanged = overs !== match.overs || pps !== match.players_per_side;

  async function reloadScore(): Promise<boolean> {
    try {
      const result = await onChanged();
      return result !== false;
    } catch (err) {
      console.error("Score reload after edit failed:", err);
      return false;
    }
  }

  async function saveSettings() {
    if (busy || !settingsChanged) return;
    if (isOfflineNow()) {
      setError("You need internet to change the match. Reconnect and try again.");
      return;
    }
    if (pps < pickedMax) {
      setError(
        `Players per side can't be less than ${pickedMax} — a team already has ${pickedMax} players.`
      );
      return;
    }
    setSaving("settings");
    setError(null);
    setNotice(null);
    try {
      const supabase = createClient();
      const { error: rpcError } = await withTimeout(
        supabase.rpc("update_match_progress", {
          p_match_id: match.id,
          p_overs: overs,
          p_players_per_side: pps,
        })
      );
      if (rpcError) throw rpcError;
      const ok = await reloadScore();
      if (!ok) {
        setError("Saved, but the score screen couldn't reload. Tap Refresh once.");
        return;
      }
      onClose();
    } catch (err) {
      console.error("Match settings save failed:", err);
      setError(
        friendlyError(err, "Couldn't save the changes. Check your connection and try again.")
      );
    } finally {
      setSaving(null);
    }
  }

  async function addPlayer(side: Side, playerId: string | null, guestName: string | null) {
    if (busy) return;
    const team = side === "A" ? countA : countB;
    if (team >= pps) {
      setError(
        `${teamName(match, side)} is full (${pps} players). Raise "Players per side" first.`
      );
      return;
    }
    if (isOfflineNow()) {
      setError("You need internet to add a player. Reconnect and try again.");
      return;
    }
    setSaving(side === "A" ? "addA" : "addB");
    setError(null);
    setNotice(null);
    const addedName = playerId
      ? league.find((p) => p.id === playerId)?.name ?? "Player"
      : guestName ?? "Guest";
    try {
      const supabase = createClient();
      const { error: rpcError } = await withTimeout(
        supabase.rpc("add_match_player", {
          p_match_id: match.id,
          p_team: side,
          p_player_id: playerId,
          p_guest_name: guestName,
        })
      );
      if (rpcError) throw rpcError;
      if (side === "A") {
        if (playerId) setPickA("");
        else setGuestA("");
      } else {
        if (playerId) setPickB("");
        else setGuestB("");
      }
      setNotice(`${addedName} added to ${teamName(match, side)}.`);
      const ok = await reloadScore();
      if (!ok) {
        setError("Saved, but the score screen couldn't reload. Tap Refresh once.");
      }
    } catch (err) {
      console.error("Add player failed:", err);
      setError(
        friendlyError(err, "Couldn't add the player. Check your connection and try again.")
      );
    } finally {
      setSaving(null);
    }
  }

  function addGuest(side: Side) {
    if (busy) return;
    const raw = side === "A" ? guestA : guestB;
    const name = raw.trim().replace(/\s+/g, " ");
    if (!name) {
      setError("Enter the guest's name first.");
      return;
    }
    if (name.length > 80) {
      setError("Guest names can be up to 80 characters.");
      return;
    }
    void addPlayer(side, null, name);
  }

  function renderTeam(side: Side) {
    const count = side === "A" ? countA : countB;
    const name = teamName(match, side);
    const full = count >= pps;
    const pick = side === "A" ? pickA : pickB;
    const setPick = side === "A" ? setPickA : setPickB;
    const guest = side === "A" ? guestA : guestB;
    const setGuest = side === "A" ? setGuestA : setGuestB;
    const squadNames = players
      .filter((p) => p.team === side)
      .map((p) => p.name)
      .join(", ");
    const adding = saving === (side === "A" ? "addA" : "addB");

    return (
      <div key={side} className="space-y-3 rounded-xl bg-[#ece0c6]/50 p-4 ring-1 ring-[#1e1912]/12">
        <div>
          <div className="flex flex-wrap items-baseline justify-between gap-x-2">
            <h3 className="font-bold text-[#1e1912]">{name}</h3>
            <span className="text-sm font-semibold text-[#1e1912]/65">
              {count} / {pps} players
            </span>
          </div>
          {squadNames && (
            <p className="mt-0.5 text-sm leading-snug text-[#1e1912]/60">{squadNames}</p>
          )}
        </div>

        {full ? (
          <p className="rounded-lg bg-[#c8401f]/10 px-3 py-2 text-sm font-semibold text-[#1e1912] ring-1 ring-[#c8401f]/30">
            {name} is full ({pps} players). Raise &ldquo;Players per side&rdquo; above to add
            more.
          </p>
        ) : (
          <>
            <div>
              <label htmlFor={`edit-league-${side}`} className="mb-1 block text-sm font-bold">
                League player
              </label>
              <div className="flex gap-2">
                <div className="min-w-0 flex-1">
                  <Select
                    id={`edit-league-${side}`}
                    value={pick}
                    options={leagueOptions}
                    onChange={setPick}
                    disabled={busy || !leagueLoaded}
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void addPlayer(side, pick || null, null)}
                  disabled={busy || !pick}
                  className="btn-ghost min-h-14 shrink-0 px-4"
                  aria-label={`Add league player to ${name}`}
                >
                  {adding ? "Adding…" : "Add"}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor={`edit-guest-${side}`} className="mb-1 block text-sm font-bold">
                Guest player
              </label>
              <div className="flex gap-2">
                <input
                  id={`edit-guest-${side}`}
                  value={guest}
                  onChange={(e) => setGuest(e.target.value)}
                  maxLength={80}
                  autoComplete="off"
                  placeholder="Guest name"
                  className="input min-w-0 flex-1"
                  disabled={busy}
                />
                <button
                  type="button"
                  onClick={() => addGuest(side)}
                  disabled={busy || !guest.trim()}
                  className="btn-ghost min-h-14 shrink-0 px-4"
                  aria-label={`Add guest to ${name}`}
                >
                  {adding ? "Adding…" : "Add"}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    );
  }

  return (
    <section className="card space-y-4 p-4 sm:p-5" aria-label="Edit match">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-bold text-[#c8401f]">Edit match</h2>
          <p className="mt-0.5 text-sm text-[#1e1912]/70">
            Change the overs or add players while the match is on. The score stays the same.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={saving !== null}
          className="btn-ghost min-h-12 shrink-0 px-4 text-sm"
        >
          Close
        </button>
      </div>

      {locked && (
        <p className="rounded-xl bg-[#c8401f]/10 px-3 py-2 text-sm font-semibold text-[#1e1912] ring-1 ring-[#c8401f]/30">
          Saved balls are still syncing. You can edit the match as soon as they finish.
        </p>
      )}

      {error && (
        <p role="alert" className="alert-error">
          {error}
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="rounded-xl bg-[#1e1912]/5 px-3 py-2 text-sm font-semibold text-[#1e1912] ring-1 ring-[#1e1912]/12"
        >
          {notice}
        </p>
      )}

      <div className="space-y-4 rounded-xl bg-[#ece0c6]/50 p-4 ring-1 ring-[#1e1912]/12">
        <NumberStepper
          label="Overs"
          value={overs}
          min={oversMin}
          max={50}
          disabled={busy}
          suffix={overs === 1 ? "over" : "overs"}
          onChange={setOvers}
          hint={
            oversMin > 1
              ? `Can't go below ${oversMin} overs because those overs are already bowled. Both innings use this many overs.`
              : "Both innings use this many overs. You can raise or lower it anytime."
          }
        />
        <NumberStepper
          label="Players per side"
          value={pps}
          min={sizeMin}
          max={11}
          disabled={busy}
          suffix={pps === 1 ? "player" : "players"}
          onChange={setPps}
          hint={
            sizeMin > 2
              ? `Can't go below ${sizeMin} while a team already has ${pickedMax} players.`
              : "Upper limit per team. Add players below."
          }
        />
        <button
          type="button"
          onClick={() => void saveSettings()}
          disabled={busy || !settingsChanged}
          className="btn-primary w-full"
        >
          {saving === "settings" ? "Saving…" : "Save changes"}
        </button>
      </div>

      {leagueError && (
        <p role="alert" className="alert-error">
          {leagueError}
        </p>
      )}

      <div className="space-y-3">
        <p className="text-xs font-bold uppercase tracking-wider text-[#1e1912]/55">Add a player</p>
        {renderTeam("A")}
        {renderTeam("B")}
      </div>
    </section>
  );
}
