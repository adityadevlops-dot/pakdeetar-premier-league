const STEPS = [
  { number: 1, label: "Setup" },
  { number: 2, label: "Players" },
  { number: 3, label: "Toss" },
] as const;

/** Thin progress strip shown on the three match-start screens. */
export function MatchSteps({ current }: { current: 1 | 2 | 3 }) {
  return (
    <ol className="grid grid-cols-3 gap-2" aria-label="Match setup progress">
      {STEPS.map((step) => {
        const done = step.number < current;
        const active = step.number === current;
        return (
          <li
            key={step.number}
            aria-current={active ? "step" : undefined}
            className={`flex min-h-12 items-center justify-center gap-2 rounded-xl px-2 text-sm font-bold sm:text-base ${
              active
                ? "bg-[#d4a84b] text-[#06231b]"
                : done
                  ? "bg-[#0b3226] text-[#d4a84b] ring-1 ring-[#d4a84b]/50"
                  : "bg-white/5 text-[#f5efdf]/55 ring-1 ring-white/10"
            }`}
          >
            <span
              aria-hidden="true"
              className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-extrabold ${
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
