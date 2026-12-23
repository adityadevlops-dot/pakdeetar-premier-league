import type { Metadata } from "next";
import { PlayersList } from "@/components/PlayersList";

export const metadata: Metadata = { title: "Players — Pakdeetar Premier League" };

/**
 * Public player list (PRD §2/§4): viewers see active players, no login.
 * The data is fetched in the browser (PlayersList) so the page never
 * depends on a database call during Vercel's build/prerender step.
 */
export default function PlayersPage() {
  return <PlayersList />;
}
