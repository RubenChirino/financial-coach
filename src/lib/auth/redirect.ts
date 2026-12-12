/**
 * Hardened open-redirect guard for the `from` a lock-screen URL carries.
 * Accept only relative paths that:
 *   - start with `/`
 *   - do NOT start with `//` (protocol-relative URL → can target any host)
 *   - do NOT start with `/\` or `/%5C` (some browsers interpret as `//`)
 *   - do NOT contain a backslash anywhere (Edge/IE legacy quirks aside,
 *     it's never legitimate inside our app's routes)
 *   - carry no newlines or control characters (CRLF injection into
 *     `Location` headers, etc.)
 */
export function isSafeRedirect(target: string | undefined): target is string {
  if (!target) return false;
  if (!target.startsWith("/")) return false;
  if (target.startsWith("//")) return false;
  if (target.startsWith("/\\")) return false;
  if (target.toLowerCase().startsWith("/%5c")) return false;
  if (target.includes("\\")) return false;
  // No newlines / control chars (CRLF injection into `Location` headers, etc.)
  if (/[\r\n\t]/.test(target)) return false;
  return true;
}
