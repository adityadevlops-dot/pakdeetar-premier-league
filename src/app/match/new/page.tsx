import type { Metadata } from "next";
import { MatchSetup } from "@/components/MatchSetup";

export const metadata: Metadata = { title: "Match setup — Pakdeetar Premier League" };

export default function NewMatchPage() {
  return <MatchSetup />;
}
