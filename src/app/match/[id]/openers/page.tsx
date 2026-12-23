import type { Metadata } from "next";
import { MatchOpeners } from "@/components/MatchOpeners";

export const metadata: Metadata = { title: "Openers — Pakdeetar Premier League" };

// The match id comes from the URL, so this page renders per request.
export const instant = false;

export default async function MatchOpenersPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <MatchOpeners matchId={id} />;
}
