import type { Metadata } from "next";
import { RulesView } from "@/components/RulesView";

export const metadata: Metadata = { title: "League Rules — Pakdeetar Premier League" };

export default function RulesPage() {
  return <RulesView />;
}
