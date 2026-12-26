"use client";

import { useEffect, useState } from "react";

/**
 * "Download app" for the home screen: on Chrome/Android it opens the
 * browser's own install prompt; where that isn't offered (e.g. iPhone
 * Safari) it shows the two simple steps to add the site to the home screen.
 */

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

/** Set by the tiny capture script in layout.tsx before the page loads. */
type PromptWindow = Window & {
  __pplInstallPrompt?: BeforeInstallPromptEvent | null;
};

type HelpPlatform = "ios" | "android" | "other";

export function isStandalone(): boolean {
  const displayMode = window.matchMedia?.("(display-mode: standalone)").matches ?? false;
  const iosStandalone =
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  return displayMode || iosStandalone;
}

export function detectPlatform(): HelpPlatform {
  const ua = window.navigator.userAgent || "";
  if (/iPad|iPhone|iPod/.test(ua)) return "ios";
  // iPadOS reports itself as a Mac; touch points give it away.
  if (ua.includes("Macintosh") && window.navigator.maxTouchPoints > 1) return "ios";
  if (/Android/i.test(ua)) return "android";
  return "other";
}

const HELP_TEXT: Record<HelpPlatform, string[]> = {
  ios: [
    "1. Safari mein neeche Share button dabao.",
    "2. “Add to Home Screen” chuno.",
    "3. “Add” dabao — home screen par PPL ka icon aa jayega.",
  ],
  android: [
    "1. Chrome mein upar ⋮ (teen dots) dabao.",
    "2. “Add to Home screen” ya “Install app” chuno.",
    "3. “Install” / “Add” dabao — home screen par PPL ka icon aa jayega.",
  ],
  other: [
    "1. Browser ke menu ya address bar mein “Install app” / “Add to Home screen” option dabao.",
    "2. “Install” dabao — app ki tarah khulne lagegi.",
  ],
};

export function InstallAppButton() {
  const [ready, setReady] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [platform, setPlatform] = useState<HelpPlatform>("other");
  const [showHelp, setShowHelp] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const sync = () => {
      if (cancelled) return;
      setInstalled(isStandalone());
      setPlatform(detectPlatform());
      setReady(true);
    };
    const onInstalled = () => {
      if (cancelled) return;
      setInstalled(true);
      setShowHelp(false);
    };
    // Deferred a tick so the first render matches the server HTML.
    Promise.resolve().then(sync);
    window.addEventListener("ppl-installed", onInstalled);
    const mq = window.matchMedia?.("(display-mode: standalone)");
    mq?.addEventListener?.("change", onInstalled);
    return () => {
      cancelled = true;
      window.removeEventListener("ppl-installed", onInstalled);
      mq?.removeEventListener?.("change", onInstalled);
    };
  }, []);

  async function install() {
    if (busy) return;
    const promptEvent = (window as PromptWindow).__pplInstallPrompt ?? null;
    if (!promptEvent) {
      // No automatic prompt here (iPhone Safari, or Chrome not ready yet).
      setShowHelp(true);
      return;
    }
    setBusy(true);
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice.catch(() => null);
      (window as PromptWindow).__pplInstallPrompt = null;
      if (choice?.outcome === "accepted") {
        setInstalled(true);
        setShowHelp(false);
      } else {
        // Dismissed the browser popup: show the manual steps instead.
        setShowHelp(true);
      }
    } catch {
      (window as PromptWindow).__pplInstallPrompt = null;
      setShowHelp(true);
    } finally {
      setBusy(false);
    }
  }

  if (!ready || installed) return null;

  return (
    <div className="w-full max-w-sm space-y-2">
      <button
        type="button"
        onClick={() => void install()}
        disabled={busy}
        className="btn-ghost min-h-16 w-full gap-2 rounded-2xl text-lg"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          width="22"
          height="22"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 3v12" />
          <path d="M7 11l5 5 5-5" />
          <path d="M5 20h14" />
        </svg>
        {busy ? "Opening…" : "Download app"}
      </button>
      <p className="text-sm text-[#1e1912]/70">
        Phone par app ki tarah install karo — home screen se ek tap mein khulegi.
      </p>

      {showHelp && (
        <div
          role="status"
          className="space-y-2 rounded-2xl bg-[#f3e8d0] p-4 text-left text-sm ring-1 ring-[#1e1912]/12"
        >
          <p className="font-bold text-[#c8401f]">Install kaise karein</p>
          {HELP_TEXT[platform].map((line) => (
            <p key={line} className="text-[#1e1912]/90">
              {line}
            </p>
          ))}
          <p className="text-[#1e1912]/65">
            Ek baar install hone ke baad ye browser ke bahar, normal app ki tarah khulegi.
          </p>
          <button
            type="button"
            onClick={() => setShowHelp(false)}
            className="btn-ghost min-h-12 w-full text-base"
          >
            OK
          </button>
        </div>
      )}
    </div>
  );
}
