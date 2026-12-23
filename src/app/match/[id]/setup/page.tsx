import type { Metadata } from "next";
import { MatchSetup } from "@/components/MatchSetup";

export const metadata: Metadata = { title: "Match settings — Pakdeetar Premier League" };

// The match id comes from the URL, so this page renders per request.
export const instant = false;

export default async function EditMatchSetupPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <MatchSetup matchId={id} />;
}
