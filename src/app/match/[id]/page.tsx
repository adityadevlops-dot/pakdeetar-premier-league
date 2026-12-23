import type { Metadata } from "next";
import { MatchViewer } from "@/components/MatchViewer";

export const metadata: Metadata = { title: "Live match — Pakdeetar Premier League" };

// The match id comes from the URL, so this page renders per request.
export const instant = false;

export default async function MatchViewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <MatchViewer matchId={id} />;
}
