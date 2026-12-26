"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { PlayerAvatar } from "@/components/PlayerAvatar";
import { friendlyError } from "@/lib/errors";
import { ROLE_LABELS, type Player } from "@/lib/players";
import { normalizeSavedTeam, type SavedTeam } from "@/lib/savedTeams";
import { createClient, withTimeout } from "@/lib/supabase/client";

interface Entry {
  key: string;
  player_id: string | null;
  guest_name: string | null;
  is_captain: boolean;
}

function entriesFrom(team?: SavedTeam): Entry[] {
  return (team?.members ?? []).map((m) => ({
    key: m.player_id ? m.player_id : `guest:${(m.guest_name ?? "").toLowerCase()}`,
    player_id: m.player_id,
    guest_name: m.guest_name,
    is_captain: m.is_captain,
  }));
}

/** Admin: save a team once (name + players + captain) and reuse it in matches. */
export function AdminTeams() {
  const [teams, setTeams] = useState<SavedTeam[]>([]);
  const [players, setPlayers] = useState<Player[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const supabase = createClient();
      const [teamsRes, playersRes] = await Promise.all([
        withTimeout(
          supabase
            .from("saved_teams")
            .select(
              "id, name, saved_team_players(player_id, guest_name, is_captain, created_at)"
            )
            .order("name", { ascending: true })
        ),
        withTimeout(
          supabase.from("players").select("*").eq("is_active", true).order("name", { ascending: true })
        ),
      ]);
      if (teamsRes.error) throw teamsRes.error;
      if (playersRes.error) throw playersRes.error;
      setTeams((teamsRes.data ?? []).map((row) => normalizeSavedTeam(row as never)));
      setPlayers((playersRes.data ?? []) as Player[]);
      setError(null);
    } catch (err) {
      console.error("Saved teams load failed:", err);
      setError("Couldn't load saved teams. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) void load();
    });
    return () => {
      cancelled = true;
    };
  }, [load]);

  async function remove(team: SavedTeam) {
    if (!confirm(`Delete saved team "${team.name}"? This cannot be undone.`)) return;
    try {
      const supabase = createClient();
      const { error: dbError } = await withTimeout(
        supabase.from("saved_teams").delete().eq("id", team.id)
      );
      if (dbError) throw dbError;
      setError(null);
      void load();
    } catch (err) {
      console.error("Saved team delete failed:", err);
      setError(friendlyError(err, "Couldn't delete this team. Please try again."));
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex-1">
          <p className="text-sm font-bold uppercase tracking-wider text-[#c8401f]">Admin</p>
          <h1 className="text-3xl font-extrabold text-[#c8401f]">Saved Teams</h1>
          <p className="mt-1 text-[#1e1912]/80">
            Save a team once — name, players and captain — then pick it while starting any match.
          </p>
        </div>
        <Link
          href="/admin"
          className="flex min-h-14 items-center rounded-xl bg-[#1e1912]/8 px-5 font-bold text-[#1e1912] ring-1 ring-[#1e1912]/25"
        >
          Players
        </Link>
      </div>

      {error && (
        <p role="alert" className="rounded-xl bg-red-900/60 p-4 font-semibold">{error}</p>
      )}

      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => {
            setAdding((v) => !v);
            setEditingId(null);
          }}
          className="flex min-h-14 items-center rounded-xl bg-[#c8401f] px-5 text-lg font-bold text-[#fff7e8]"
        >
          {adding ? "Close" : "Add team"}
        </button>
      </div>

      {adding && (
        <section className="rounded-2xl bg-[#f3e8d0] p-5 ring-1 ring-[#1e1912]/12">
          <h2 className="mb-4 text-xl font-bold text-[#c8401f]">New saved team</h2>
          <SavedTeamForm
            players={players}
            onDone={() => {
              setAdding(false);
              void load();
            }}
            onCancel={() => setAdding(false)}
          />
        </section>
      )}

      {loading ? (
        <p className="text-lg text-[#1e1912]/80">Loading saved teams…</p>
      ) : teams.length === 0 ? (
        <p className="rounded-xl bg-[#f3e8d0] p-5 text-lg ring-1 ring-[#1e1912]/12">
          No saved teams yet. Tap “Add team” to create the first one.
        </p>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {teams.map((team) => (
            <div key={team.id} className="space-y-2">
              <section className="rounded-2xl bg-[#f3e8d0] p-5 ring-1 ring-[#1e1912]/12">
                <div className="flex items-start justify-between gap-3">
                  <h2 className="text-xl font-extrabold text-[#1e1912]">{team.name}</h2>
                  <span className="shrink-0 rounded-full bg-[#1e1912]/8 px-3 py-1 text-sm font-bold text-[#1e1912]/85 ring-1 ring-[#1e1912]/18">
                    {team.members.length} player{team.members.length === 1 ? "" : "s"}
                  </span>
                </div>
                {team.members.length === 0 ? (
                  <p className="mt-2 text-[#1e1912]/70">No players in this team yet.</p>
                ) : (
                  <ul className="mt-3 space-y-2">
                    {team.members.map((m, index) => {
                      const player = m.player_id
                        ? players.find((p) => p.id === m.player_id)
                        : undefined;
                      const name = player?.name ?? m.guest_name ?? "Player";
                      return (
                        <li
                          key={m.player_id ?? `guest-${index}`}
                          className="flex items-center gap-3 rounded-xl bg-[#ece0c6]/60 p-2.5 ring-1 ring-[#1e1912]/12"
                        >
                          <PlayerAvatar name={name} photoUrl={player?.photo_url} size="sm" />
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-bold text-[#1e1912]">{name}</p>
                            <p className="truncate text-xs text-[#1e1912]/60">
                              {player
                                ? ROLE_LABELS[player.role]
                                : m.guest_name
                                  ? "Guest player"
                                  : "Player"}
                            </p>
                          </div>
                          {m.is_captain && (
                            <span className="shrink-0 rounded-full bg-[#c8401f] px-2 py-0.5 text-xs font-extrabold text-[#fff7e8]">
                              Captain
                            </span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
              {editingId === team.id ? (
                <section className="rounded-2xl bg-[#f3e8d0] p-5 ring-1 ring-[#1e1912]/12">
                  <h3 className="mb-4 text-lg font-bold text-[#c8401f]">Edit {team.name}</h3>
                  <SavedTeamForm
                    team={team}
                    players={players}
                    onDone={() => {
                      setEditingId(null);
                      void load();
                    }}
                    onCancel={() => setEditingId(null)}
                  />
                </section>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingId(team.id)}
                    className="flex min-h-14 flex-1 items-center justify-center rounded-xl bg-[#c8401f] px-4 font-bold text-[#fff7e8]"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => void remove(team)}
                    className="flex min-h-14 flex-1 items-center justify-center rounded-xl bg-red-800 px-4 font-bold text-white"
                  >
                    Delete
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function SavedTeamForm({
  team,
  players,
  onDone,
  onCancel,
}: {
  team?: SavedTeam;
  players: Player[];
  onDone: () => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(team?.name ?? "");
  const [entries, setEntries] = useState<Entry[]>(() => entriesFrom(team));
  const [search, setSearch] = useState("");
  const [guestName, setGuestName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const playerById = useMemo(() => new Map(players.map((p) => [p.id, p])), [players]);
  const chosenIds = useMemo(
    () => new Set(entries.map((e) => e.player_id).filter((id): id is string => Boolean(id))),
    [entries]
  );
  const availablePlayers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return players.filter(
      (p) => !chosenIds.has(p.id) && (!q || p.name.toLowerCase().includes(q))
    );
  }, [players, chosenIds, search]);

  const full = entries.length >= 11;

  function nameOf(entry: Entry): string {
    if (entry.player_id) return playerById.get(entry.player_id)?.name ?? "Player";
    return entry.guest_name ?? "Guest";
  }

  function addPlayer(player: Player) {
    if (busy) return;
    if (entries.length >= 11) {
      setError("A team can have at most 11 players.");
      return;
    }
    setError(null);
    setEntries((prev) => [
      ...prev,
      { key: player.id, player_id: player.id, guest_name: null, is_captain: false },
    ]);
  }

  function addGuest() {
    if (busy) return;
    const guest = guestName.trim().replace(/\s+/g, " ");
    if (!guest) {
      setError("Enter the guest's name first.");
      return;
    }
    if (guest.length > 80) {
      setError("Guest names can be up to 80 characters.");
      return;
    }
    if (entries.some((e) => e.guest_name && e.guest_name.toLowerCase() === guest.toLowerCase())) {
      setError(`Guest "${guest}" is already in this team.`);
      return;
    }
    if (entries.length >= 11) {
      setError("A team can have at most 11 players.");
      return;
    }
    setError(null);
    setEntries((prev) => [
      ...prev,
      {
        key: `guest:${crypto.randomUUID()}`,
        player_id: null,
        guest_name: guest,
        is_captain: false,
      },
    ]);
    setGuestName("");
  }

  function removeEntry(key: string) {
    if (busy) return;
    setError(null);
    setEntries((prev) => prev.filter((e) => e.key !== key));
  }

  function makeCaptain(key: string) {
    if (busy) return;
    setError(null);
    setEntries((prev) => prev.map((e) => ({ ...e, is_captain: e.key === key })));
  }

  async function save() {
    if (busy) return;
    const teamName = name.trim().replace(/\s+/g, " ");
    if (!teamName) {
      setError("Enter a name for this team.");
      return;
    }
    if (teamName.length > 40) {
      setError("Team names can be up to 40 characters.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const supabase = createClient();
      const { error: rpcError } = await withTimeout(
        supabase.rpc("save_saved_team", {
          p_team_id: team?.id ?? null,
          p_name: teamName,
          p_entries: entries.map((e) => ({
            player_id: e.player_id,
            guest_name: e.guest_name,
            is_captain: e.is_captain,
          })),
        })
      );
      if (rpcError) throw rpcError;
      onDone();
    } catch (err) {
      console.error("Saved team save failed:", err);
      setError(friendlyError(err, "Couldn't save this team. Check your connection and try again."));
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <label htmlFor="saved-team-name" className="mb-1 block font-bold">Team name *</label>
        <input
          id="saved-team-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={40}
          autoComplete="off"
          placeholder="e.g. Pakdeetar XI"
          className="input"
        />
      </div>

      {error && (
        <p role="alert" className="rounded-xl bg-red-900/60 p-3 font-semibold">{error}</p>
      )}

      <div>
        <h3 className="font-bold text-[#1e1912]">Players in this team ({entries.length})</h3>
        {entries.length === 0 ? (
          <p className="mt-2 rounded-xl bg-[#ece0c6]/50 p-4 text-[#1e1912]/70">
            No players yet. Add from the list below or add a guest.
          </p>
        ) : (
          <ul className="mt-2 space-y-2">
            {entries.map((entry) => {
              const player = entry.player_id ? playerById.get(entry.player_id) : undefined;
              const displayName = nameOf(entry);
              return (
                <li key={entry.key} className="rounded-xl bg-[#ece0c6]/60 p-3 ring-1 ring-[#1e1912]/12">
                  <div className="flex items-center gap-3">
                    <PlayerAvatar name={displayName} photoUrl={player?.photo_url} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate font-bold text-[#1e1912]">{displayName}</p>
                        {entry.is_captain && (
                          <span className="rounded-full bg-[#c8401f] px-2 py-0.5 text-xs font-extrabold text-[#fff7e8]">
                            Captain
                          </span>
                        )}
                        {!entry.player_id && (
                          <span className="rounded-full bg-[#1e1912]/8 px-2 py-0.5 text-xs font-bold text-[#1e1912]/85 ring-1 ring-[#1e1912]/18">
                            Guest
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="mt-2 flex gap-2">
                    <button
                      type="button"
                      onClick={() => makeCaptain(entry.key)}
                      disabled={busy || entry.is_captain}
                      className={`flex min-h-14 flex-1 items-center justify-center rounded-xl px-3 text-sm font-bold ${
                        entry.is_captain
                          ? "bg-[#c8401f] text-[#fff7e8]"
                          : "bg-[#1e1912]/8 text-[#1e1912] ring-1 ring-[#1e1912]/25 disabled:opacity-60"
                      }`}
                    >
                      {entry.is_captain ? "Captain" : "Make captain"}
                    </button>
                    <button
                      type="button"
                      onClick={() => removeEntry(entry.key)}
                      disabled={busy}
                      className="flex min-h-14 flex-1 items-center justify-center rounded-xl bg-[#1e1912]/5 px-3 text-sm font-bold text-[#a3231a] ring-1 ring-[#1e1912]/18 disabled:opacity-50"
                    >
                      Remove
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="space-y-3 rounded-xl bg-[#ece0c6]/50 p-4 ring-1 ring-[#1e1912]/12">
        <h3 className="font-bold text-[#1e1912]">Add league players</h3>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search players by name…"
          aria-label="Search players to add"
          className="input"
          autoComplete="off"
        />
        {full ? (
          <p className="text-sm text-[#1e1912]/70">Team is full (11 players). Remove someone to add another.</p>
        ) : availablePlayers.length === 0 ? (
          <p className="text-sm text-[#1e1912]/70">
            {players.length === 0
              ? "No league players yet. You can add a guest below."
              : search.trim()
                ? `No players match “${search.trim()}”.`
                : "All league players are already in this team."}
          </p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {availablePlayers.map((player) => (
              <button
                key={player.id}
                type="button"
                onClick={() => addPlayer(player)}
                disabled={busy}
                className="flex min-h-14 items-center gap-3 rounded-xl bg-[#1e1912]/8 px-3 py-2 text-left ring-1 ring-[#1e1912]/25 hover:bg-[#1e1912]/12 disabled:opacity-60"
              >
                <PlayerAvatar name={player.name} photoUrl={player.photo_url} size="sm" />
                <span className="min-w-0">
                  <span className="block truncate font-bold text-[#1e1912]">{player.name}</span>
                  <span className="block truncate text-xs text-[#1e1912]/65">
                    {ROLE_LABELS[player.role]} · Tap to add
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}

        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="min-w-0 flex-1">
            <label htmlFor="saved-team-guest" className="mb-1 block font-bold">Guest player</label>
            <input
              id="saved-team-guest"
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
              maxLength={80}
              autoComplete="off"
              placeholder="e.g. Rohit (guest)"
              className="input"
            />
          </div>
          <button
            type="button"
            onClick={addGuest}
            disabled={busy || full || !guestName.trim()}
            className="btn-ghost min-w-0"
          >
            Add guest
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <button type="button" onClick={() => void save()} disabled={busy} className="btn-primary flex-1">
          {busy ? "Saving…" : "Save team"}
        </button>
        <button type="button" onClick={onCancel} disabled={busy} className="btn-ghost flex-1">
          Cancel
        </button>
      </div>
    </div>
  );
}
