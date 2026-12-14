/**
 * The two made-up institutions accounts hang off when no bank is behind
 * them: those added by hand, and those created by importing a file.
 */
export const MANUAL_INSTITUTION_GCID = "MANUAL_LOCAL";
export const IMPORTED_INSTITUTION_GCID = "IMPORTED_LOCAL";

/** The one requisition every imported account hangs off. */
export const IMPORTED_REFERENCE = "imported-local";

/** The one requisition every account added by hand hangs off. */
export const MANUAL_REFERENCE = "manual-local";

/**
 * What an encrypted provider reference holds after the owner reset this
 * person's PIN (`src/lib/auth/reset-pin.ts`). The old value was under the
 * data key the forgotten PIN wrapped, so it is gone; this stands in for it,
 * under the new key, so every row still decrypts. A bank connection with it
 * is `revoked` and never synced; its accounts keep their history until the
 * bank is linked again, which asks whether a new account continues one of
 * them.
 */
export const DETACHED_REF = "detached";
