import {
  allOutAt,
  ballsLeft,
  formatOvers,
  requiredRunRate,
  runRate,
  runsNeeded,
  type InningsRules,
  type InningsState,
} from "@/lib/scoring/engine";

/**
 * Chase scoreboard for the second innings: how many runs are needed, from how
 * many balls, the required run rate and the current run rate.
 * Renders nothing outside a chase, once the target is reached, or when no
 * balls remain.
 */
export function ChaseSummary({
  rules,
  state,
}: {
  rules: Pick<InningsRules, "overs" | "teamSize" | "lastManBats">;
  state: InningsState;
}) {
  const need = runsNeeded(state);
  const left = ballsLeft(rules, state);
  const required = requiredRunRate(state, rules);
  if (need === null || required === null || need <= 0 || left <= 0) return null;

  const current = runRate(state);
  const wicketsLeft = Math.max(0, allOutAt(rules) - state.wickets);

  return (
    <div className="rounded-xl bg-[#1e1912] px-3 py-3 text-[#fff7e8] shadow-[0_2px_0_0_#c8401f] ring-1 ring-[#1e1912]">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <p className="text-[17px] font-extrabold leading-tight" aria-live="polite">
          Need <span className="score-num text-[#ffb59e]">{need}</span>{" "}
          {need === 1 ? "run" : "runs"} from <span className="score-num">{left}</span>{" "}
          {left === 1 ? "ball" : "balls"}
        </p>
        <p className="text-[11px] font-bold uppercase tracking-wider text-[#fff7e8]/70">
          Target {state.runs + need} · {formatOvers(left)} ov left
        </p>
      </div>
      <dl className="mt-2.5 grid grid-cols-3 gap-1.5">
        <div className="rounded-lg bg-[#fff7e8]/10 px-1 py-1.5 text-center">
          <dt className="text-[10px] font-bold uppercase tracking-wide whitespace-nowrap text-[#fff7e8]/70">
            Req. rate
          </dt>
          <dd className="score-num text-xl font-extrabold leading-tight text-[#ffb59e]">
            {required.toFixed(2)}
          </dd>
        </div>
        <div className="rounded-lg bg-[#fff7e8]/10 px-1 py-1.5 text-center">
          <dt className="text-[10px] font-bold uppercase tracking-wide whitespace-nowrap text-[#fff7e8]/70">
            Run rate
          </dt>
          <dd className="score-num text-xl font-extrabold leading-tight">{current.toFixed(2)}</dd>
        </div>
        <div className="rounded-lg bg-[#fff7e8]/10 px-1 py-1.5 text-center">
          <dt className="text-[10px] font-bold uppercase tracking-wide whitespace-nowrap text-[#fff7e8]/70">
            Wickets left
          </dt>
          <dd className="score-num text-xl font-extrabold leading-tight">{wicketsLeft}</dd>
        </div>
      </dl>
    </div>
  );
}
