const STEPS = [
  { number: 1, label: "Setup" },
  { number: 2, label: "Players" },
  { number: 3, label: "Toss" },
  { number: 4, label: "Openers" },
  { number: 5, label: "Scoring" },
] as const;

export type MatchStep = 1 | 2 | 3 | 4 | 5;

/** Thin progress strip shown on the match setup screens. */
export function MatchSteps({ current }: { current: MatchStep }) {
  return (
    <ol className="grid grid-cols-5 gap-1.5 sm:gap-2" aria-label="Match setup progress">
      {STEPS.map((step) => {
        const done = step.number < current;
        const active = step.number === current;
        return (
          <li
            key={step.number}
            aria-current={active ? "step" : undefined}
            className={`flex min-h-12 items-center justify-center gap-2 rounded-xl px-1 text-xs font-bold sm:px-2 sm:text-base ${
              active
                ? "bg-[#c8401f] text-[#fff7e8]"
                : done
                  ? "bg-[#f3e8d0] text-[#c8401f] ring-1 ring-[#c8401f]/50"
                  : "bg-[#1e1912]/5 text-[#1e1912]/55 ring-1 ring-[#1e1912]/12"
            }`}
          >
            <span
              aria-hidden="true"
              className={`hidden h-6 w-6 items-center justify-center rounded-full text-xs font-extrabold sm:flex ${
                active
                  ? "bg-[#ece0c6] text-[#c8401f]"
                  : done
                    ? "bg-[#c8401f] text-[#fff7e8]"
                    : "bg-[#1e1912]/8 text-[#1e1912]/70"
              }`}
            >
              {done ? "✓" : step.number}
            </span>
            {step.label}
          </li>
        );
      })}
    </ol>
  );
}
