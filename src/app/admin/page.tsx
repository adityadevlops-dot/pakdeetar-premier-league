"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient, withTimeout } from "@/lib/supabase/client";
import { friendlyError } from "@/lib/errors";
import { PlayerForm } from "@/components/PlayerForm";
import { PlayerCard } from "@/components/PlayerCard";
import type { Player } from "@/lib/players";

/** Admin player management. Access is enforced by the server and the database. */
export default function AdminPlayersPage() {
  const router = useRouter();
  const [players, setPlayers] = useState<Player[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [showHidden, setShowHidden] = useState(true);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const supabase = createClient();
      const { data, error: dbError } = await withTimeout(
        supabase.from("players").select("*").order("created_at", { ascending: false })
      );
      if (dbError) {
        console.error("Players load failed:", dbError);
        setError("Couldn't load players. Check your connection and try again.");
      } else {
        setPlayers((data ?? []) as Player[]);
        setError(null);
      }
    } catch (err) {
      console.error("Players load failed:", err);
      setError("Couldn't load players. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Run after the first paint so loading state settles asynchronously.
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) void load();
    });
    return () => {
      cancelled = true;
    };
  }, [load]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return players.filter(
      (p) =>
        (showHidden || p.is_active) &&
        (!q || p.name.toLowerCase().includes(q))
    );
  }, [players, search, showHidden]);

  async function setActive(player: Player, active: boolean) {
    try {
      const supabase = createClient();
      const { error: dbError } = await withTimeout(
        supabase.from("players").update({ is_active: active }).eq("id", player.id)
      );
      if (dbError) {
        console.error("Player update failed:", dbError);
        setError("Couldn't update this player. Please try again.");
      } else {
        setError(null);
        void load();
      }
    } catch (err) {
      console.error("Player update failed:", err);
      setError(friendlyError(err, "Couldn't update this player. Please try again."));
    }
  }

  async function remove(player: Player) {
    if (!confirm(`Delete ${player.name} permanently? This cannot be undone.`)) return;
    try {
      const supabase = createClient();
      const { error: dbError } = await withTimeout(
        supabase.from("players").delete().eq("id", player.id)
      );
      if (dbError) {
        console.error("Player delete failed:", dbError);
        setError("Couldn't delete this player. Please try again.");
      } else {
        setError(null);
        void load();
      }
    } catch (err) {
      console.error("Player delete failed:", err);
      setError(friendlyError(err, "Couldn't delete this player. Please try again."));
    }
  }

  async function signOut() {
    await createClient().auth.signOut();
    router.push("/admin/login");
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex-1">
          <h1 className="text-3xl font-extrabold text-[#c8401f]">Player Management</h1>
          <p className="mt-1 text-[#1e1912]/80">
            Add, edit, hide or remove league players, save teams and write the league rules.
          </p>
        </div>
        <Link
          href="/admin/teams"
          className="flex min-h-14 items-center rounded-xl bg-[#1e1912]/8 px-5 font-bold text-[#1e1912] ring-1 ring-[#1e1912]/25"
        >
          Saved teams
        </Link>
        <Link
          href="/admin/rules"
          className="flex min-h-14 items-center rounded-xl bg-[#1e1912]/8 px-5 font-bold text-[#1e1912] ring-1 ring-[#1e1912]/25"
        >
          League rules
        </Link>
        <button
          type="button" onClick={signOut}
          className="flex min-h-14 items-center rounded-xl bg-[#1e1912]/8 px-5 font-bold text-[#1e1912] ring-1 ring-[#1e1912]/25"
        >
          Sign out
        </button>
      </div>

      {error && (
        <p role="alert" className="rounded-xl bg-red-900/60 p-4 font-semibold">{error}</p>
      )}

      <div className="flex flex-wrap gap-3">
        <input
          type="search" value={search} onChange={(e) => setSearch(e.target.value)}
          placeholder="Search players by name…"
          aria-label="Search players"
          className="min-h-14 min-w-56 flex-1 rounded-xl bg-[#f3e8d0] px-4 text-lg text-[#1e1912] ring-1 ring-[#1e1912]/25 outline-none focus:ring-2 focus:ring-[#c8401f]"
        />
        <label className="flex min-h-14 items-center gap-2 rounded-xl bg-[#f3e8d0] px-4 font-bold ring-1 ring-[#1e1912]/12">
          <input
            type="checkbox" checked={showHidden}
            onChange={(e) => setShowHidden(e.target.checked)}
            className="h-6 w-6 accent-[#c8401f]"
          />
          Show hidden
        </label>
        <button
          type="button" onClick={() => { setAdding((v) => !v); setEditingId(null); }}
          className="flex min-h-14 items-center rounded-xl bg-[#c8401f] px-5 text-lg font-bold text-[#fff7e8]"
        >
          {adding ? "Close" : "Add player"}
        </button>
      </div>

      {adding && (
        <section className="rounded-2xl bg-[#f3e8d0] p-5 ring-1 ring-[#1e1912]/12">
          <h2 className="mb-4 text-xl font-bold text-[#c8401f]">New player</h2>
          <PlayerForm
            onDone={() => { setAdding(false); void load(); }}
            onCancel={() => setAdding(false)}
          />
        </section>
      )}

      {loading ? (
        <p className="text-lg text-[#1e1912]/80">Loading players…</p>
      ) : visible.length === 0 ? (
        <p className="rounded-xl bg-[#f3e8d0] p-5 text-lg ring-1 ring-[#1e1912]/12">
          No players{search ? ` match “${search}”` : " yet"}. Tap “Add player” to create the first one.
        </p>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {visible.map((player) => (
            <div key={player.id} className="space-y-2">
              <PlayerCard player={player} />
              {editingId === player.id ? (
                <section className="rounded-2xl bg-[#f3e8d0] p-5 ring-1 ring-[#1e1912]/12">
                  <h3 className="mb-4 text-lg font-bold text-[#c8401f]">Edit {player.name}</h3>
                  <PlayerForm
                    player={player}
                    onDone={() => { setEditingId(null); void load(); }}
                    onCancel={() => setEditingId(null)}
                  />
                </section>
              ) : (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button" onClick={() => setEditingId(player.id)}
                    className="flex min-h-14 flex-1 items-center justify-center rounded-xl bg-[#c8401f] px-4 font-bold text-[#fff7e8]"
                  >
                    Edit
                  </button>
                  <button
                    type="button" onClick={() => void setActive(player, !player.is_active)}
                    className="flex min-h-14 flex-1 items-center justify-center rounded-xl bg-[#1e1912]/8 px-4 font-bold text-[#1e1912] ring-1 ring-[#1e1912]/25"
                  >
                    {player.is_active ? "Hide" : "Show"}
                  </button>
                  <button
                    type="button" onClick={() => void remove(player)}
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
