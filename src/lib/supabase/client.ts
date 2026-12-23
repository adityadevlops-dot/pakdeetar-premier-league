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
  ms = 15000
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new Error(
            "Request timed out after 15 seconds. Check your internet, and check the Supabase keys in Vercel (they must be the full Publishable key + Project URL), then Redeploy."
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
