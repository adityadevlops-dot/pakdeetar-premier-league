import { teamName, type Match } from "@/lib/matches";
import { formatOvers } from "@/lib/scoring/engine";
import type { BallRow, InningsSnapshot, MatchPlayerOption } from "@/lib/scoring/match";
import { didNotBat, scorecardForInnings, type InningsCard } from "@/lib/scoring/scorecard";

export function ScorecardTable({
  title,
  card,
  squad,
}: {
  title: string;
  card: InningsCard;
  squad: MatchPlayerOption[];
}) {
  const dnb = didNotBat(card, squad);
  // Village cricket has no sixes; only show the 6s column for older matches that had one.
  const showSixes = card.batting.some((line) => line.sixes > 0);
  return (
    <section className="card space-y-3 p-4 sm:p-5" aria-label={title}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-bold text-[#d4a84b]">{title}</h2>
        <p className="text-lg font-extrabold text-[#f5efdf]">
          {card.total}
          <span className="text-[#f5efdf]/60">/{card.wickets}</span>{" "}
          <span className="text-sm font-semibold text-[#f5efdf]/65">
            ({formatOvers(card.legalBalls)} ov)
          </span>
        </p>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[300px] border-collapse text-left text-sm">
          <thead>
            <tr className="text-xs uppercase tracking-wider text-[#f5efdf]/55">
              <th className="py-1.5 pr-2 font-bold">Batter</th>
              <th className="px-1.5 py-1.5 text-right font-bold">R</th>
              <th className="px-1.5 py-1.5 text-right font-bold">B</th>
              <th className="px-1.5 py-1.5 text-right font-bold">4s</th>
              {showSixes && <th className="px-1.5 py-1.5 text-right font-bold">6s</th>}
              <th className="py-1.5 pl-2 text-right font-bold">SR</th>
            </tr>
          </thead>
          <tbody>
            {card.batting.map((line) => (
              <tr key={line.mpId} className="border-t border-white/10 align-top">
                <td className="py-2 pr-2">
                  <span className="block font-bold text-[#f5efdf]">{line.name}</span>
                  <span
                    className={`block text-xs ${
                      line.notOut ? "font-semibold text-[#d4a84b]" : "text-[#f5efdf]/60"
                    }`}
                  >
                    {line.dismissal}
                  </span>
                </td>
                <td className="px-1.5 py-2 text-right font-extrabold text-[#f5efdf]">{line.runs}</td>
                <td className="px-1.5 py-2 text-right text-[#f5efdf]/85">{line.balls}</td>
                <td className="px-1.5 py-2 text-right text-[#f5efdf]/85">{line.fours}</td>
                {showSixes && (
                  <td className="px-1.5 py-2 text-right text-[#f5efdf]/85">{line.sixes}</td>
                )}
                <td className="py-2 pl-2 text-right text-[#f5efdf]/85">
                  {line.strikeRate === null ? "—" : line.strikeRate.toFixed(1)}
                </td>
              </tr>
            ))}
            <tr className="border-t border-white/10">
              <td className="py-2 pr-2 font-semibold text-[#f5efdf]/80">Extras</td>
              <td className="px-1.5 py-2 text-right font-bold text-[#f5efdf]">{card.extras}</td>
              <td colSpan={showSixes ? 4 : 3} />
            </tr>
            <tr className="border-t border-white/10">
              <td className="py-2 pr-2 font-extrabold text-[#d4a84b]">Total</td>
              <td className="px-1.5 py-2 text-right font-extrabold text-[#d4a84b]">
                {card.total}/{card.wickets}
              </td>
              <td colSpan={showSixes ? 4 : 3} className="py-2 pl-2 text-right text-xs text-[#f5efdf]/60">
                {formatOvers(card.legalBalls)} overs
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {dnb.length > 0 && (
        <p className="text-sm text-[#f5efdf]/65">
          <span className="font-semibold text-[#f5efdf]/80">Did not bat:</span> {dnb.join(", ")}
        </p>
      )}

      {card.bowling.length > 0 && (
        <div className="overflow-x-auto">
          <p className="mb-1 text-xs font-bold uppercase tracking-wider text-[#f5efdf]/55">
            Bowling
          </p>
          <table className="w-full min-w-[240px] border-collapse text-left text-sm">
            <thead>
              <tr className="text-xs uppercase tracking-wider text-[#f5efdf]/55">
                <th className="py-1.5 pr-2 font-bold">Bowler</th>
                <th className="px-1.5 py-1.5 text-right font-bold">O</th>
                <th className="px-1.5 py-1.5 text-right font-bold">R</th>
                <th className="px-1.5 py-1.5 text-right font-bold">W</th>
                <th className="py-1.5 pl-2 text-right font-bold">Econ</th>
              </tr>
            </thead>
            <tbody>
              {card.bowling.map((line) => (
                <tr key={line.mpId} className="border-t border-white/10">
                  <td className="py-2 pr-2 font-bold text-[#f5efdf]">{line.name}</td>
                  <td className="px-1.5 py-2 text-right text-[#f5efdf]/85">
                    {formatOvers(line.balls)}
                  </td>
                  <td className="px-1.5 py-2 text-right text-[#f5efdf]/85">{line.runs}</td>
                  <td className="px-1.5 py-2 text-right font-extrabold text-[#f5efdf]">
                    {line.wickets}
                  </td>
                  <td className="py-2 pl-2 text-right text-[#f5efdf]/85">
                    {line.economy === null ? "—" : line.economy.toFixed(2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Both innings scorecards of a match (whichever innings have started). */
export function MatchScorecards({
  match,
  players,
  ballRows,
  first,
  second,
}: {
  match: Pick<Match, "team_a_name" | "team_b_name">;
  players: MatchPlayerOption[];
  ballRows: BallRow[];
  first: InningsSnapshot | null;
  second: InningsSnapshot | null;
}) {
  const cardFor = (snap: InningsSnapshot) =>
    scorecardForInnings({
      inningsRow: snap.row,
      balls: ballRows.filter((b) => b.innings === snap.row.innings),
      players,
    });
  const firstCard = first ? cardFor(first) : null;
  const secondCard = second ? cardFor(second) : null;

  return (
    <>
      {first && firstCard && (
        <ScorecardTable
          title={`${teamName(match, first.row.batting_team)} — 1st innings`}
          card={firstCard}
          squad={players}
        />
      )}
      {second && secondCard && (
        <ScorecardTable
          title={`${teamName(match, second.row.batting_team)} — 2nd innings`}
          card={secondCard}
          squad={players}
        />
      )}
    </>
  );
}
