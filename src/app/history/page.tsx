import type { Metadata } from "next";
import { AdminLiveMatches } from "@/components/AdminLiveMatches";
import { MatchHistory } from "@/components/MatchHistory";

export const metadata: Metadata = { title: "Match History — Pakdeetar Premier League" };

/**
 * Completed matches and their results. Data is fetched in the browser
 * (MatchHistory) so the page never depends on a database call at build time.
 */
export default function HistoryPage() {
  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-6">
      <div>
        <p className="text-sm font-bold uppercase tracking-wider text-[#d4a84b]">
          Pakdeetar Premier League
        </p>
        <h1 className="h-gold text-2xl sm:text-3xl">Match history</h1>
      </div>
      <MatchHistory limit={30} title="Completed matches" allowAdminDelete />
      <AdminLiveMatches />
    </div>
  );
}
