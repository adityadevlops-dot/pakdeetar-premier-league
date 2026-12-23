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
                ? "bg-[#d4a84b] text-[#06231b]"
                : done
                  ? "bg-[#0b3226] text-[#d4a84b] ring-1 ring-[#d4a84b]/50"
                  : "bg-white/5 text-[#f5efdf]/55 ring-1 ring-white/10"
            }`}
          >
            <span
              aria-hidden="true"
              className={`hidden h-6 w-6 items-center justify-center rounded-full text-xs font-extrabold sm:flex ${
                active
                  ? "bg-[#06231b] text-[#d4a84b]"
                  : done
                    ? "bg-[#d4a84b] text-[#06231b]"
                    : "bg-white/10 text-[#f5efdf]/70"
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
