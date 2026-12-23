import type { Metadata } from "next";
import { Geist } from "next/font/google";
import Image from "next/image";
import Link from "next/link";
import "./globals.css";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Pakdeetar Premier League — Scoring",
  description: "Score village cricket matches live. One phone scores, everyone else watches.",
  icons: { icon: "/pakdeetar-premier-league-logo.svg" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${geistSans.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <header className="border-b border-[#d4a84b]/30 bg-[#04150f]">
          <div className="mx-auto flex w-full max-w-5xl items-center gap-3 px-4 py-3">
            <Link href="/" className="flex items-center gap-3">
              <Image
                src="/pakdeetar-premier-league-logo.svg"
                alt="Pakdeetar Premier League logo"
                width={40}
                height={44}
                priority
              />
              <span className="leading-tight">
                <span className="block text-base font-bold tracking-wide text-[#d4a84b]">
                  PAKDEETAR
                </span>
                <span className="block text-[11px] font-semibold tracking-[0.2em] text-[#f5efdf]/80">
                  PREMIER LEAGUE
                </span>
              </span>
            </Link>
            <nav className="ml-auto flex items-center gap-2 text-sm font-semibold">
              <Link
                href="/players"
                className="flex min-h-11 items-center rounded-lg px-3 text-[#f5efdf] hover:bg-white/10"
              >
                Players
              </Link>
              <Link
                href="/admin/login"
                className="flex min-h-11 items-center rounded-lg bg-[#d4a84b] px-3 text-[#06231b] hover:bg-[#e5bd68]"
              >
                Admin
              </Link>
            </nav>
          </div>
        </header>
        <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6">{children}</main>
        <footer className="border-t border-white/10 px-4 py-4 text-center text-xs text-[#f5efdf]/60">
          Pakdeetar Premier League · Step 1 of the build — database, security rules,
          admin login &amp; player management.
        </footer>
      </body>
    </html>
  );
}
