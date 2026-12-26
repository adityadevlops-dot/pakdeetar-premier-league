"use client";

import { useState } from "react";
import Image from "next/image";
import { initialsOf } from "@/lib/players";

const SIZES = {
  sm: "h-10 w-10 text-sm ring-1",
  md: "h-14 w-14 text-lg ring-2",
  lg: "h-[4.5rem] w-[4.5rem] text-xl ring-2",
} as const;

/** Round player photo with an initials fallback (also used for guests). */
export function PlayerAvatar({
  name,
  photoUrl,
  size = "md",
  className = "",
}: {
  name: string;
  photoUrl?: string | null;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  // Remember which URL failed, so a new photo URL gets a fresh try.
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  const showPhoto = Boolean(photoUrl) && failedUrl !== photoUrl;

  if (showPhoto) {
    return (
      <Image
        src={photoUrl as string}
        alt={`Photo of ${name}`}
        width={96}
        height={96}
        unoptimized
        onError={() => setFailedUrl(photoUrl ?? null)}
        className={`${SIZES[size]} shrink-0 rounded-full bg-[#1e1912] object-cover ring-[#1e1912] ${className}`}
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`${SIZES[size]} flex shrink-0 items-center justify-center rounded-full bg-[#1e1912] font-[family-name:var(--font-display)] font-extrabold text-[#fff7e8] ring-[#1e1912] ${className}`}
    >
      {initialsOf(name || "Guest")}
    </span>
  );
}
