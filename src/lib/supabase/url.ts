/**
 * Normalises NEXT_PUBLIC_SUPABASE_URL so common paste mistakes still work:
 *  - "ktawetubrtbcubnzomlc"                    (project ref only)
 *  - "https://ktawetubrtbcubnzomlc.supabase.co/" (trailing slash)
 *  - '"https://...supabase.co"' or with spaces/newlines (quoted / padded)
 * Returns a valid https URL, or throws a clear error.
 */
export function normalizeSupabaseUrl(raw: string | undefined): string {
  let v = (raw ?? "").trim();
  // strip matching quotes and invisible chars
  v = v.replace(/^["'`]+|["'`]+$/g, "").replace(/[\u200B-\u200D\uFEFF]/g, "").trim();
  if (!v) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL is missing in Vercel → Settings → Environment Variables."
    );
  }
  // project ref only (Supabase refs are 20 lowercase letters)
  if (/^[a-z0-9]{15,30}$/i.test(v) && !v.includes(".")) {
    v = `https://${v}.supabase.co`;
  }
  if (!/^https?:\/\//i.test(v)) {
    v = `https://${v}`;
  }
  v = v.replace(/\/+$/, "");
  try {
    const u = new URL(v);
    if (!u.hostname.includes(".")) throw new Error("bad host");
    return u.origin;
  } catch {
    throw new Error(
      `NEXT_PUBLIC_SUPABASE_URL is not a valid URL ("${raw}"). It must look like https://<project-ref>.supabase.co`
    );
  }
}

/** Normalises the publishable/anon key: trims, strips quotes and stray newlines. */
export function normalizeSupabaseKey(raw: string | undefined): string {
  const v = (raw ?? "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/^["'`]+|["'`]+$/g, "")
    .replace(/\s+/g, "")
    .trim();
  if (!v) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_ANON_KEY is missing in Vercel → Settings → Environment Variables."
    );
  }
  return v;
}
