"use client";

import { useEffect } from "react";

/**
 * Registers the service worker so the site can be installed on the phone and
 * opened without internet. Silent: if the browser doesn't support it, the
 * app still works, it just needs the network to open.
 */
export function PwaRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;

    const register = () => {
      navigator.serviceWorker.register("/sw.js").catch((err) => {
        console.error("Offline support couldn't start:", err);
      });
    };

    if (document.readyState === "complete") register();
    else {
      window.addEventListener("load", register, { once: true });
      return () => window.removeEventListener("load", register);
    }
  }, []);

  return null;
}
