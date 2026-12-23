"use client";

import { useState } from "react";
import { createClient, withTimeout } from "@/lib/supabase/client";
import type { BattingHand, Player, PlayerRole } from "@/lib/players";

const selectClass =
  "min-h-14 w-full rounded-xl bg-[#06231b] px-3 text-lg text-[#f5efdf] ring-1 ring-white/20 outline-none focus:ring-2 focus:ring-[#d4a84b]";
const inputClass =
  "min-h-14 w-full rounded-xl bg-[#06231b] px-4 text-lg text-[#f5efdf] ring-1 ring-white/20 outline-none focus:ring-2 focus:ring-[#d4a84b]";

export function PlayerForm({
  player,
  onDone,
  onCancel,
}: {
  player?: Player;
  onDone: () => void;
  onCancel?: () => void;
}) {
  const [name, setName] = useState(player?.name ?? "");
  const [role, setRole] = useState<PlayerRole>(player?.role ?? "batsman");
  const [battingHand, setBattingHand] = useState<BattingHand>(
    player?.batting_hand ?? "right"
  );
  const [bowlingStyle, setBowlingStyle] = useState(player?.bowling_style ?? "");
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError("Please enter the player's name.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const supabase = createClient();

      let photoUrl = player?.photo_url ?? null;
      if (photoFile) {
        const ext =
          photoFile.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") ||
          "jpg";
        const path = `${crypto.randomUUID()}.${ext}`;
        const { error: uploadError } = await withTimeout(
          supabase.storage
            .from("player-photos")
            .upload(path, photoFile, {
              contentType: photoFile.type,
              upsert: false,
            })
        );
        if (uploadError) {
          setError(`Photo upload failed: ${uploadError.message}`);
          return;
        }
        photoUrl = supabase.storage
          .from("player-photos")
          .getPublicUrl(path).data.publicUrl;
      }

      const payload = {
        name: name.trim(),
        role,
        batting_hand: battingHand,
        bowling_style: bowlingStyle.trim() || null,
        photo_url: photoUrl,
      };

      const { error: dbError } = await withTimeout(
        player
          ? supabase.from("players").update(payload).eq("id", player.id)
          : supabase.from("players").insert(payload)
      );

      if (dbError) {
        setError(
          `${dbError.message} — if this says permission denied (403) or 401, you are not logged in as the super admin, or the Supabase keys in Vercel are wrong. Log out, log in again at /admin/login, then retry.`
        );
        return;
      }
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div>
        <label htmlFor="p-name" className="mb-1 block font-bold">Name *</label>
        <input
          id="p-name" required value={name}
          onChange={(e) => setName(e.target.value)}
          className={inputClass} autoComplete="off"
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="p-role" className="mb-1 block font-bold">Role</label>
          <select id="p-role" value={role} onChange={(e) => setRole(e.target.value as PlayerRole)} className={selectClass}>
            <option value="batsman">Batsman</option>
            <option value="bowler">Bowler</option>
            <option value="all-rounder">All-rounder</option>
            <option value="wicketkeeper">Wicketkeeper</option>
          </select>
        </div>
        <div>
          <label htmlFor="p-hand" className="mb-1 block font-bold">Batting hand</label>
          <select id="p-hand" value={battingHand} onChange={(e) => setBattingHand(e.target.value as BattingHand)} className={selectClass}>
            <option value="right">Right</option>
            <option value="left">Left</option>
          </select>
        </div>
      </div>

      <div>
        <label htmlFor="p-bowl" className="mb-1 block font-bold">Bowling style (optional)</label>
        <input
          id="p-bowl" value={bowlingStyle}
          onChange={(e) => setBowlingStyle(e.target.value)}
          placeholder="e.g. Right-arm medium, Off-spin"
          className={inputClass} autoComplete="off"
        />
      </div>

      <div>
        <label htmlFor="p-photo" className="mb-1 block font-bold">Photo (optional)</label>
        <input
          id="p-photo" type="file" accept="image/*"
          onChange={(e) => setPhotoFile(e.target.files?.[0] ?? null)}
          className="w-full text-[#f5efdf] file:mr-3 file:min-h-12 file:rounded-lg file:bg-[#d4a84b] file:px-4 file:font-bold file:text-[#06231b]"
        />
        <p className="mt-1 text-sm text-[#f5efdf]/70">
          No photo? Initials are shown instead.
        </p>
      </div>

      {error && (
        <p role="alert" className="rounded-xl bg-red-900/60 p-3 font-semibold">{error}</p>
      )}

      <div className="flex flex-wrap gap-3">
        <button
          type="submit" disabled={busy}
          className="flex min-h-14 flex-1 items-center justify-center rounded-xl bg-[#d4a84b] px-6 text-lg font-bold text-[#06231b] disabled:opacity-60"
        >
          {busy ? "Saving…" : player ? "Save changes" : "Add player"}
        </button>
        {onCancel && (
          <button
            type="button" onClick={onCancel}
            className="flex min-h-14 items-center justify-center rounded-xl bg-white/10 px-6 text-lg font-bold text-[#f5efdf] ring-1 ring-white/20"
          >
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
