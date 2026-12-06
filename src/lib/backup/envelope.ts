import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { CryptoError, keyId } from "@/lib/crypto";

/**
 * Encrypted backup files (`.fcbk`).
 *
 * Layout (all lengths in bytes):
 *   magic "FCBK" (4) | format version (1) | suite (1) | key id (8) | salt (32) | iv (12)
 *   | ciphertext (n) | GCM tag (16)
 *
 * The 58-byte header is the associated data, so no field of it can be
 * changed without the file failing to decrypt. The file key is
 * HKDF-SHA256(backup subkey, salt, "fc:backup:v1"): a fresh key per file
 * (no IV reuse across files), from a subkey of APP_SECRET that nothing else
 * uses. The key id says which APP_SECRET (current or previous) made it.
 *
 * Symmetric only, on purpose: AES-256-GCM keeps ~128-bit security against a
 * quantum attacker, and restoring a backup needs APP_SECRET anyway (the
 * encrypted columns inside do).
 */

const MAGIC = Buffer.from("FCBK", "ascii");
const FORMAT_V1 = 1;
const SUITE_AES_256_GCM = 1;
const KEY_ID_LEN = 8;
const SALT_LEN = 32;
const IV_LEN = 12;
const TAG_LEN = 16;
export const BACKUP_HEADER_LEN = MAGIC.length + 1 + 1 + KEY_ID_LEN + SALT_LEN + IV_LEN;
/** Bytes an encrypted backup adds to the SQLite file: header plus tag (74). */
export const BACKUP_OVERHEAD = BACKUP_HEADER_LEN + TAG_LEN;
const FILE_KEY_INFO = "fc:backup:v1";

export const ENCRYPTED_BACKUP_EXT = ".fcbk";

function fileKey(backupKey: Buffer, salt: Buffer): Buffer {
  if (backupKey.length !== 32) throw new CryptoError("backup key must be 32 bytes");
  return Buffer.from(hkdfSync("sha256", backupKey, salt, FILE_KEY_INFO, 32));
}

/** True when `bytes` starts like an encrypted backup. */
export function isEncryptedBackup(bytes: Uint8Array): boolean {
  return bytes.length >= MAGIC.length && MAGIC.equals(Buffer.from(bytes.subarray(0, MAGIC.length)));
}

function header(backupKey: Buffer): { header: Buffer; key: Buffer; iv: Buffer } {
  const salt = randomBytes(SALT_LEN);
  const iv = randomBytes(IV_LEN);
  const head = Buffer.concat([
    MAGIC,
    Buffer.from([FORMAT_V1, SUITE_AES_256_GCM]),
    Buffer.from(keyId(backupKey), "hex"),
    salt,
    iv,
  ]);
  return { header: head, key: fileKey(backupKey, salt), iv };
}

/** Encrypt `bytes` into a backup (in memory). */
export function encryptBackup(bytes: Uint8Array, backupKey: Buffer): Buffer {
  const h = header(backupKey);
  const cipher = createCipheriv("aes-256-gcm", h.key, h.iv);
  cipher.setAAD(h.header);
  const body = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([h.header, body, cipher.getAuthTag()]);
}

/** Encrypt the file `source` into a new file `target`, streaming (no full copy in memory). */
export async function encryptBackupFile(
  source: string,
  target: string,
  backupKey: Buffer,
): Promise<void> {
  const h = header(backupKey);
  const cipher = createCipheriv("aes-256-gcm", h.key, h.iv);
  cipher.setAAD(h.header);
  let wroteHeader = false;
  const frame = new Transform({
    transform(chunk: Buffer, _enc, done) {
      if (!wroteHeader) {
        wroteHeader = true;
        this.push(h.header);
      }
      done(null, chunk);
    },
    flush(done) {
      if (!wroteHeader) this.push(h.header);
      this.push(cipher.getAuthTag());
      done();
    },
  });
  // Order: plaintext → cipher → (header first, tag last) → file. The tag is
  // read in `flush`, which runs after the cipher has finished.
  await pipeline(
    createReadStream(source),
    cipher,
    frame,
    createWriteStream(target, { flags: "wx", mode: 0o600 }),
  );
}

interface ParsedHeader {
  keyId: Buffer;
  salt: Buffer;
  iv: Buffer;
  header: Buffer;
}

function parseHeader(bytes: Buffer): ParsedHeader {
  if (bytes.length < BACKUP_HEADER_LEN + TAG_LEN) throw new CryptoError("backup too short");
  if (!isEncryptedBackup(bytes)) throw new CryptoError("not an encrypted backup");
  const version = bytes[MAGIC.length];
  const suite = bytes[MAGIC.length + 1];
  if (version !== FORMAT_V1 || suite !== SUITE_AES_256_GCM) {
    throw new CryptoError("unsupported backup format");
  }
  const idAt = MAGIC.length + 2;
  const saltAt = idAt + KEY_ID_LEN;
  const ivAt = saltAt + SALT_LEN;
  return {
    keyId: bytes.subarray(idAt, saltAt),
    salt: bytes.subarray(saltAt, ivAt),
    iv: bytes.subarray(ivAt, ivAt + IV_LEN),
    header: bytes.subarray(0, BACKUP_HEADER_LEN),
  };
}

/**
 * Decrypt a backup made with any of `backupKeys` (current first, then a
 * previous one). The plaintext is returned only after the GCM tag verified:
 * a tampered, truncated or foreign file throws `CryptoError` and yields
 * nothing. The error names no key and no content.
 */
export function decryptBackup(input: Uint8Array, backupKeys: readonly Buffer[]): Buffer {
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const h = parseHeader(bytes);
  const backupKey = backupKeys.find((k) => timingSafeEqual(Buffer.from(keyId(k), "hex"), h.keyId));
  if (!backupKey) throw new CryptoError("backup was made with another APP_SECRET");
  const decipher = createDecipheriv("aes-256-gcm", fileKey(backupKey, h.salt), h.iv);
  decipher.setAAD(h.header);
  decipher.setAuthTag(bytes.subarray(bytes.length - TAG_LEN));
  try {
    return Buffer.concat([
      decipher.update(bytes.subarray(BACKUP_HEADER_LEN, bytes.length - TAG_LEN)),
      decipher.final(),
    ]);
  } catch {
    throw new CryptoError("backup failed to decrypt (tampered or truncated)");
  }
}
