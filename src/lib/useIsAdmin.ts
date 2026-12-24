"use client";

import { useEffect, useState } from "react";
import { getCurrentUser, isAdminUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/client";

let adminCheck: Promise<boolean> | null = null;

/**
 * One shared admin check per page load, so several buttons on the same page
 * don't each ask the database. The database still enforces admin-only actions.
 */
export function checkIsAdmin(): Promise<boolean> {
  if (!adminCheck) {
    adminCheck = (async () => {
      try {
        const supabase = createClient();
        const user = await getCurrentUser(supabase);
        if (!user) return false;
        return await isAdminUser(supabase, user);
      } catch {
        return false;
      }
    })();
  }
  return adminCheck;
}

/** True only when this phone is signed in as the league admin. False until checked. */
export function useIsAdmin(enabled = true): boolean {
  const [admin, setAdmin] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void checkIsAdmin().then((value) => {
      if (alive) setAdmin(value);
    });
    return () => {
      alive = false;
    };
  }, [enabled]);

  return admin;
}
