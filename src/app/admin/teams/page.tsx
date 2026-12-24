import type { Metadata } from "next";
import { AdminTeams } from "@/components/AdminTeams";

export const metadata: Metadata = { title: "Saved Teams — Pakdeetar Premier League" };

export default function AdminTeamsPage() {
  return <AdminTeams />;
}
