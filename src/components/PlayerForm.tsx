"use client";

import { useEffect, useRef, useState } from "react";
import { Select, type SelectOption } from "@/components/Select";
import { createClient, withTimeout } from "@/lib/supabase/client";
import { friendlyError } from "@/lib/errors";
import { PHOTO_TYPES, PhotoError, preparePhoto } from "@/lib/photo";
import {
  initialsOf,
  type BattingHand,
  type Player,
  type PlayerRole,
} from "@/lib/players";

const ROLE_OPTIONS: readonly SelectOption<PlayerRole>[] = [
  { value: "batsman", label: "Batsman" },
  { value: "bowler", label: "Bowler" },
  { value: "all-rounder", label: "All-rounder" },
  { value: "wicketkeeper", label: "Wicketkeeper" },
];

const HAND_OPTIONS: readonly SelectOption<BattingHand>[] = [
  { value: "right", label: "Right-hand bat" },
  { value: "left", label: "Left-hand bat" },
];

const PHOTO_ERROR_TEXT = {
  "too-big": "That photo is larger than 5 MB. Please choose a smaller image.",
  unsupported: "Please choose a JPG, PNG, WebP, GIF or AVIF image.",
  unreadable: "Couldn't read that photo. Please try choosing it again or use a different photo.",
} as const;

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
  const [converting, setConverting] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(
    player?.photo_url ?? null
  );
  const [removePhoto, setRemovePhoto] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const objectUrlRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Free the temporary browser preview when the form closes.
  useEffect(() => {
    return () => {
      if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
    };
  }, []);

  function releaseObjectUrl() {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
  }

  async function onPickPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    // Clear the input so the same photo can be picked again after an error.
    e.target.value = "";
    if (!file) return;

    setConverting(true);
    setError(null);
    try {
      // iPhone gallery photos (HEIC) are made into a normal JPEG right here.
      const prepared = await preparePhoto(file);
      releaseObjectUrl();
      const url = URL.createObjectURL(prepared);
      objectUrlRef.current = url;
      setPreviewUrl(url);
      setPhotoFile(prepared);
      setRemovePhoto(false);
    } catch (err) {
      if (err instanceof PhotoError) {
        setError(PHOTO_ERROR_TEXT[err.problem]);
      } else {
        console.error("Photo pick failed:", err);
        setError(PHOTO_ERROR_TEXT.unreadable);
      }
    } finally {
      setConverting(false);
    }
  }

  function clearPhoto() {
    releaseObjectUrl();
    setPreviewUrl(null);
    setPhotoFile(null);
    setRemovePhoto(true);
    if (fileInputRef.current) fileInputRef.current.value = "";
    setError(null);
  }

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

      // Keep existing photo unless a new one is chosen or it was removed.
      let photoUrl = removePhoto ? null : (player?.photo_url ?? null);

      if (photoFile) {
        const ext = PHOTO_TYPES[photoFile.type] ?? "jpg";
        const path = `${crypto.randomUUID()}.${ext}`;
        const { error: uploadError } = await withTimeout(
          supabase.storage
            .from("player-photos")
            .upload(path, photoFile, {
              contentType: photoFile.type,
              cacheControl: "31536000",
              upsert: false,
            })
        );
        if (uploadError) {
          console.error("Photo upload failed:", uploadError);
          setError("Couldn't upload that photo. Please try again.");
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
        console.error("Player save failed:", dbError);
        setError(
          "Couldn't save this player. If you were signed out, sign in again and retry."
        );
        return;
      }
      onDone();
    } catch (err) {
      console.error("Player save failed:", err);
      setError(friendlyError(err, "Couldn't save this player. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {/* Photo / DP — placed first so it is easy to find */}
      <div>
        <span className="mb-2 block font-bold">
          Player photo (DP){" "}
          <span className="font-normal text-[#f5efdf]/60">— optional</span>
        </span>
        <div className="photo-picker">
          <div className="photo-preview">
            {previewUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- local blob preview
              <img src={previewUrl} alt="Player photo preview" />
            ) : (
              <span aria-hidden="true">{initialsOf(name || "New Player")}</span>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap gap-2">
              <label
                htmlFor="p-photo"
                className={`btn-ghost ${converting ? "pointer-events-none opacity-60" : ""}`}
                aria-disabled={converting}
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  width="20"
                  height="20"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="mr-2"
                >
                  <path d="M4 8h3l1.5-2h7L17 8h3v11H4V8Z" />
                  <circle cx="12" cy="13" r="3.2" />
                </svg>
                {converting ? "Preparing photo…" : previewUrl ? "Change photo" : "Upload photo"}
              </label>
              {previewUrl && (
                <button type="button" onClick={clearPhoto} className="btn-ghost photo-remove">
                  Remove
                </button>
              )}
            </div>
            <p className="mt-2 text-sm text-[#f5efdf]/70">
              {converting
                ? "Preparing your photo…"
                : photoFile
                  ? `Selected: ${photoFile.name}`
                  : "Gallery se koi bhi photo — iPhone (HEIC) bhi — up to 5 MB. Square photos look best. Photo nahi? Initials dikhte hain."}
            </p>
          </div>
        </div>
        <input
          ref={fileInputRef}
          id="p-photo"
          type="file"
          accept="image/*,.heic,.heif"
          aria-label="Choose player photo"
          onChange={(e) => void onPickPhoto(e)}
          className="sr-only"
        />
      </div>

      <div>
        <label htmlFor="p-name" className="mb-1 block font-bold">Name *</label>
        <input
          id="p-name" required value={name}
          onChange={(e) => setName(e.target.value)}
          className="input" autoComplete="off"
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="p-role" className="mb-1 block font-bold">Role</label>
          <Select
            id="p-role"
            value={role}
            options={ROLE_OPTIONS}
            onChange={setRole}
          />
        </div>
        <div>
          <label htmlFor="p-hand" className="mb-1 block font-bold">Batting hand</label>
          <Select
            id="p-hand"
            value={battingHand}
            options={HAND_OPTIONS}
            onChange={setBattingHand}
          />
        </div>
      </div>

      <div>
        <label htmlFor="p-bowl" className="mb-1 block font-bold">Bowling style (optional)</label>
        <input
          id="p-bowl" value={bowlingStyle}
          onChange={(e) => setBowlingStyle(e.target.value)}
          placeholder="e.g. Right-arm medium, Off-spin"
          className="input" autoComplete="off"
        />
      </div>

      {error && (
        <p role="alert" className="alert-error">{error}</p>
      )}

      <div className="flex flex-wrap gap-3">
        <button
          type="submit" disabled={busy || converting}
          className="btn-primary flex-1"
        >
          {busy ? "Saving…" : converting ? "Preparing photo…" : player ? "Save changes" : "Add player"}
        </button>
        {onCancel && (
          <button
            type="button" onClick={onCancel}
            className="btn-ghost"
          >
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
