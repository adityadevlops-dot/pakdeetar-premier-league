import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeSupabaseKey, normalizeSupabaseUrl } from "./url";

/** Browser client (anon/publishable key). RLS in the database is the real security boundary. */
export function createClient(): SupabaseClient {
  const url = normalizeSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const key = normalizeSupabaseKey(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  return createBrowserClient(url, key);
}

/**
 * Never-hang wrapper: rejects after `ms` so a network/key problem shows a
 * clear message instead of a button stuck on "Signing in…" forever.
 */
export async function withTimeout<T>(
  // Supabase builders are thenable but not real Promises — accept both.
  promise: PromiseLike<T>,
  ms = 12000
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new Error(
            "Request timed out after 12 seconds. Check your internet, then check Vercel → Settings → Environment Variables: NEXT_PUBLIC_SUPABASE_URL should be https://ktawetubrtbcubnzomlc.supabase.co and NEXT_PUBLIC_SUPABASE_ANON_KEY the full Publishable key (starts sb_publishable_), then Deployments → Redeploy."
          )
        ),
      ms
    );
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
