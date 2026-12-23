/**
 * Turns anything thrown by the app into a short, human message.
 * Messages written for players (e.g. "Team A is full…") pass through;
 * database/network/technical details are replaced by `fallback`.
 */
const TECHNICAL =
  /(permission denied|row-level security|schema|relation|column |constraint|jwt|postgres|supabase|sql|rpc|fetch|network|load failed|violates|duplicate key|bucket|admins table|environment|api key|invalid api|typeerror|syntax)/i;

export function friendlyError(err: unknown, fallback: string): string {
  let raw = "";
  if (typeof err === "string") raw = err;
  else if (err instanceof Error) raw = err.message;
  else if (err && typeof err === "object" && "message" in err) {
    const message = (err as { message?: unknown }).message;
    if (typeof message === "string") raw = message;
  }
  raw = raw.trim();
  if (raw && raw.length <= 180 && !TECHNICAL.test(raw)) return raw;
  return fallback;
}
