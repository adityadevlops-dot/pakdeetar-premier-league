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
        setError(
          signInError?.message ??
            "Login failed. Check your email and password."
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
          <input
            id="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="input"
          />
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
