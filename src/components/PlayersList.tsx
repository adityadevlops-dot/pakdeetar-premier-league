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
        setError(dbError.message);
      } else {
        setPlayers((data ?? []) as Player[]);
        setError(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load players.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="h-gold text-3xl">Players</h1>
        <p className="mt-1 text-[#f5efdf]/80">
          Permanent league players. Guests appear only inside a match scorecard.
        </p>
      </div>

      {error && (
        <p role="alert" className="alert-error">
          Could not load players: {error}
        </p>
      )}

      {loading && !error && (
        <p className="text-lg text-[#f5efdf]/80">Loading players…</p>
      )}

      {!loading && !error && players.length === 0 && (
        <p className="card p-5 text-lg text-[#f5efdf]/85">
          No players yet. The super admin adds the first players from the admin
          panel.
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
