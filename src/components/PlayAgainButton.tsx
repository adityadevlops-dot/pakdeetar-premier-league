"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ensureScorerUser } from "@/lib/auth";
import { friendlyError } from "@/lib/errors";
import { createClient, withTimeout } from "@/lib/supabase/client";

/**
 * One-tap rematch: copies the teams, players, overs and rules of a finished
 * match into a fresh match and jumps straight to the toss. Players can still
 * be changed from the toss screen ("Change players") before the coin is flipped.
 */
export function PlayAgainButton({
  matchId,
  className = "w-full",
}: {
  matchId: string;
  className?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function playAgain() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const supabase = createClient();
      await ensureScorerUser(supabase);
      const { data, error: rpcError } = await withTimeout(
        supabase.rpc("restart_match", { p_match_id: matchId })
      );
      if (rpcError) throw rpcError;
      const newId = typeof data === "string" ? data : null;
      if (!newId) {
        throw new Error("Couldn't start a new match. Please try again.");
      }
      router.push(`/match/${newId}/toss`);
    } catch (err) {
      console.error("Play again failed:", err);
      setError(
        friendlyError(err, "Couldn't start a new match. Check your connection and try again.")
      );
      setBusy(false);
    }
  }

  return (
    <div className="w-full space-y-2">
      {error && (
        <p role="alert" className="alert-error text-left">
          {error}
        </p>
      )}
      <button
        type="button"
        onClick={() => void playAgain()}
        disabled={busy}
        className={`btn-primary ${className}`}
      >
        {busy ? "Setting up the rematch…" : "Play again"}
      </button>
      <p className="text-center text-sm text-[#f5efdf]/65">
        Same teams, players and rules — straight to the toss. You can still change players before
        the coin is flipped.
      </p>
    </div>
  );
}
