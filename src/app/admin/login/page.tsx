"use client";

import { useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { createClient, withTimeout } from "@/lib/supabase/client";

/** Super-admin email/password login (PRD §2). Sign-up is NOT offered here:
 *  the only admin account is created by you in Supabase (see SETUP.md),
 *  then allowlisted in the `admins` table. */
export default function AdminLoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const supabase = createClient();
      const { data, error: signInError } = await withTimeout(
        supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        })
      );
      if (signInError || !data.user) {
        const raw = signInError?.message ?? "";
        setError(
          /invalid login credentials/i.test(raw)
            ? "Email or password is incorrect. Check for extra spaces, then try again (tap Show to see what you typed)."
            : raw || "Login failed. Check your email and password."
        );
        return;
      }
      // Must be allowlisted and NOT anonymous.
      const { data: adminRow, error: adminError } = await withTimeout(
        supabase
          .from("admins")
          .select("user_id")
          .eq("user_id", data.user.id)
          .maybeSingle()
      );
      if (adminError) {
        await supabase.auth.signOut();
        setError(
          `Could not verify admin access: ${adminError.message}. If this says permission denied / 403, the admins table in Supabase is missing its self-read policy — re-run the SQL file.`
        );
        return;
      }
      if (!adminRow) {
        await supabase.auth.signOut();
        setError(
          "This account signed in, but it is NOT in the admins table. In Supabase SQL Editor run: insert into public.admins (user_id) select id from auth.users where email = 'YOUR_EMAIL';"
        );
        return;
      }
      router.push("/admin");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-md space-y-6 py-8">
      <div className="flex flex-col items-center gap-3 text-center">
        <Image
          src="/pakdeetar-premier-league-logo.svg"
          alt="Pakdeetar Premier League logo"
          width={96}
          height={106}
        />
        <h1 className="h-gold text-3xl">Admin Login</h1>
        <p className="text-[#f5efdf]/80">Super admin only. Scorers never log in here.</p>
      </div>

      <form onSubmit={onSubmit} className="card space-y-4 p-5">
        <div>
          <label htmlFor="email" className="mb-1 block font-bold">
            Email
          </label>
          <input
            id="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="input"
          />
        </div>
        <div>
          <label htmlFor="password" className="mb-1 block font-bold">
            Password
          </label>
          <div className="password-row">
            <input
              id="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="input"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              aria-pressed={showPassword}
              aria-controls="password"
              className="password-toggle"
            >
              {showPassword ? (
                <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 3l18 18" />
                  <path d="M10.6 5.1A10.9 10.9 0 0 1 12 5c5 0 9 4.5 10 7a13.2 13.2 0 0 1-2.4 3.6" />
                  <path d="M6.5 6.9C4.2 8.4 2.7 10.6 2 12c1 2.5 5 7 10 7 1.6 0 3.1-.5 4.4-1.2" />
                  <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" />
                </svg>
              ) : (
                <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M2 12c1-2.5 5-7 10-7s9 4.5 10 7c-1 2.5-5 7-10 7s-9-4.5-10-7Z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
              )}
              <span>{showPassword ? "Hide" : "Show"}</span>
            </button>
          </div>
        </div>

        {error && (
          <p role="alert" className="alert-error">
            {error}
          </p>
        )}

        <button type="submit" disabled={busy} className="btn-primary w-full">
          {busy ? "Signing in… (max 12s)" : "Sign in as Admin"}
        </button>
      </form>
    </div>
  );
}
