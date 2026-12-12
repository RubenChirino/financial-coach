"use client";

import { User, UserRound } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";

/**
 * The account's avatar. OAuth provider avatar URLs (Google / GitHub) can fail
 * to load — expired signed URLs, hotlink protection, or the user removing
 * their picture — which would otherwise leave a broken-image icon. On load
 * error (or with no image) it falls back to a glass circle with an icon.
 */
export function AccountAvatar({
  src,
  isGuest,
  size = "md",
}: {
  src: string | null;
  isGuest: boolean;
  size?: "md" | "lg";
}) {
  const [failed, setFailed] = useState(false);
  const box = size === "lg" ? "size-12" : "size-10";

  if (src && !failed) {
    return (
      // biome-ignore lint/performance/noImgElement: a remote OAuth avatar; next/image would need its host allow-listed and proxied.
      <img
        src={src}
        alt=""
        className={cn(box, "shrink-0 rounded-full border border-stroke object-cover")}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
      />
    );
  }

  return (
    <span
      aria-hidden
      className={cn(
        box,
        "flex shrink-0 items-center justify-center rounded-full border border-stroke bg-brand-soft text-brand",
      )}
    >
      {isGuest ? <User className="size-5" /> : <UserRound className="size-5" />}
    </span>
  );
}
