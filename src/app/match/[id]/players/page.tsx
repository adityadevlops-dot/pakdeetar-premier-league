import type { Metadata } from "next";
import { MatchPlayers } from "@/components/MatchPlayers";

export const metadata: Metadata = { title: "Pick players — Pakdeetar Premier League" };

// The match id comes from the URL, so this page renders per request.
export const instant = false;

export default async function MatchPlayersPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <MatchPlayers matchId={id} />;
}
