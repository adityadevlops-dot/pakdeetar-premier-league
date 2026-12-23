import { PlayerAvatar } from "@/components/PlayerAvatar";
import { ROLE_LABELS, type Player } from "@/lib/players";

export function PlayerCard({ player }: { player: Player }) {
  return (
    <article className="flex items-center gap-4 rounded-2xl bg-[#0b3226] p-4 ring-1 ring-white/10">
      <PlayerAvatar name={player.name} photoUrl={player.photo_url} size="lg" />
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
