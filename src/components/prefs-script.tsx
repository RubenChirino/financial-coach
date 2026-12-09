import { prefsScriptSource } from "@/lib/prefs/script";

/**
 * Sets privacy, motion and transparency attributes on <html> before first
 * paint (see `prefsScriptSource`). Needs the per-request CSP nonce, like the
 * theme script.
 */
export function PrefsScript({ nonce }: { nonce?: string }) {
  return (
    <script
      nonce={nonce}
      // biome-ignore lint/security/noDangerouslySetInnerHtml: static source we build ourselves, allowed by the nonce.
      dangerouslySetInnerHTML={{ __html: prefsScriptSource() }}
    />
  );
}
