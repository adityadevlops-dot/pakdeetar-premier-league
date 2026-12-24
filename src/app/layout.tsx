import type { Metadata, Viewport } from "next";
import { Geist } from "next/font/google";
import Image from "next/image";
import Link from "next/link";
import Script from "next/script";
import { PwaRegister } from "@/components/PwaRegister";
import "./globals.css";

/*
 * Chrome fires `beforeinstallprompt` once the site is installable, often
 * before React has loaded. Keeping it on `window` lets the "Download app"
 * button open the browser's install popup on a single tap.
 */
const INSTALL_CAPTURE = `
window.addEventListener("beforeinstallprompt", function (event) {
  event.preventDefault();
  window.__pplInstallPrompt = event;
});
window.addEventListener("appinstalled", function () {
  window.__pplInstallPrompt = null;
  window.dispatchEvent(new Event("ppl-installed"));
});
`;

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Pakdeetar Premier League — Scoring",
  description: "Score village cricket matches live. One phone scores, everyone else watches.",
  applicationName: "Pakdeetar Premier League",
  manifest: "/manifest.webmanifest",
  icons: {
    icon: "/pakdeetar-premier-league-logo.svg",
    apple: "/apple-touch-icon.png",
  },
  appleWebApp: {
    capable: true,
    title: "PPL Scoring",
    statusBarStyle: "black-translucent",
  },
  // Older iPhones only look at this tag (Next emits the newer
  // `mobile-web-app-capable` for `appleWebApp.capable`).
  other: {
    "apple-mobile-web-app-capable": "yes",
  },
};

export const viewport: Viewport = {
  themeColor: "#06231b",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${geistSans.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <Script id="ppl-install-capture" strategy="beforeInteractive">
          {INSTALL_CAPTURE}
        </Script>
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
            <nav className="ml-auto flex items-center gap-1 text-sm font-semibold sm:gap-2">
              <Link
                href="/#live"
                className="flex min-h-11 items-center rounded-lg px-2.5 text-[#f5efdf] hover:bg-white/10 sm:px-3"
              >
                Live
              </Link>
              <Link
                href="/players"
                className="flex min-h-11 items-center rounded-lg px-2.5 text-[#f5efdf] hover:bg-white/10 sm:px-3"
              >
                Players
              </Link>
              <Link
                href="/admin/login"
                className="flex min-h-11 items-center rounded-lg bg-[#d4a84b] px-2.5 text-[#06231b] hover:bg-[#e5bd68] sm:px-3"
              >
                Admin
              </Link>
            </nav>
          </div>
        </header>
        <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-6">{children}</main>
        <footer className="border-t border-white/10 px-4 py-4 text-center text-xs text-[#f5efdf]/60">
          Pakdeetar Premier League · Village cricket, scored live.
        </footer>
        <PwaRegister />
      </body>
    </html>
  );
}
