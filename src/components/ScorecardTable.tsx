import { teamName, type Match } from "@/lib/matches";
import { formatOvers } from "@/lib/scoring/engine";
import type { BallRow, InningsSnapshot, MatchPlayerOption } from "@/lib/scoring/match";
import {
  didNotBat,
  scorecardForInnings,
  type InningsCard,
  type OverChip,
} from "@/lib/scoring/scorecard";

/** Ball chip colours — same language as the live "This over" strip. */
function chipClass(chip: OverChip): string {
  const base =
    "flex h-8 min-w-8 items-center justify-center rounded-lg px-2 text-xs font-extrabold";
  if (chip.wicket) return `${base} bg-[var(--color-danger)] text-[#fff7e8] ring-1 ring-[#1e1912]`;
  if (!chip.legal) return `${base} bg-[#fffaf0] text-[#c8401f] ring-1 ring-[#c8401f]`;
  if (chip.runs >= 4) return `${base} bg-[#c8401f] text-[#fff7e8]`;
  if (chip.runs === 0) return `${base} bg-[#1e1912]/8 text-[#1e1912]/85 ring-1 ring-[#1e1912]/25`;
  return `${base} bg-[#e2d3b2] text-[#1e1912] ring-1 ring-[#1e1912]/25`;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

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
        <h2 className="text-lg font-bold text-[#c8401f]">{title}</h2>
        <p className="text-lg font-extrabold text-[#1e1912]">
          {card.total}
          <span className="text-[#1e1912]/60">/{card.wickets}</span>{" "}
          <span className="text-sm font-semibold text-[#1e1912]/65">
            ({formatOvers(card.legalBalls)} ov)
          </span>
        </p>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[300px] border-collapse text-left text-sm">
          <thead>
            <tr className="text-xs uppercase tracking-wider text-[#1e1912]/55">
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
              <tr key={line.mpId} className="border-t border-[#1e1912]/12 align-top">
                <td className="py-2 pr-2">
                  <span className="block font-bold text-[#1e1912]">{line.name}</span>
                  <span
                    className={`block text-xs ${
                      line.notOut ? "font-semibold text-[#c8401f]" : "text-[#1e1912]/60"
                    }`}
                  >
                    {line.dismissal}
                  </span>
                </td>
                <td className="px-1.5 py-2 text-right font-extrabold text-[#1e1912]">{line.runs}</td>
                <td className="px-1.5 py-2 text-right text-[#1e1912]/85">{line.balls}</td>
                <td className="px-1.5 py-2 text-right text-[#1e1912]/85">{line.fours}</td>
                {showSixes && (
                  <td className="px-1.5 py-2 text-right text-[#1e1912]/85">{line.sixes}</td>
                )}
                <td className="py-2 pl-2 text-right text-[#1e1912]/85">
                  {line.strikeRate === null ? "—" : line.strikeRate.toFixed(1)}
                </td>
              </tr>
            ))}
            <tr className="border-t border-[#1e1912]/12">
              <td className="py-2 pr-2 font-semibold text-[#1e1912]/80">Extras</td>
              <td className="px-1.5 py-2 text-right font-bold text-[#1e1912]">{card.extras}</td>
              <td colSpan={showSixes ? 4 : 3} />
            </tr>
            <tr className="border-t border-[#1e1912]/12">
              <td className="py-2 pr-2 font-extrabold text-[#c8401f]">Total</td>
              <td className="px-1.5 py-2 text-right font-extrabold text-[#c8401f]">
                {card.total}/{card.wickets}
              </td>
              <td colSpan={showSixes ? 4 : 3} className="py-2 pl-2 text-right text-xs text-[#1e1912]/60">
                {formatOvers(card.legalBalls)} overs
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {dnb.length > 0 && (
        <p className="text-sm text-[#1e1912]/65">
          <span className="font-semibold text-[#1e1912]/80">Did not bat:</span> {dnb.join(", ")}
        </p>
      )}

      {card.bowling.length > 0 && (
        <div className="overflow-x-auto">
          <p className="mb-1 text-xs font-bold uppercase tracking-wider text-[#1e1912]/55">
            Bowling
          </p>
          <table className="w-full min-w-[290px] border-collapse text-left text-sm">
            <thead>
              <tr className="text-xs uppercase tracking-wider text-[#1e1912]/55">
                <th className="py-1.5 pr-2 font-bold">Bowler</th>
                <th className="px-1.5 py-1.5 text-right font-bold">O</th>
                <th className="px-1.5 py-1.5 text-right font-bold" title="Every ball bowled, including wides and no-balls">
                  B
                </th>
                <th className="px-1.5 py-1.5 text-right font-bold">R</th>
                <th className="px-1.5 py-1.5 text-right font-bold">W</th>
                <th className="py-1.5 pl-2 text-right font-bold">Econ</th>
              </tr>
            </thead>
            <tbody>
              {card.bowling.map((line) => (
                <tr key={line.mpId} className="border-t border-[#1e1912]/12">
                  <td className="py-2 pr-2 font-bold text-[#1e1912]">{line.name}</td>
                  <td className="px-1.5 py-2 text-right text-[#1e1912]/85">
                    {formatOvers(line.balls)}
                  </td>
                  <td className="px-1.5 py-2 text-right font-semibold text-[#1e1912]">
                    {line.totalBalls}
                  </td>
                  <td className="px-1.5 py-2 text-right text-[#1e1912]/85">{line.runs}</td>
                  <td className="px-1.5 py-2 text-right font-extrabold text-[#1e1912]">
                    {line.wickets}
                  </td>
                  <td className="py-2 pl-2 text-right text-[#1e1912]/85">
                    {line.economy === null ? "—" : line.economy.toFixed(2)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1.5 text-xs leading-relaxed text-[#1e1912]/55">
            O = overs from legal balls · B = every ball bowled (wides and no-balls included)
          </p>
        </div>
      )}

      {card.overs.length > 0 && (
        <div>
          <p className="mb-1.5 text-xs font-bold uppercase tracking-wider text-[#1e1912]/55">
            Over by over
          </p>
          <ol className="space-y-2">
            {card.overs.map((over) => (
              <li
                key={over.overNo}
                className="rounded-xl bg-black/20 px-3 py-2.5 ring-1 ring-[#1e1912]/12"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                  <p className="text-sm font-bold text-[#1e1912]">
                    Over {over.overNo}
                    <span className="font-semibold text-[#1e1912]/70"> · {over.bowlerName}</span>
                  </p>
                  <p className="text-xs font-semibold text-[#1e1912]/65">
                    {plural(over.runs, "run")} · {plural(over.totalBalls, "ball")}
                    {over.totalBalls !== over.legalBalls
                      ? ` (${over.legalBalls} legal)`
                      : ""}
                    {over.wickets > 0 ? ` · ${over.wickets}W` : ""}
                  </p>
                </div>
                <ol
                  className="mt-2 flex flex-wrap gap-1.5"
                  aria-label={`Over ${over.overNo} balls`}
                >
                  {over.chips.map((chip, index) => (
                    <li
                      key={index}
                      title={chip.description}
                      aria-label={chip.description}
                      className={chipClass(chip)}
                    >
                      {chip.label}
                    </li>
                  ))}
                </ol>
              </li>
            ))}
          </ol>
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
      wideRuns: snap.rules.wideRuns,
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
