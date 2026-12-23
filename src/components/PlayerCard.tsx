import Image from "next/image";
import { ROLE_LABELS, initialsOf, type Player } from "@/lib/players";

export function PlayerCard({ player }: { player: Player }) {
  return (
    <article className="flex items-center gap-4 rounded-2xl bg-[#0b3226] p-4 ring-1 ring-white/10">
      {player.photo_url ? (
        <Image
          src={player.photo_url}
          alt={`Photo of ${player.name}`}
          width={64}
          height={64}
          className="h-16 w-16 shrink-0 rounded-full object-cover ring-2 ring-[#d4a84b]"
          unoptimized
        />
      ) : (
        <span
          aria-hidden="true"
          className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full bg-[#0b1d3a] text-xl font-extrabold text-[#d4a84b] ring-2 ring-[#d4a84b]"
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
