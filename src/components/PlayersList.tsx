"use client";

import { useCallback, useEffect, useState } from "react";
import { PlayerCard } from "@/components/PlayerCard";
import { createClient, withTimeout } from "@/lib/supabase/client";
import type { Player } from "@/lib/players";

/** Browser-side player list. Reads only active players (RLS allows public read). */
export function PlayersList() {
  const [players, setPlayers] = useState<Player[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const supabase = createClient();
      const { data, error: dbError } = await withTimeout(
        supabase
          .from("players")
          .select("*")
          .eq("is_active", true)
          .order("name", { ascending: true })
      );
      if (dbError) {
        console.error("Players load failed:", dbError);
        setError("Couldn't load players right now. Check your connection and try again.");
      } else {
        setPlayers((data ?? []) as Player[]);
        setError(null);
      }
    } catch (err) {
      console.error("Players load failed:", err);
      setError("Couldn't load players right now. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Run after the first paint so loading state settles asynchronously.
    let cancelled = false;
    async function start() {
      await Promise.resolve();
      if (!cancelled) await load();
    }
    void start();
    return () => {
      cancelled = true;
    };
  }, [load]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="h-gold text-3xl">Players</h1>
        <p className="mt-1 text-[#1e1912]/80">
          Permanent league players. Guests appear only inside a match scorecard.
        </p>
      </div>

      {error && (
        <p role="alert" className="alert-error">
          {error}
        </p>
      )}

      {loading && !error && (
        <p className="text-lg text-[#1e1912]/80">Loading players…</p>
      )}

      {!loading && !error && players.length === 0 && (
        <p className="card p-5 text-lg text-[#1e1912]/85">
          No players yet. League players will appear here once they are added.
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        {players.map((player) => (
          <PlayerCard key={player.id} player={player} />
        ))}
      </div>
    </div>
  );
}
