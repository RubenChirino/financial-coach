import "server-only";

/**
 * Whether a write failed because its person was removed while the request was
 * under way: the `*_user_exists` triggers (migration 0043) refuse a row whose
 * user doesn't exist. Drizzle wraps the database's error, so the cause counts.
 */
export function isRemovedPerson(err: unknown): boolean {
  for (let e = err; e instanceof Error; e = e.cause) {
    if (/no such user: \w+\.user_id/.test(e.message)) return true;
  }
  return false;
}

/**
 * Runs a signed-in action's work. If the person was removed meanwhile, the
 * answer is the one their next request gets, instead of a server error.
 */
export async function unlessRemoved<T>(
  work: () => Promise<T>,
): Promise<T | { ok: false; error: "unauthenticated" }> {
  try {
    return await work();
  } catch (err) {
    if (isRemovedPerson(err)) return { ok: false, error: "unauthenticated" };
    throw err;
  }
}
