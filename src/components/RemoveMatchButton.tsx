"use client";

import { useState } from "react";
import { friendlyError } from "@/lib/errors";
import { createClient, withTimeout } from "@/lib/supabase/client";

/**
 * Admin-only "Remove" for a match. Two taps (Remove → Yes, remove) so a match
 * can never be deleted by accident. The database itself checks that the caller
 * is an admin and removes the line-up, innings and ball-by-ball rows with it.
 */
export function RemoveMatchButton({
  matchId,
  matchLabel,
  onRemoved,
}: {
  matchId: string;
  matchLabel: string;
  onRemoved: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const supabase = createClient();
      const { error: rpcError } = await withTimeout(
        supabase.rpc("delete_match", { p_match_id: matchId })
      );
      if (rpcError) throw rpcError;
      onRemoved();
    } catch (err) {
      console.error("Remove match failed:", err);
      setError(
        friendlyError(err, "Couldn't remove this match. Check your connection and try again.")
      );
      setBusy(false);
    }
  }

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => {
          setError(null);
          setConfirming(true);
        }}
        className="inline-flex min-h-12 items-center rounded-xl px-3 text-sm font-bold text-[#f5efdf]/70 underline underline-offset-4 hover:bg-white/10 hover:text-[#f5efdf]"
      >
        Remove
      </button>
    );
  }

  return (
    <div className="w-full space-y-2 rounded-xl bg-[#06231b]/70 p-3 text-left ring-1 ring-white/10">
      <p className="text-sm font-semibold text-[#f5efdf]">
        Remove {matchLabel}? Its scorecard and every ball will be deleted for good.
      </p>
      {error && (
        <p role="alert" className="alert-error text-sm">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => void remove()}
          disabled={busy}
          className="btn-danger min-h-14 flex-1 text-base"
        >
          {busy ? "Removing…" : "Yes, remove"}
        </button>
        <button
          type="button"
          onClick={() => {
            setError(null);
            setConfirming(false);
          }}
          disabled={busy}
          className="btn-ghost min-h-14 flex-1 text-base"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
