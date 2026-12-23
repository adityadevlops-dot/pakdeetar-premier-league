import type { Metadata } from "next";
import { MatchLive } from "@/components/MatchLive";

export const metadata: Metadata = { title: "Live scoring — Pakdeetar Premier League" };

// The match id comes from the URL, so this page renders per request.
export const instant = false;

export default async function MatchLivePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <MatchLive matchId={id} />;
}
