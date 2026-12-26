import type { Metadata, Viewport } from "next";
import { Fraunces, Geist, Geist_Mono } from "next/font/google";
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
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });
// Scorebook headline serif: soft, slightly wonky, big weight contrast.
const fraunces = Fraunces({ variable: "--font-fraunces", subsets: ["latin"] });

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
    statusBarStyle: "default",
  },
  // Older iPhones only look at this tag (Next emits the newer
  // `mobile-web-app-capable` for `appleWebApp.capable`).
  other: {
    "apple-mobile-web-app-capable": "yes",
  },
};

export const viewport: Viewport = {
  themeColor: "#f0e5cf",
  // Draw behind the phone's notch / home bar so the paper background reaches
  // the edges, and keep the scoring pad above the keyboard when it opens.
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${fraunces.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col">
        <Script id="ppl-install-capture" strategy="beforeInteractive">
          {INSTALL_CAPTURE}
        </Script>
        <a href="#main" className="skip-link">
          Skip to content
        </a>
        <header className="sticky top-0 z-30 border-b-2 border-[#1e1912] bg-[#f7eedb]/95 backdrop-blur-sm">
          <div
            aria-hidden="true"
            className="h-[calc(0.375rem+env(safe-area-inset-top))] w-full bg-[#c8401f]"
          />
          <div className="mx-auto flex w-full max-w-5xl items-center gap-2 px-3 py-2.5 sm:gap-3 sm:px-4">
            <Link href="/" className="flex shrink-0 items-center gap-2 sm:gap-3">
              <Image
                src="/pakdeetar-premier-league-logo.svg"
                alt="Pakdeetar Premier League logo"
                width={38}
                height={42}
                priority
                className="h-9 w-auto sm:h-[42px]"
              />
              <span className="leading-none">
                <span className="block whitespace-nowrap font-[family-name:var(--font-display)] text-[1.2rem] font-extrabold tracking-[-0.03em] text-[#1e1912] sm:text-[1.45rem]">
                  Pakdeetar
                </span>
                <span className="mt-1 hidden whitespace-nowrap text-[10px] font-extrabold uppercase tracking-[0.28em] text-[#1e1912]/65 sm:block">
                  Premier League
                </span>
              </span>
            </Link>
            <nav className="ml-auto flex items-center gap-0.5 text-[13px] font-bold sm:gap-1.5 sm:text-sm">
              <Link
                href="/#live"
                className="flex min-h-11 items-center rounded-lg px-1.5 text-[#1e1912] transition-colors hover:bg-[#1e1912]/8 sm:px-3"
              >
                Live
              </Link>
              <Link
                href="/players"
                className="flex min-h-11 items-center rounded-lg px-1.5 text-[#1e1912] transition-colors hover:bg-[#1e1912]/8 sm:px-3"
              >
                Players
              </Link>
              <Link
                href="/admin/login"
                className="ml-0.5 flex min-h-11 items-center rounded-lg bg-[#1e1912] px-2.5 font-bold text-[#fff7e8] shadow-[0_2px_0_0_#c8401f] transition-colors hover:bg-[#3a2f20] sm:px-4"
              >
                Admin
              </Link>
            </nav>
          </div>
        </header>
        <main
          id="main"
          className="mx-auto w-full max-w-5xl flex-1 px-4 py-4 sm:py-6"
          style={{
            paddingLeft: "max(1rem, env(safe-area-inset-left))",
            paddingRight: "max(1rem, env(safe-area-inset-right))",
          }}
        >
          {children}
        </main>
        <footer className="border-t-2 border-[#1e1912] bg-[#1e1912] px-4 pt-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-center text-xs font-semibold tracking-wide text-[#f7eedb]/75">
          Pakdeetar Premier League · Village cricket, scored live.
        </footer>
        <PwaRegister />
      </body>
    </html>
  );
}
