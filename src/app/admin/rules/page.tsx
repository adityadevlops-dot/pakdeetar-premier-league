import type { Metadata } from "next";
import { AdminRules } from "@/components/AdminRules";

export const metadata: Metadata = { title: "League Rules — Pakdeetar Premier League" };

export default function AdminRulesPage() {
  return <AdminRules />;
}
