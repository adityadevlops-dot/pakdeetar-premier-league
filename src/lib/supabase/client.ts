import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

/** Browser client (anon/publishable key). RLS in the database is the real security boundary. */
export function createClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    throw new Error(
      "Supabase keys are missing. Add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in Vercel → Settings → Environment Variables, then Redeploy."
    );
  }
  return createBrowserClient(url.trim(), key.trim());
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
            "Request timed out after 12 seconds. This usually means the Supabase key in Vercel is wrong or cut short. Fix: Vercel → Settings → Environment Variables → NEXT_PUBLIC_SUPABASE_ANON_KEY must be the FULL Publishable key copied from Supabase (starts sb_publishable_), and NEXT_PUBLIC_SUPABASE_URL must be https://ktawetubrtbcubnzomlc.supabase.co — then Deployments → Redeploy."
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
