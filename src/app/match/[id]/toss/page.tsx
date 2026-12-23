import type { Metadata } from "next";
import { MatchToss } from "@/components/MatchToss";

export const metadata: Metadata = { title: "Toss — Pakdeetar Premier League" };

// The match id comes from the URL, so this page renders per request.
export const instant = false;

export default async function MatchTossPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <MatchToss matchId={id} />;
}
