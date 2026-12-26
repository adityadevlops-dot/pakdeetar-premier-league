import { PlayerAvatar } from "@/components/PlayerAvatar";
import { ROLE_LABELS, type Player } from "@/lib/players";

export function PlayerCard({ player }: { player: Player }) {
  return (
    <article className="flex items-center gap-4 rounded-2xl bg-[#f3e8d0] p-4 ring-1 ring-[#1e1912]/12">
      <PlayerAvatar name={player.name} photoUrl={player.photo_url} size="lg" />
      <div className="min-w-0">
        <h3 className="truncate text-xl font-bold text-[#1e1912]">{player.name}</h3>
        <p className="text-sm text-[#1e1912]/75">
          {ROLE_LABELS[player.role]} · {player.batting_hand === "right" ? "Right-hand bat" : "Left-hand bat"}
          {player.bowling_style ? ` · ${player.bowling_style}` : ""}
        </p>
        {!player.is_active && (
          <p className="mt-1 inline-block rounded bg-[#c8401f] px-2 py-0.5 text-xs font-bold text-[#fff7e8]">
            Hidden
          </p>
        )}
      </div>
    </article>
  );
}
