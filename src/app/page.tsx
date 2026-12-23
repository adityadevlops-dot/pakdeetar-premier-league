import Image from "next/image";
import Link from "next/link";

/**
 * Step 1 home placeholder. Match setup / live scoring arrive in Steps 2-4;
 * the Start button is intentionally a "coming next" shell so Step 1 can be
 * tested (admin login + players) exactly as specified.
 */
export default function Home() {
  return (
    <div className="flex flex-col items-center gap-8 py-10 text-center">
      <Image
        src="/pakdeetar-premier-league-logo.svg"
        alt="Pakdeetar Premier League crest"
        width={220}
        height={242}
        priority
      />
      <div>
        <h1 className="text-4xl font-extrabold text-[#d4a84b]">
          Pakdeetar Premier League
        </h1>
        <p className="mt-2 text-lg text-[#f5efdf]/85">
          One phone scores. Everyone else watches live.
        </p>
      </div>

      <button
        type="button"
        disabled
        aria-disabled="true"
        title="Match setup arrives in Step 2"
        className="flex min-h-14 w-full max-w-sm cursor-not-allowed items-center justify-center rounded-2xl bg-[#d4a84b]/40 px-6 text-xl font-bold text-[#06231b]/70"
      >
        Start Match
        <span className="ml-2 text-sm font-semibold">(Step 2)</span>
      </button>

      <div className="grid w-full max-w-2xl gap-3 sm:grid-cols-3">
        <Link
          href="/players"
          className="flex min-h-14 items-center justify-center rounded-xl bg-[#0b3226] px-4 text-lg font-bold text-[#f5efdf] ring-1 ring-white/15 hover:bg-[#114232]"
        >
          Players
        </Link>
        <span
          aria-disabled="true"
          className="flex min-h-14 cursor-not-allowed items-center justify-center rounded-xl bg-white/5 px-4 text-lg font-bold text-[#f5efdf]/50 ring-1 ring-white/10"
        >
          Match History
        </span>
        <Link
          href="/admin/login"
          className="flex min-h-14 items-center justify-center rounded-xl bg-[#0b3226] px-4 text-lg font-bold text-[#f5efdf] ring-1 ring-white/15 hover:bg-[#114232]"
        >
          Admin Login
        </Link>
      </div>

      <section className="w-full max-w-2xl rounded-2xl bg-[#0b3226] p-5 text-left ring-1 ring-white/10">
        <h2 className="text-lg font-bold text-[#d4a84b]">Step 1 — ready to test</h2>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-[#f5efdf]/90">
          <li>Database tables + security rules are in <code>supabase/migrations/</code></li>
          <li>Super admin signs in at <Link href="/admin/login" className="font-bold text-[#d4a84b] underline">/admin/login</Link></li>
          <li>Admin adds, edits, hides and deletes players at <Link href="/admin" className="font-bold text-[#d4a84b] underline">/admin</Link> (login required)</li>
          <li>Everyone can browse players at <Link href="/players" className="font-bold text-[#d4a84b] underline">/players</Link></li>
        </ul>
        <p className="mt-3 text-sm text-[#f5efdf]/70">
          Follow <code>SETUP.md</code> once for Supabase + Vercel, then tell me
          Step 1 passed and I will build Step 2.
        </p>
      </section>
    </div>
  );
}
