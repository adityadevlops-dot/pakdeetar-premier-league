/** Large − / + control for small numbers (players per side, max overs). */
export function NumberStepper({
  label,
  value,
  min,
  max,
  onChange,
  suffix,
  disabled = false,
  hint,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (next: number) => void;
  suffix?: string;
  disabled?: boolean;
  hint?: string;
}) {
  const labelId = `stepper-${label.replace(/\s+/g, "-").toLowerCase()}`;
  const btn =
    "flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-[#1e1912]/8 text-2xl font-bold text-[#1e1912] ring-1 ring-[#1e1912]/25 disabled:opacity-35 disabled:cursor-not-allowed";
  return (
    <div role="group" aria-labelledby={labelId}>
      <span id={labelId} className="mb-1 block font-bold">
        {label}
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label={`Decrease ${label}`}
          disabled={disabled || value <= min}
          onClick={() => onChange(Math.max(min, value - 1))}
          className={btn}
        >
          &minus;
        </button>
        <span
          aria-live="polite"
          className="flex min-h-14 min-w-24 flex-1 items-center justify-center rounded-xl bg-[#ece0c6] px-3 text-2xl font-extrabold text-[#1e1912] ring-1 ring-[#1e1912]/25"
        >
          {value}
          {suffix ? (
            <span className="ml-1.5 text-base font-semibold text-[#1e1912]/70">{suffix}</span>
          ) : null}
        </span>
        <button
          type="button"
          aria-label={`Increase ${label}`}
          disabled={disabled || value >= max}
          onClick={() => onChange(Math.min(max, value + 1))}
          className={btn}
        >
          +
        </button>
      </div>
      {hint && <p className="mt-1.5 text-sm text-[#1e1912]/65">{hint}</p>}
    </div>
  );
}
