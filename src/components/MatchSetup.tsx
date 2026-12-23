"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MatchSteps } from "@/components/MatchSteps";
import { Select, type SelectOption } from "@/components/Select";
import { ensureScorerUser, getCurrentUser, isAdminUser } from "@/lib/auth";
import { friendlyError } from "@/lib/errors";
import { isBeforeToss, type Match } from "@/lib/matches";
import { createClient, withTimeout } from "@/lib/supabase/client";

type RuleKey =
  | "last_man_bats"
  | "lbw_allowed"
  | "wide_runs"
  | "free_hit"
  | "same_bowler_consecutive";

const OVERS_OPTIONS: SelectOption<string>[] = Array.from({ length: 50 }, (_, i) => ({
  value: String(i + 1),
  label: `${i + 1} over${i === 0 ? "" : "s"}`,
}));

const RULES: { key: RuleKey; label: string; help: string }[] = [
  {
    key: "lbw_allowed",
    label: "LBW allowed",
    help: "Batters can be given out leg-before-wicket.",
  },
  {
    key: "wide_runs",
    label: "Runs for wide and no-ball",
    help: "A wide or no-ball adds one run to the batting side.",
  },
  {
    key: "same_bowler_consecutive",
    label: "No same bowler in consecutive overs",
    help: "The bowler who just finished an over cannot bowl the next one.",
  },
];

function ToggleRow({
  id,
  label,
  help,
  checked,
  onChange,
  children,
}: {
  id: string;
  label: string;
  help: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  children?: ReactNode;
}) {
  return (
    <div className="rounded-xl bg-[#06231b]/60 p-4 ring-1 ring-white/10">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p id={`${id}-label`} className="font-bold text-[#f5efdf]">
            {label}
          </p>
          <p className="mt-0.5 text-sm text-[#f5efdf]/65">{help}</p>
        </div>
        <button
          id={id}
          type="button"
          role="switch"
          aria-checked={checked}
          aria-labelledby={`${id}-label`}
          onClick={() => onChange(!checked)}
          className="switch"
        >
          <span className="switch-knob" aria-hidden="true" />
        </button>
      </div>
      {children && <div className="mt-3">{children}</div>}
    </div>
  );
}

function NumberStepper({
  label,
  value,
  min,
  max,
  onChange,
  suffix,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (next: number) => void;
  suffix?: string;
}) {
  const labelId = `stepper-${label.replace(/\s+/g, "-").toLowerCase()}`;
  return (
    <div role="group" aria-labelledby={labelId}>
      <span id={labelId} className="mb-1 block font-bold">
        {label}
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label={`Decrease ${label}`}
          disabled={value <= min}
          onClick={() => onChange(Math.max(min, value - 1))}
          className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-white/10 text-2xl font-bold text-[#f5efdf] ring-1 ring-white/20 disabled:opacity-35"
        >
          &minus;
        </button>
        <span
          aria-live="polite"
          className="flex min-h-14 min-w-24 flex-1 items-center justify-center rounded-xl bg-[#06231b] px-3 text-2xl font-extrabold text-[#f5efdf] ring-1 ring-white/20"
        >
          {value}
          {suffix ? <span className="ml-1.5 text-base font-semibold text-[#f5efdf]/70">{suffix}</span> : null}
        </span>
        <button
          type="button"
          aria-label={`Increase ${label}`}
          disabled={value >= max}
          onClick={() => onChange(Math.min(max, value + 1))}
          className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-white/10 text-2xl font-bold text-[#f5efdf] ring-1 ring-white/20 disabled:opacity-35"
        >
          +
        </button>
      </div>
    </div>
  );
}

/**
 * Step 1 of starting a match: teams, overs, players per side and village rules.
 * With `matchId` it edits an existing match until the toss has started.
 */
export function MatchSetup({ matchId }: { matchId?: string }) {
  const router = useRouter();
  const editing = Boolean(matchId);

  const [teamA, setTeamA] = useState("Team A");
  const [teamB, setTeamB] = useState("Team B");
  const [overs, setOvers] = useState(10);
  const [playersPerSide, setPlayersPerSide] = useState(11);
  const [rules, setRules] = useState<Record<RuleKey, boolean>>({
    last_man_bats: false,
    lbw_allowed: true,
    wide_runs: true,
    free_hit: false,
    same_bowler_consecutive: true,
  });
  const [maxOversEnabled, setMaxOversEnabled] = useState(false);
  const [maxOvers, setMaxOvers] = useState(2);

  const [lockedMatch, setLockedMatch] = useState<Match | null>(null);
  const [loading, setLoading] = useState(editing);
  const [fatal, setFatal] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const oversOptions = useMemo(() => OVERS_OPTIONS, []);

  useEffect(() => {
    if (!matchId) return;
    let cancelled = false;
    (async () => {
      try {
        const supabase = createClient();
        const user = await getCurrentUser(supabase);
        const { data, error: loadError } = await withTimeout(
          supabase.from("matches").select("*").eq("id", matchId).maybeSingle()
        );
        if (loadError) throw loadError;
        if (cancelled) return;
        if (!data) {
          setFatal("We couldn't find this match.");
          return;
        }
        const match = data as Match;
        const admin = await isAdminUser(supabase, user);
        if (!user || (match.scorer_id !== user.id && !admin)) {
          setFatal("This match was started on another device. Only the phone that started it can change its settings.");
          return;
        }
        if (!isBeforeToss(match)) {
          setLockedMatch(match);
          return;
        }
        setTeamA(match.team_a_name);
        setTeamB(match.team_b_name);
        setOvers(match.overs);
        setPlayersPerSide(match.players_per_side);
        setRules({
          last_man_bats: match.last_man_bats,
          lbw_allowed: match.lbw_allowed,
          wide_runs: match.wide_runs,
          free_hit: match.free_hit,
          same_bowler_consecutive: match.same_bowler_consecutive,
        });
        setMaxOversEnabled(match.max_overs_per_bowler !== null);
        setMaxOvers(match.max_overs_per_bowler ?? Math.min(2, match.overs));
      } catch (err) {
        console.error("Match load failed:", err);
        if (!cancelled) setFatal("We couldn't load this match. Check your connection and try again.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [matchId]);

  function changeOvers(next: number) {
    setOvers(next);
    if (maxOversEnabled && maxOvers > next) setMaxOvers(next);
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    const nameA = teamA.trim();
    const nameB = teamB.trim();
    if (!nameA || !nameB) {
      setError("Please enter a name for both teams.");
      return;
    }
    if (nameA.length > 40 || nameB.length > 40) {
      setError("Team names can be up to 40 characters.");
      return;
    }
    if (nameA.toLowerCase() === nameB.toLowerCase()) {
      setError("The two teams need different names.");
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const supabase = createClient();
      const payload = {
        team_a_name: nameA,
        team_b_name: nameB,
        overs,
        players_per_side: playersPerSide,
        last_man_bats: rules.last_man_bats,
        lbw_allowed: rules.lbw_allowed,
        wide_runs: rules.wide_runs,
        free_hit: rules.free_hit,
        same_bowler_consecutive: rules.same_bowler_consecutive,
        max_overs_per_bowler: maxOversEnabled ? Math.min(maxOvers, overs) : null,
      };

      if (matchId) {
        const { data, error: updateError } = await withTimeout(
          supabase
            .from("matches")
            .update(payload)
            .eq("id", matchId)
            .eq("status", "setup")
            .is("toss_winner", null)
            .is("toss_done", false)
            .select("id")
            .maybeSingle()
        );
        if (updateError) throw updateError;
        if (!data) {
          setError("This match can no longer be edited because the toss has started.");
          return;
        }
        router.push(`/match/${matchId}/players`);
        return;
      }

      const user = await ensureScorerUser(supabase);
      const { data, error: insertError } = await withTimeout(
        supabase
          .from("matches")
          .insert({ ...payload, scorer_id: user.id, status: "setup" })
          .select("id")
          .single()
      );
      if (insertError) throw insertError;
      router.push(`/match/${data.id}/players`);
    } catch (err) {
      console.error("Match save failed:", err);
      setError(friendlyError(err, "We couldn't save the match. Check your connection and try again."));
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return <p className="py-10 text-center text-lg text-[#f5efdf]/80">Loading match…</p>;
  }

  if (fatal) {
    return (
      <div className="mx-auto max-w-lg space-y-5 py-8 text-center">
        <h1 className="h-gold text-3xl">Match setup</h1>
        <p role="alert" className="alert-error text-left">{fatal}</p>
        <Link href="/" className="btn-primary w-full">Back to Home</Link>
      </div>
    );
  }

  if (lockedMatch) {
    return (
      <div className="mx-auto max-w-lg space-y-5 py-8 text-center">
        <MatchSteps current={lockedMatch.toss_winner ? 3 : 2} />
        <h1 className="h-gold text-3xl">Match settings are locked</h1>
        <p className="text-lg text-[#f5efdf]/80">
          {lockedMatch.team_a_name} vs {lockedMatch.team_b_name} has already moved on, so its
          teams, overs and rules can&apos;t be changed.
        </p>
        <div className="flex flex-col gap-3">
          <Link href={`/match/${lockedMatch.id}/players`} className="btn-primary w-full">
            View line-ups
          </Link>
          {lockedMatch.toss_winner && (
            <Link href={`/match/${lockedMatch.id}/toss`} className="btn-ghost w-full">
              View toss
            </Link>
          )}
          <Link href="/" className="btn-ghost w-full">Back to Home</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div>
        <h1 className="h-gold text-3xl">{editing ? "Match settings" : "Match setup"}</h1>
        <p className="mt-1 text-[#f5efdf]/80">
          {editing
            ? "Update the teams, overs or rules before the toss."
            : "Set up the teams, overs and rules. You can change these until the toss."}
        </p>
      </div>

      {editing && <MatchSteps current={1} />}

      <form onSubmit={onSubmit} className="space-y-4">
        <section className="card space-y-4 p-5">
          <h2 className="text-xl font-bold text-[#d4a84b]">Teams</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="team-a" className="mb-1 block font-bold">Team A name</label>
              <input
                id="team-a"
                value={teamA}
                onChange={(e) => setTeamA(e.target.value)}
                maxLength={40}
                autoComplete="off"
                className="input"
                placeholder="e.g. Pakdeetar XI"
              />
            </div>
            <div>
              <label htmlFor="team-b" className="mb-1 block font-bold">Team B name</label>
              <input
                id="team-b"
                value={teamB}
                onChange={(e) => setTeamB(e.target.value)}
                maxLength={40}
                autoComplete="off"
                className="input"
                placeholder="e.g. Village Warriors"
              />
            </div>
          </div>
        </section>

        <section className="card space-y-4 p-5">
          <h2 className="text-xl font-bold text-[#d4a84b]">Match size</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="match-overs" className="mb-1 block font-bold">Overs per side</label>
              <Select
                id="match-overs"
                value={String(overs)}
                options={oversOptions}
                onChange={(value) => changeOvers(Number(value))}
              />
            </div>
            <NumberStepper
              label="Players per side"
              value={playersPerSide}
              min={2}
              max={11}
              onChange={setPlayersPerSide}
            />
          </div>
        </section>

        <section className="card space-y-3 p-5">
          <div>
            <h2 className="text-xl font-bold text-[#d4a84b]">Rules</h2>
            <p className="mt-0.5 text-sm text-[#f5efdf]/65">
              Village rule switches — set them once before the match.
            </p>
          </div>

          {RULES.map((rule) => (
            <ToggleRow
              key={rule.key}
              id={`rule-${rule.key}`}
              label={rule.label}
              help={rule.help}
              checked={rules[rule.key]}
              onChange={(next) => setRules((r) => ({ ...r, [rule.key]: next }))}
            />
          ))}

          <ToggleRow
            id="rule-free_hit"
            label="Free hit after a no-ball"
            help="The next legal ball after a no-ball is a free hit."
            checked={rules.free_hit}
            onChange={(next) => setRules((r) => ({ ...r, free_hit: next }))}
          />

          <ToggleRow
            id="rule-last_man_bats"
            label="Last man bats alone"
            help="When only one batter is left, they keep batting alone."
            checked={rules.last_man_bats}
            onChange={(next) => setRules((r) => ({ ...r, last_man_bats: next }))}
          />

          <ToggleRow
            id="rule-max-overs"
            label="Limit overs per bowler"
            help="Set the most overs any one bowler may bowl."
            checked={maxOversEnabled}
            onChange={(next) => {
              setMaxOversEnabled(next);
              if (next) setMaxOvers((m) => Math.min(Math.max(1, m), overs));
            }}
          >
            {maxOversEnabled && (
              <NumberStepper
                label="Maximum overs per bowler"
                value={Math.min(maxOvers, overs)}
                min={1}
                max={overs}
                suffix={overs === 1 ? "over" : "overs"}
                onChange={setMaxOvers}
              />
            )}
          </ToggleRow>
        </section>

        {error && <p role="alert" className="alert-error">{error}</p>}

        <div className="flex flex-col gap-3 sm:flex-row">
          <button type="submit" disabled={busy} className="btn-primary flex-1">
            {busy
              ? "Saving…"
              : editing
                ? "Save settings"
                : "Continue to pick players"}
          </button>
          <Link
            href={editing && matchId ? `/match/${matchId}/players` : "/"}
            className="btn-ghost"
          >
            Cancel
          </Link>
        </div>
      </form>
    </div>
  );
}
