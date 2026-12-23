"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { ROLE_LABELS, initialsOf, type Player } from "@/lib/players";

export function PlayerCard({ player }: { player: Player }) {
  const [photoFailed, setPhotoFailed] = useState(false);

  // If the photo URL changes (e.g. replaced in Edit), try loading it again.
  useEffect(() => {
    setPhotoFailed(false);
  }, [player.photo_url]);

  const showPhoto = Boolean(player.photo_url) && !photoFailed;

  return (
    <article className="flex items-center gap-4 rounded-2xl bg-[#0b3226] p-4 ring-1 ring-white/10">
      {showPhoto ? (
        <Image
          src={player.photo_url as string}
          alt={`Photo of ${player.name}`}
          width={72}
          height={72}
          className="h-18 w-18 shrink-0 rounded-full bg-[#0b1d3a] object-cover ring-2 ring-[#d4a84b]"
          unoptimized
          onError={() => setPhotoFailed(true)}
        />
      ) : (
        <span
          aria-hidden="true"
          className="flex h-18 w-18 shrink-0 items-center justify-center rounded-full bg-[#0b1d3a] text-xl font-extrabold text-[#d4a84b] ring-2 ring-[#d4a84b]"
        >
          {initialsOf(player.name)}
        </span>
      )}
      <div className="min-w-0">
        <h3 className="truncate text-xl font-bold text-[#f5efdf]">{player.name}</h3>
        <p className="text-sm text-[#f5efdf]/75">
          {ROLE_LABELS[player.role]} · {player.batting_hand === "right" ? "Right-hand bat" : "Left-hand bat"}
          {player.bowling_style ? ` · ${player.bowling_style}` : ""}
        </p>
        {!player.is_active && (
          <p className="mt-1 inline-block rounded bg-[#d4a84b] px-2 py-0.5 text-xs font-bold text-[#06231b]">
            Hidden
          </p>
        )}
      </div>
    </article>
  );
}
