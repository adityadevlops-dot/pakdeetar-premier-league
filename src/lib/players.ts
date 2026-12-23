export type PlayerRole = "batsman" | "bowler" | "all-rounder" | "wicketkeeper";
export type BattingHand = "right" | "left";

export interface Player {
  id: string;
  name: string;
  photo_url: string | null;
  role: PlayerRole;
  batting_hand: BattingHand;
  bowling_style: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export const ROLE_LABELS: Record<PlayerRole, string> = {
  batsman: "Batsman",
  bowler: "Bowler",
  "all-rounder": "All-rounder",
  wicketkeeper: "Wicketkeeper",
};

export function initialsOf(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
}
