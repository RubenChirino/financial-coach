"use client";

import { Download, Loader2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";

interface Labels {
  downloadLabel: string;
  downloadHint: string;
  restoreLabel: string;
  restoreHint: string;
  restoreStaged: string;
  restoreFailed: string;
  pickFile: string;
}

/**
 * Full-database backup + restore UI. Download hits `/api/backup` which streams
 * a SQLite dump; restore POSTs the file to `/api/backup/restore` which stages
 * it next to the live DB so the user can swap it in on next startup.
 */
export function BackupCard({ labels }: { labels: Labels }) {
  const [busy, setBusy] = useState<"download" | "restore" | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  async function download() {
    setBusy("download");
    setMessage(null);
    setError(null);
    try {
      // Navigating kicks off the browser download without CORS or blob juggling.
      window.location.href = "/api/backup";
    } finally {
      setTimeout(() => setBusy(null), 1000);
    }
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.currentTarget.files?.[0];
    if (!file) return;
    setBusy("restore");
    setMessage(null);
    setError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/backup/restore", { method: "POST", body: form });
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        next?: string;
      } | null;
      // Only the restore endpoint's own receipt says the file was staged. A
      // redirect it never reached (the lock screen, say) ends in a page that
      // loads fine, and staged nothing.
      if (res.ok && !res.redirected && body?.ok === true) {
        setMessage(`${labels.restoreStaged} ${body.next ?? ""}`.trim());
      } else {
        setError(body?.error ?? labels.restoreFailed);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : labels.restoreFailed);
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start gap-3">
        <Button variant="outline" onClick={download} disabled={busy !== null}>
          {busy === "download" ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Download className="size-4" />
          )}
          {labels.downloadLabel}
        </Button>
        <p className="text-caption text-ink-3 max-w-md">{labels.downloadHint}</p>
      </div>

      <div className="flex flex-wrap items-start gap-3">
        <Button variant="outline" onClick={() => fileRef.current?.click()} disabled={busy !== null}>
          {busy === "restore" ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Upload className="size-4" />
          )}
          {labels.restoreLabel}
        </Button>
        <p className="text-caption text-ink-3 max-w-md">{labels.restoreHint}</p>
        <input
          ref={fileRef}
          type="file"
          accept=".fcbk,.db,.sqlite,.sqlite3,application/vnd.sqlite3"
          className="hidden"
          onChange={onFile}
          aria-label={labels.pickFile}
        />
      </div>

      {message ? (
        <p
          className="rounded-chip px-3 py-2 text-subhead"
          style={{
            background: "var(--gain-soft)",
            color: "var(--gain)",
            border: "1px solid color-mix(in srgb, var(--gain) 30%, transparent)",
          }}
        >
          {message}
        </p>
      ) : null}
      {error ? (
        <p
          className="rounded-chip px-3 py-2 text-subhead"
          style={{
            background: "var(--loss-soft)",
            color: "var(--loss)",
            border: "1px solid color-mix(in oklab, var(--loss) 40%, transparent)",
          }}
        >
          {error}
        </p>
      ) : null}
    </div>
  );
}
