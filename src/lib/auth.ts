import type { SupabaseClient, User } from "@supabase/supabase-js";
import { withTimeout } from "@/lib/supabase/client";

/** The signed-in user for this browser, or null. Never throws. */
export async function getCurrentUser(supabase: SupabaseClient): Promise<User | null> {
  try {
    const { data } = await withTimeout(supabase.auth.getUser());
    return data.user ?? null;
  } catch {
    return null;
  }
}

/**
 * Makes sure this phone has a scoring session. Admins keep their login;
 * everyone else gets a silent anonymous session (no account needed).
 */
export async function ensureScorerUser(supabase: SupabaseClient): Promise<User> {
  const existing = await getCurrentUser(supabase);
  if (existing) return existing;

  const { data, error } = await withTimeout(supabase.auth.signInAnonymously());
  if (error || !data.user) {
    throw new Error("Couldn't start a scoring session. Check your internet connection and try again.");
  }
  return data.user;
}

/** True only for a signed-in, non-anonymous admin (server rules still enforce this). */
export async function isAdminUser(
  supabase: SupabaseClient,
  user: User | null
): Promise<boolean> {
  if (!user) return false;
  const anon =
    user.is_anonymous === true ||
    (user.app_metadata as { is_anonymous?: boolean } | undefined)?.is_anonymous === true;
  if (anon) return false;

  try {
    const { data, error } = await withTimeout(
      supabase.from("admins").select("user_id").eq("user_id", user.id).maybeSingle()
    );
    return !error && !!data;
  } catch {
    return false;
  }
}
