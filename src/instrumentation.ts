/**
 * Next.js calls `register()` once when a server process starts.
 *
 * It warns when the runtime can't offer post-quantum TLS key exchange
 * (`src/lib/security/pq-tls.ts`).
 *
 * It starts the Investments scheduler (prices, reviews, analyses, weekly
 * backup; see `src/lib/investments/scheduler`) on the Node.js runtime only.
 * The import is dynamic so the Edge bundle never pulls in the database
 * client. The scheduler checks the rest itself (build phase, Vercel, tests,
 * INVEST_ENABLED, INVEST_SCHEDULER, missing tables) and returns at once;
 * nothing here may stop the server from starting.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { warnIfNoPqTls } = await import("./lib/security/pq-tls");
    warnIfNoPqTls();
  } catch {
    // A diagnostic only; never blocks startup.
  }
  try {
    const { startInvestScheduler } = await import("./lib/investments/scheduler");
    await startInvestScheduler();
  } catch (err) {
    console.error(
      "[investments] scheduler not started:",
      err instanceof Error ? err.message : String(err),
    );
  }
}
