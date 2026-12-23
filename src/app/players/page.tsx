import type { Metadata } from "next";
import { PlayerCard } from "@/components/PlayerCard";
import { createClient } from "@/lib/supabase/server";
import type { Player } from "@/lib/players";

export const metadata: Metadata = { title: "Players — Pakdeetar Premier League" };
// Live database read — opt this route out of static prerendering (Next 16).
export const instant = false;

/** Public player list (PRD §2/§4): viewers see active players, no login. */
export default async function PlayersPage() {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("players")
    .select("*")
    .order("name", { ascending: true });
  const players = (data ?? []) as Player[];
  const visible = players.filter((p) => p.is_active);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-extrabold text-[#d4a84b]">Players</h1>
        <p className="mt-1 text-[#f5efdf]/80">
          Permanent league players. Guests appear only inside a match scorecard.
        </p>
      </div>

      {error && (
        <p role="alert" className="rounded-xl bg-red-900/60 p-4 font-semibold">
          Could not load players yet. If this is a fresh setup, run the SQL in
          Supabase and add your env vars — see SETUP.md.
        </p>
      )}

      {!error && visible.length === 0 && (
        <p className="rounded-xl bg-[#0b3226] p-5 text-lg text-[#f5efdf]/85 ring-1 ring-white/10">
          No players yet. The super admin adds the first players from the admin
          panel.
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        {visible.map((player) => (
          <PlayerCard key={player.id} player={player} />
        ))}
      </div>
    </div>
  );
}
