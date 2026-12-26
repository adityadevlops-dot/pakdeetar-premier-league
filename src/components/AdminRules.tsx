"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { friendlyError } from "@/lib/errors";
import { createClient, withTimeout } from "@/lib/supabase/client";

const MAX_LENGTH = 20000;

/**
 * Admin editor for the league rules shown on the public /rules page.
 * Written in simple Hinglish so everyone in the village can follow them.
 */
export function AdminRules() {
  const [body, setBody] = useState("");
  const [loading, setLoading] = useState(true);
  const [fatal, setFatal] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const supabase = createClient();
        const { data, error: loadError } = await withTimeout(
          supabase.from("league_rules").select("body").eq("id", 1).maybeSingle()
        );
        if (loadError) throw loadError;
        if (cancelled) return;
        setBody((data as { body: string } | null)?.body ?? "");
      } catch (err) {
        console.error("Rules load failed:", err);
        if (!cancelled) {
          setFatal("Couldn't load the rules. Check your connection and try again.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function save() {
    if (saving) return;
    const text = body.replace(/\r\n/g, "\n").trim();
    if (text.length > MAX_LENGTH) {
      setError(`Rules can be up to ${MAX_LENGTH.toLocaleString("en-IN")} characters.`);
      return;
    }
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const supabase = createClient();
      const { data, error: saveError } = await withTimeout(
        supabase.from("league_rules").update({ body: text }).eq("id", 1).select("id").maybeSingle()
      );
      if (saveError) throw saveError;
      if (!data) {
        setError("Couldn't save the rules. Please sign in again and retry.");
        return;
      }
      setBody(text);
      setSaved(true);
    } catch (err) {
      console.error("Rules save failed:", err);
      setError(friendlyError(err, "Couldn't save the rules. Check your connection and try again."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-3xl font-extrabold text-[#c8401f]">League Rules</h1>
          <p className="mt-1 text-[#1e1912]/80">
            Write the rules in simple Hinglish. Everyone can read them on the Rules page.
          </p>
        </div>
        <Link href="/admin" className="btn-ghost">
          Back to players
        </Link>
      </div>

      {loading && <p className="text-lg text-[#1e1912]/80">Loading rules…</p>}

      {fatal && (
        <p role="alert" className="alert-error">
          {fatal}
        </p>
      )}

      {!loading && !fatal && (
        <>
          <section className="card space-y-3 p-5">
            <label htmlFor="rules-body" className="block text-lg font-bold">
              Rules text
            </label>
            <p className="text-sm text-[#1e1912]/65">
              Start each rule with a number, like &ldquo;1. Toss&rdquo;, &ldquo;2. Overs&rdquo;. Leave a
              blank line between rules. Each numbered rule becomes its own card on the Rules page.
            </p>
            <textarea
              id="rules-body"
              value={body}
              onChange={(e) => {
                setBody(e.target.value);
                setSaved(false);
              }}
              rows={20}
              maxLength={MAX_LENGTH}
              spellCheck={false}
              placeholder={"1. Toss\nDono captain toss karenge…"}
              className="input min-h-96 resize-y py-3 leading-relaxed"
            />
            <p className="text-right text-sm text-[#1e1912]/55">
              {body.length.toLocaleString("en-IN")} / {MAX_LENGTH.toLocaleString("en-IN")}
            </p>
          </section>

          {error && (
            <p role="alert" className="alert-error">
              {error}
            </p>
          )}

          {saved && (
            <p
              role="status"
              className="rounded-xl bg-[#f3e8d0] p-4 font-semibold text-[#c8401f] ring-1 ring-[#c8401f]/50"
            >
              Rules saved. They are live on the Rules page now.
            </p>
          )}

          <div className="flex flex-col gap-3 sm:flex-row">
            <button
              type="button"
              onClick={() => void save()}
              disabled={saving}
              className="btn-primary flex-1"
            >
              {saving ? "Saving…" : "Save rules"}
            </button>
            <Link href="/rules" className="btn-ghost flex-1">
              View Rules page
            </Link>
          </div>
        </>
      )}
    </div>
  );
}
