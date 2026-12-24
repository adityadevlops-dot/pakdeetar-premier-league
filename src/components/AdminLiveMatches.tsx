"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { RemoveMatchButton } from "@/components/RemoveMatchButton";
import { useIsAdmin } from "@/lib/useIsAdmin";
import { createClient, withTimeout } from "@/lib/supabase/client";

/** Matches that are not in the history list yet (live, toss or still being set up). */
const OPEN_STATUSES = ["setup", "toss", "innings_1", "break", "innings_2"] as const;

interface OpenMatch {
  id: string;
  team_a_name: string;
  team_b_name: string;
  status: string;
  updated_at: string;
}

const STATUS_LABELS: Record<string, string> = {
  setup: "Setting up",
  toss: "Toss",
  innings_1: "1st innings",
  break: "Innings break",
  innings_2: "2nd innings",
};

function dateText(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

/**
 * Admin-only list on the history page: live or unfinished matches (including
 * leftover test matches) that don't show up under completed matches. The admin
 * can remove them from here so the home page stays clean for everyone.
 */
export function AdminLiveMatches() {
  const admin = useIsAdmin();
  const [rows, setRows] = useState<OpenMatch[]>([]);
  const aliveRef = useRef(true);
  const busyRef = useRef(false);

  const reload = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    try {
      const supabase = createClient();
      const { data, error } = await withTimeout(
        supabase
          .from("matches")
          .select("id, team_a_name, team_b_name, status, updated_at")
          .in("status", [...OPEN_STATUSES])
          .order("updated_at", { ascending: false })
          .limit(30)
      );
      if (error) throw error;
      if (aliveRef.current) setRows((data ?? []) as OpenMatch[]);
    } catch (err) {
      console.error("Unfinished matches load failed:", err);
    } finally {
      busyRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (!admin) return;
    aliveRef.current = true;
    (async () => {
      await Promise.resolve();
      if (aliveRef.current) await reload();
    })();

    const supabase = createClient();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void reload(), 400);
    };
    const channel = supabase
      .channel("history:open-matches")
      .on("postgres_changes", { event: "*", schema: "public", table: "matches" }, schedule)
      .subscribe();

    const onVisible = () => {
      if (document.visibilityState === "visible") void reload();
    };
    const onOnline = () => void reload();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);

    return () => {
      aliveRef.current = false;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
      void supabase.removeChannel(channel);
    };
  }, [admin, reload]);

  if (!admin || rows.length === 0) return null;

  return (
    <section className="w-full space-y-3 text-left" aria-label="Live and unfinished matches">
      <div>
        <h2 className="text-xl font-bold text-[#d4a84b]">Live &amp; unfinished matches</h2>
        <p className="mt-1 text-sm text-[#f5efdf]/65">
          Admin only — these haven&apos;t finished, so they aren&apos;t in the list above. Remove
          test matches here to clear them from the home page.
        </p>
      </div>

      <ul className="space-y-2">
        {rows.map((match) => (
          <li key={match.id} className="card space-y-2 p-4">
            <Link
              href={`/match/${match.id}`}
              className="block rounded-xl transition-colors hover:bg-[#114232]"
            >
              <span className="block truncate text-lg font-bold text-[#f5efdf]">
                {match.team_a_name} vs {match.team_b_name}
              </span>
              <span className="block text-xs font-semibold uppercase tracking-wider text-[#f5efdf]/60">
                {STATUS_LABELS[match.status] ?? "In progress"} · {dateText(match.updated_at)}
              </span>
            </Link>
            <RemoveMatchButton
              matchId={match.id}
              matchLabel={`${match.team_a_name} vs ${match.team_b_name}`}
              onRemoved={() => {
                setRows((prev) => prev.filter((r) => r.id !== match.id));
                void reload();
              }}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
