import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { CryptoError, deriveAppSubkey } from "@/lib/crypto";
import {
  BACKUP_HEADER_LEN,
  decryptBackup,
  encryptBackup,
  encryptBackupFile,
  isEncryptedBackup,
} from "./envelope";

const current = deriveAppSubkey("current-secret-0123456789abcdef0123456789", "backup");
const previous = deriveAppSubkey("previous-secret-0123456789abcdef012345678", "backup");
const SQLITE = Buffer.concat([Buffer.from("SQLite format 3\0"), randomBytes(4096)]);

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "fc-envelope-"));
afterAll(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe("encrypted backups", () => {
  it("round-trips and doesn't contain the plaintext", () => {
    const sealed = encryptBackup(SQLITE, current);
    expect(isEncryptedBackup(sealed)).toBe(true);
    expect(isEncryptedBackup(SQLITE)).toBe(false);
    expect(sealed.includes(Buffer.from("SQLite format 3"))).toBe(false);
    expect(sealed.length).toBe(BACKUP_HEADER_LEN + SQLITE.length + 16);
    expect(decryptBackup(sealed, [current]).equals(SQLITE)).toBe(true);
  });

  it("uses a fresh salt and IV per file", () => {
    const a = encryptBackup(SQLITE, current);
    const b = encryptBackup(SQLITE, current);
    expect(a.subarray(14, BACKUP_HEADER_LEN).equals(b.subarray(14, BACKUP_HEADER_LEN))).toBe(false);
    expect(a.equals(b)).toBe(false);
  });

  it("streams a file to the same format, owner-only", async () => {
    const src = path.join(dir, "db.sqlite");
    const dst = path.join(dir, "db.fcbk");
    await fs.writeFile(src, SQLITE);
    await encryptBackupFile(src, dst, current);
    // One handle for the mode and the bytes, so both describe the same file.
    const handle = await fs.open(dst, "r");
    try {
      expect((await handle.stat()).mode & 0o777).toBe(0o600);
      expect(decryptBackup(await handle.readFile(), [current]).equals(SQLITE)).toBe(true);
    } finally {
      await handle.close();
    }
    // Never overwrites an existing file.
    await expect(encryptBackupFile(src, dst, current)).rejects.toThrow();
  });

  it("streams an empty file too", async () => {
    const src = path.join(dir, "empty");
    const dst = path.join(dir, "empty.fcbk");
    await fs.writeFile(src, "");
    await encryptBackupFile(src, dst, current);
    expect(decryptBackup(await fs.readFile(dst), [current])).toHaveLength(0);
  });

  it("opens a backup made under the previous APP_SECRET during a rotation", () => {
    const old = encryptBackup(SQLITE, previous);
    expect(decryptBackup(old, [current, previous]).equals(SQLITE)).toBe(true);
    expect(() => decryptBackup(old, [current])).toThrow(/another APP_SECRET/);
  });

  it("rejects any tampering with header, body or tag", () => {
    const sealed = encryptBackup(SQLITE, current);
    // version, suite, key id, salt, iv, body, tag
    for (const i of [4, 5, 6, 20, 50, BACKUP_HEADER_LEN + 1, sealed.length - 1]) {
      const bad = Buffer.from(sealed);
      bad[i] = (bad[i] ?? 0) ^ 0x01;
      expect(() => decryptBackup(bad, [current])).toThrow(CryptoError);
    }
  });

  it("rejects truncated files and non-backups", () => {
    const sealed = encryptBackup(SQLITE, current);
    expect(() => decryptBackup(sealed.subarray(0, sealed.length - 1), [current])).toThrow(
      CryptoError,
    );
    expect(() => decryptBackup(sealed.subarray(0, 40), [current])).toThrow(/too short/);
    expect(() => decryptBackup(SQLITE, [current])).toThrow(/not an encrypted backup/);
  });

  it("errors name neither key nor content", () => {
    const sealed = encryptBackup(SQLITE, current);
    sealed[sealed.length - 1] = (sealed[sealed.length - 1] ?? 0) ^ 1;
    try {
      decryptBackup(sealed, [current]);
      throw new Error("should have failed");
    } catch (err) {
      const message = (err as Error).message;
      expect(err).toBeInstanceOf(CryptoError);
      expect(message).not.toContain(current.toString("hex"));
      expect(message).not.toContain("SQLite");
    }
  });
});
