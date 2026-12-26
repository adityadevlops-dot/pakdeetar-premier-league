import Image from "next/image";
import Link from "next/link";
import { InstallAppButton } from "@/components/InstallAppButton";
import { LiveMatches } from "@/components/LiveMatches";
import { MatchHistory } from "@/components/MatchHistory";

export default function Home() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col items-center gap-8 py-6 text-center sm:py-10">
      <Image
        src="/pakdeetar-premier-league-logo.svg"
        alt="Pakdeetar Premier League crest"
        width={190}
        height={209}
        priority
        className="drop-shadow-[0_6px_0_rgb(30_25_18/0.16)]"
      />

      <div>
        <h1 className="h-gold text-4xl leading-tight sm:text-5xl">
          Pakdeetar Premier League
        </h1>
        <p className="mt-3 text-lg tracking-wide text-[#1e1912]/80">
          One phone scores. Everyone else watches live.
        </p>
      </div>

      <Link
        href="/match/new"
        className="btn-primary min-h-16 w-full max-w-sm text-2xl"
      >
        Start Match
      </Link>

      <InstallAppButton />

      <div className="grid w-full max-w-2xl grid-cols-2 gap-3 sm:grid-cols-4">
        <Link
          href="/players"
          className="card flex min-h-16 items-center justify-center px-4 text-lg font-bold text-[#1e1912] transition-colors hover:bg-[#e2d3b2]"
        >
          Players
        </Link>
        <Link
          href="/history"
          className="card flex min-h-16 items-center justify-center px-4 text-lg font-bold text-[#1e1912] transition-colors hover:bg-[#e2d3b2]"
        >
          History
        </Link>
        <Link
          href="/rules"
          className="card flex min-h-16 items-center justify-center px-4 text-lg font-bold text-[#1e1912] transition-colors hover:bg-[#e2d3b2]"
        >
          Rules
        </Link>
        <Link
          href="/admin/login"
          className="card flex min-h-16 items-center justify-center px-4 text-lg font-bold text-[#1e1912] transition-colors hover:bg-[#e2d3b2]"
        >
          Admin
        </Link>
      </div>

      <LiveMatches />

      <MatchHistory limit={3} title="Recent results" viewAll />

      <section className="grid w-full max-w-2xl gap-3 text-left sm:grid-cols-3">
        <div className="card p-5">
          <h2 className="text-lg font-bold text-[#c8401f]">Start a match</h2>
          <p className="mt-1 text-[#1e1912]/80">
            Set the teams and rules, pick players, and do the toss.
          </p>
        </div>
        <div className="card p-5">
          <h2 className="text-lg font-bold text-[#c8401f]">League players</h2>
          <p className="mt-1 text-[#1e1912]/80">
            See every registered player with their role, batting hand and bowling style.
          </p>
        </div>
        <div className="card p-5">
          <h2 className="text-lg font-bold text-[#c8401f]">League rules</h2>
          <p className="mt-1 text-[#1e1912]/80">
            Match ke saare niyam — Hinglish mein, taaki sab samajh sakein.
          </p>
        </div>
      </section>
    </div>
  );
}
