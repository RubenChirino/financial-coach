import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";

const ALGO = "aes-256-gcm";
const KEY_LEN = 32;
const IV_LEN = 12;
const TAG_LEN = 16;
const SCRYPT_N = 1 << 16;
const SCRYPT_r = 8;
const SCRYPT_p = 1;
const SCRYPT_MAXMEM = 256 * 1024 * 1024;

export class CryptoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CryptoError";
  }
}

export function generateSalt(bytes = 32): string {
  return randomBytes(bytes).toString("hex");
}

export function deriveKey(secret: string, salt: string): Buffer {
  if (!secret) throw new CryptoError("secret must be non-empty");
  if (!salt) throw new CryptoError("salt must be non-empty");
  return scryptSync(secret, salt, KEY_LEN, {
    N: SCRYPT_N,
    r: SCRYPT_r,
    p: SCRYPT_p,
    maxmem: SCRYPT_MAXMEM,
  });
}

// ---------------------------------------------------------------------------
// APP_SECRET subkeys.
//
// APP_SECRET is never used as a key directly by new code: each purpose gets
// its own 32-byte subkey through HKDF-SHA256, so a key used for one job (PIN
// pepper, backups...) can never be confused with another.
// ---------------------------------------------------------------------------

/** A 32-byte subkey of `appSecret` for one `purpose` (HKDF-SHA256, domain-separated). */
export function deriveAppSubkey(appSecret: string, purpose: string): Buffer {
  if (!appSecret) throw new CryptoError("secret must be non-empty");
  if (!purpose) throw new CryptoError("purpose must be non-empty");
  return Buffer.from(
    hkdfSync("sha256", appSecret, Buffer.alloc(0), `fc:app-subkey:v1:${purpose}`, KEY_LEN),
  );
}

/**
 * A short public identifier of `key` (8 bytes, hex), safe to store next to
 * data it protects: it tells which key to use without revealing the key.
 */
export function keyId(key: Buffer): string {
  return Buffer.from(hkdfSync("sha256", key, Buffer.alloc(0), "fc:key-id:v1", 8)).toString("hex");
}

// ---------------------------------------------------------------------------
// PIN verifier.
//
// v2 (current): `v2:` + hex(HMAC-SHA256(pepper, scrypt(PIN, pinSalt))), where
// the pepper is an APP_SECRET subkey. The database (or a backup) alone is no
// longer enough to brute-force a 4-digit PIN offline: APP_SECRET is needed too.
// Legacy (no prefix): hex(scrypt(PIN, pinSalt)). Still verified, and upgraded
// to v2 on the next successful unlock.
// ---------------------------------------------------------------------------

const PIN_HASH_PREFIX = "v2:";

/** Legacy PIN verifier (no pepper). Only for reading old rows and for tests. */
export function legacyPinHash(pin: string, salt: string): string {
  return deriveKey(pin, salt).toString("hex");
}

function pepperPin(stretched: Buffer, pepper: Buffer): Buffer {
  if (pepper.length !== KEY_LEN) throw new CryptoError(`pepper must be ${KEY_LEN} bytes`);
  return createHmac("sha256", pepper).update(stretched).digest();
}

/** The v2 PIN verifier to store for `pin`. */
export function hashPin(pin: string, salt: string, pepper: Buffer): string {
  return PIN_HASH_PREFIX + pepperPin(deriveKey(pin, salt), pepper).toString("hex");
}

export type PinCheck = { ok: false } | { ok: true; upgrade: boolean };

function sameBytes(a: Buffer, b: Buffer): boolean {
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Check `pin` against a stored verifier. `peppers` lists the current pepper
 * first, then any previous one (APP_SECRET rotation). `upgrade` is true when
 * the PIN is right but the stored verifier is legacy or uses an old pepper:
 * the caller should store `hashPin(pin, salt, peppers[0])`.
 */
export function verifyPin(
  pin: string,
  salt: string,
  stored: string,
  peppers: readonly Buffer[],
): PinCheck {
  if (peppers.length === 0) throw new CryptoError("at least one pepper is required");
  const stretched = deriveKey(pin, salt);
  if (!stored.startsWith(PIN_HASH_PREFIX)) {
    return sameBytes(stretched, Buffer.from(stored, "hex"))
      ? { ok: true, upgrade: true }
      : { ok: false };
  }
  const expected = Buffer.from(stored.slice(PIN_HASH_PREFIX.length), "hex");
  let match = -1;
  // Check every pepper (no early exit), so timing does not reveal which matched.
  peppers.forEach((pepper, i) => {
    if (sameBytes(pepperPin(stretched, pepper), expected) && match < 0) match = i;
  });
  if (match < 0) return { ok: false };
  return { ok: true, upgrade: match > 0 };
}

/**
 * LEGACY column format: AES-256-GCM, base64(iv || tag || ciphertext), no
 * version tag and no associated data. New code writes {@link encryptField};
 * this stays so old rows (and tests that build them) keep working.
 */
export function encrypt(plaintext: string, key: Buffer): string {
  if (key.length !== KEY_LEN) throw new CryptoError(`key must be ${KEY_LEN} bytes`);
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv(ALGO, key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString("base64");
}

/** LEGACY counterpart of {@link encrypt}; {@link decryptField} calls it for untagged values. */
export function decrypt(ciphertext: string, key: Buffer): string {
  if (key.length !== KEY_LEN) throw new CryptoError(`key must be ${KEY_LEN} bytes`);
  const buf = Buffer.from(ciphertext, "base64");
  if (buf.length < IV_LEN + TAG_LEN) throw new CryptoError("ciphertext too short");
  const iv = buf.subarray(0, IV_LEN);
  const tag = buf.subarray(IV_LEN, IV_LEN + TAG_LEN);
  const enc = buf.subarray(IV_LEN + TAG_LEN);
  const decipher = createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
  } catch {
    throw new CryptoError("decryption failed (bad key or tampered ciphertext)");
  }
}

/**
 * LEGACY data-key derivation (PIN mode), kept for users whose `wrapped_dek`
 * is still NULL: for them the data key is defined as this value, and it is
 * wrapped on their next unlock (see `lib/auth/keys.ts`). New users get a
 * random data key instead.
 */
export function deriveEncryptionKey(
  pin: string,
  appSecret: string,
  encryptionSalt: string,
): Buffer {
  return deriveKey(`${pin}::${appSecret}`, encryptionSalt);
}

/**
 * LEGACY data-key derivation (OAuth mode); see {@link deriveEncryptionKey}.
 *
 * OAuth-mode counterpart of {@link deriveEncryptionKey}. With OAuth there's no
 * user-known secret to mix in, so the key derives from `APP_SECRET` and the
 * per-user `encryptionSalt` alone. The `oauth::` prefix gives domain
 * separation from the PIN-mode derivation — same APP_SECRET + same salt yields
 * a different key in each mode, so swapping modes can't accidentally reuse
 * material.
 *
 * Threat-model: a full server compromise (DB + APP_SECRET) decrypts all
 * OAuth-mode users' data. This is the documented tradeoff in the deployment
 * plan; PIN mode remains strictly stronger.
 */
export function deriveOAuthEncryptionKey(appSecret: string, encryptionSalt: string): Buffer {
  return deriveKey(`oauth::${appSecret}`, encryptionSalt);
}

// ---------------------------------------------------------------------------
// Envelope encryption.
//
// Each user has a random 32-byte data key (DEK) that encrypts their columns
// with `encrypt`/`decrypt` above (the ciphertext format is unchanged). A
// key-encryption key (KEK) derived from the PIN (or, in OAuth mode, from
// APP_SECRET) only wraps the DEK, so changing the PIN re-wraps 32 bytes and
// leaves every ciphertext readable.
// ---------------------------------------------------------------------------

const DEK_PREFIX = "v1:";
const OAUTH_KEK_INFO = "financial-coach::kek::oauth::v1";

/** A fresh random data key. */
export function generateDataKey(): Buffer {
  return randomBytes(KEY_LEN);
}

/**
 * PIN-mode KEK: scrypt (same parameters as everywhere else) over
 * `kek::v1::<pin>::<APP_SECRET>`, salted with the user's encryption salt.
 * The `kek::v1::` prefix keeps it distinct from the legacy data key, which
 * uses the same PIN, secret and salt.
 */
export function derivePinKek(pin: string, appSecret: string, encryptionSalt: string): Buffer {
  return deriveKey(`kek::v1::${pin}::${appSecret}`, encryptionSalt);
}

/**
 * OAuth-mode KEK: HKDF-SHA256 over APP_SECRET with the user's encryption salt.
 * APP_SECRET is at least 32 characters of entropy, so a slow KDF adds nothing
 * here; HKDF removes the per-request scrypt the legacy derivation cost.
 */
export function deriveOAuthKek(appSecret: string, encryptionSalt: string): Buffer {
  if (!appSecret) throw new CryptoError("secret must be non-empty");
  if (!encryptionSalt) throw new CryptoError("salt must be non-empty");
  return Buffer.from(hkdfSync("sha256", appSecret, encryptionSalt, OAUTH_KEK_INFO, KEY_LEN));
}

/** Associated data: a wrapped key only unwraps for the user it was made for. */
function dataKeyAad(userId: number): Buffer {
  return Buffer.from(`fc:dek:v1:${userId}`, "utf8");
}

/** Wrap a data key: `v1:` + base64(iv || tag || ciphertext), AES-256-GCM, AAD bound to `userId`. */
export function wrapDataKey(dek: Buffer, kek: Buffer, userId: number): string {
  if (dek.length !== KEY_LEN) throw new CryptoError(`data key must be ${KEY_LEN} bytes`);
  if (kek.length !== KEY_LEN) throw new CryptoError(`key must be ${KEY_LEN} bytes`);
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv(ALGO, kek, iv);
  cipher.setAAD(dataKeyAad(userId));
  const enc = Buffer.concat([cipher.update(dek), cipher.final()]);
  return DEK_PREFIX + Buffer.concat([iv, cipher.getAuthTag(), enc]).toString("base64");
}

/**
 * Unwrap a data key. Throws `CryptoError` on a wrong KEK, a key wrapped for
 * another user, an unknown version, or any tampering — never returns a guess.
 */
export function unwrapDataKey(wrapped: string, kek: Buffer, userId: number): Buffer {
  if (kek.length !== KEY_LEN) throw new CryptoError(`key must be ${KEY_LEN} bytes`);
  if (!wrapped.startsWith(DEK_PREFIX)) throw new CryptoError("unknown data key version");
  const buf = Buffer.from(wrapped.slice(DEK_PREFIX.length), "base64");
  if (buf.length !== IV_LEN + TAG_LEN + KEY_LEN) throw new CryptoError("malformed data key");
  const decipher = createDecipheriv(ALGO, kek, buf.subarray(0, IV_LEN));
  decipher.setAAD(dataKeyAad(userId));
  decipher.setAuthTag(buf.subarray(IV_LEN, IV_LEN + TAG_LEN));
  try {
    return Buffer.concat([decipher.update(buf.subarray(IV_LEN + TAG_LEN)), decipher.final()]);
  } catch {
    throw new CryptoError("data key unwrap failed (bad key, wrong user or tampered)");
  }
}

// ---------------------------------------------------------------------------
// Blind index: equality lookups on a value that is only stored encrypted.
// ---------------------------------------------------------------------------

/**
 * A keyed, deterministic digest of `value` for equality matching (for
 * example "is this the same IBAN as before?") without storing the value.
 *
 * HMAC-SHA256 under a subkey that HKDF derives from the user's data key and
 * `purpose`, so it is per-user (the same IBAN digests differently for two
 * users), separate from the encryption key itself, and stable across PIN
 * changes (the data key never changes).
 */
export function blindIndex(value: string, dataKey: Buffer, purpose: string): string {
  if (dataKey.length !== KEY_LEN) throw new CryptoError(`key must be ${KEY_LEN} bytes`);
  const subkey = Buffer.from(
    hkdfSync("sha256", dataKey, Buffer.alloc(0), `fc:blind-index:v1:${purpose}`, KEY_LEN),
  );
  return createHmac("sha256", subkey).update(value, "utf8").digest("base64url");
}

// ---------------------------------------------------------------------------
// Versioned, context-bound field encryption (current format).
//
// Stored value: `<version>:` + base64(iv || tag || ciphertext). The version
// names a cipher suite in FIELD_SUITES, so a future algorithm is one new entry
// plus a lazy re-encryption, not a redesign. The associated data binds the
// ciphertext to its `context` (table.column, or more), so a value copied into
// another column or row fails to decrypt instead of being misread.
//
// Untagged values are the legacy format and are still read. base64 never
// contains ":", so a legacy value can't be mistaken for a tagged one.
// ---------------------------------------------------------------------------

interface FieldSuite {
  cipher: "aes-256-gcm";
  ivLen: number;
  tagLen: number;
}

const FIELD_SUITES: Record<string, FieldSuite> = {
  v2: { cipher: "aes-256-gcm", ivLen: 12, tagLen: 16 },
};

/** The suite new writes use. */
export const CURRENT_FIELD_VERSION = "v2";

/**
 * Contexts of the encrypted columns. These strings are part of every stored
 * ciphertext's associated data: never change one without a re-encryption.
 */
export const FIELD = {
  providerCredentials: "provider_credentials.encrypted_key",
  requisitionRef: "requisitions.provider_requisition_id",
  accountRef: "accounts.provider_account_id",
  linkChoicePayload: "account_link_choices.payload",
} as const;

function fieldAad(version: string, context: string): Buffer {
  return Buffer.from(`fc:field:${version}:${context}`, "utf8");
}

/** Encrypt `plaintext` for the column (or row) named by `context`. */
export function encryptField(plaintext: string, key: Buffer, context: string): string {
  if (key.length !== KEY_LEN) throw new CryptoError(`key must be ${KEY_LEN} bytes`);
  if (!context) throw new CryptoError("context must be non-empty");
  const version = CURRENT_FIELD_VERSION;
  const suite = FIELD_SUITES[version] as FieldSuite;
  const iv = randomBytes(suite.ivLen);
  const cipher = createCipheriv(suite.cipher, key, iv, { authTagLength: suite.tagLen });
  cipher.setAAD(fieldAad(version, context));
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return `${version}:${Buffer.concat([iv, cipher.getAuthTag(), enc]).toString("base64")}`;
}

/** True for a value in the legacy, untagged format (a candidate for re-encryption). */
export function isLegacyCiphertext(value: string): boolean {
  return !value.includes(":");
}

/**
 * Decrypt a value written by {@link encryptField} for the same `context`, or a
 * legacy untagged value. Throws `CryptoError` on a wrong key, a wrong context,
 * an unknown version, malformed input or any tampering. The error never
 * includes the value, the key or the plaintext.
 */
export function decryptField(value: string, key: Buffer, context: string): string {
  if (key.length !== KEY_LEN) throw new CryptoError(`key must be ${KEY_LEN} bytes`);
  if (!context) throw new CryptoError("context must be non-empty");
  const sep = value.indexOf(":");
  if (sep < 0) return decrypt(value, key);
  const version = value.slice(0, sep);
  // Own keys only: "constructor:" or "__proto__:" must not reach Object.prototype.
  const suite = Object.hasOwn(FIELD_SUITES, version) ? FIELD_SUITES[version] : undefined;
  if (!suite) throw new CryptoError("unknown ciphertext version");
  const body = value.slice(sep + 1);
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(body)) throw new CryptoError("malformed ciphertext");
  const buf = Buffer.from(body, "base64");
  if (buf.length < suite.ivLen + suite.tagLen) throw new CryptoError("ciphertext too short");
  const decipher = createDecipheriv(suite.cipher, key, buf.subarray(0, suite.ivLen), {
    authTagLength: suite.tagLen,
  });
  decipher.setAAD(fieldAad(version, context));
  decipher.setAuthTag(buf.subarray(suite.ivLen, suite.ivLen + suite.tagLen));
  try {
    return Buffer.concat([
      decipher.update(buf.subarray(suite.ivLen + suite.tagLen)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new CryptoError("decryption failed (bad key, wrong context or tampered ciphertext)");
  }
}
