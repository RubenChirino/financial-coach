import { bench, describe } from "vitest";
import { encryptBackup } from "./backup/envelope";
import {
  decrypt,
  decryptField,
  deriveAppSubkey,
  encrypt,
  encryptField,
  FIELD,
  generateDataKey,
} from "./crypto";

/**
 * `docker compose run --rm dev pnpm vitest bench --run src/lib/crypto.bench.ts`
 *
 * The versioned format adds a 3-byte prefix and associated data to the same
 * AES-256-GCM call; the backup envelope streams the database through one
 * AES-256-GCM pass.
 */

const key = generateDataKey();
const token = JSON.stringify({
  accessToken: "a".repeat(900),
  refreshToken: "r".repeat(64),
  expiresAt: 0,
});
const legacy = encrypt(token, key);
const v2 = encryptField(token, key, FIELD.requisitionRef);

describe("column encryption (1 KB token)", () => {
  bench("legacy encrypt", () => void encrypt(token, key));
  bench("v2 encryptField", () => void encryptField(token, key, FIELD.requisitionRef));
  bench("legacy decrypt", () => void decrypt(legacy, key));
  bench("v2 decryptField", () => void decryptField(v2, key, FIELD.requisitionRef));
});

const backupKey = deriveAppSubkey("bench-secret-0123456789abcdef0123456789abcdef", "backup");
const db50mb = Buffer.alloc(50 * 1024 * 1024, 1);

describe("backup envelope (50 MB)", () => {
  bench("encryptBackup", () => void encryptBackup(db50mb, backupKey), { iterations: 5 });
});
