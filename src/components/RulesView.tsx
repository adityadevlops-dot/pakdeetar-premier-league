"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { createClient, withTimeout } from "@/lib/supabase/client";
import { parseRules, type LeagueRules } from "@/lib/rules";

/** Public rules page: reads the league rules written by the admin. */
export function RulesView() {
  const [body, setBody] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const supabase = createClient();
        const { data, error: dbError } = await withTimeout(
          supabase.from("league_rules").select("id, body, updated_at").eq("id", 1).maybeSingle()
        );
        if (dbError) throw dbError;
        if (cancelled) return;
        const row = data as LeagueRules | null;
        setBody(row?.body ?? "");
        setUpdatedAt(row?.updated_at ?? null);
      } catch (err) {
        console.error("Rules load failed:", err);
        if (!cancelled) {
          setError("Niyam load nahi ho paye. Internet check karke phir try karein.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const sections = body ? parseRules(body) : [];

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div>
        <h1 className="h-gold text-3xl">League ke Niyam</h1>
        <p className="mt-1 text-lg text-[#f5efdf]/80">
          Match ke saare rules yahin padhein. Toss se pehle rules tay hote hain.
        </p>
      </div>

      {loading && <p className="text-lg text-[#f5efdf]/80">Niyam load ho rahe hain…</p>}

      {error && (
        <p role="alert" className="alert-error">
          {error}
        </p>
      )}

      {!loading && !error && sections.length === 0 && (
        <p className="card p-5 text-lg text-[#f5efdf]/85">
          Abhi koi niyam add nahi kiye gaye. Admin rules add karega, phir yahan dikhenge.
        </p>
      )}

      {!loading && !error && sections.length > 0 && (
        <div className="space-y-4">
          {sections.map((section, index) => (
            <section key={index} className="card p-5 sm:p-6">
              {section.title && (
                <h2 className="text-xl font-extrabold text-[#d4a84b] sm:text-2xl">
                  {section.title}
                </h2>
              )}
              {section.paragraphs.length > 0 && (
                <div className={`space-y-2.5 text-lg leading-relaxed text-[#f5efdf]/90 ${section.title ? "mt-2" : ""}`}>
                  {section.paragraphs.map((paragraph, pIndex) => (
                    <p key={pIndex}>{paragraph}</p>
                  ))}
                </div>
              )}
            </section>
          ))}
        </div>
      )}

      {updatedAt && !loading && !error && (
        <p className="text-sm text-[#f5efdf]/55">
          Last updated:{" "}
          {new Date(updatedAt).toLocaleDateString("en-IN", {
            day: "numeric",
            month: "short",
            year: "numeric",
          })}
        </p>
      )}

      <div className="flex flex-col gap-3 sm:flex-row">
        <Link href="/" className="btn-primary flex-1">
          Back to Home
        </Link>
        <Link href="/players" className="btn-ghost flex-1">
          Players
        </Link>
      </div>
    </div>
  );
}
