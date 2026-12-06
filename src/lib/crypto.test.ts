import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  scryptSync,
} from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  blindIndex,
  CryptoError,
  CURRENT_FIELD_VERSION,
  decrypt,
  decryptField,
  deriveAppSubkey,
  deriveEncryptionKey,
  deriveKey,
  encrypt,
  encryptField,
  FIELD,
  generateDataKey,
  generateSalt,
  hashPin,
  isLegacyCiphertext,
  keyId,
  legacyPinHash,
  verifyPin,
} from "./crypto";

const hex = (s: string) => Buffer.from(s.replace(/\s+/g, ""), "hex");

describe("salt generation", () => {
  it("produces unique salts", () => {
    const a = generateSalt();
    const b = generateSalt();
    expect(a).not.toBe(b);
    expect(a).toHaveLength(64);
  });
});

describe("PIN hashing (peppered v2)", () => {
  const pepper = deriveAppSubkey("app-secret-0123456789abcdef0123456789", "pin-pepper");
  const oldPepper = deriveAppSubkey("old-secret-0123456789abcdef0123456789", "pin-pepper");

  it("verifies the correct PIN with no upgrade", () => {
    const salt = generateSalt();
    const hash = hashPin("1234", salt, pepper);
    expect(hash.startsWith("v2:")).toBe(true);
    expect(verifyPin("1234", salt, hash, [pepper])).toEqual({ ok: true, upgrade: false });
  });

  it("rejects an incorrect PIN", () => {
    const salt = generateSalt();
    expect(verifyPin("1235", salt, hashPin("1234", salt, pepper), [pepper])).toEqual({ ok: false });
  });

  it("needs the pepper: the scrypt output alone does not verify", () => {
    const salt = generateSalt();
    const hash = hashPin("1234", salt, pepper);
    // An attacker with the database but not APP_SECRET guesses with a wrong pepper.
    expect(verifyPin("1234", salt, hash, [oldPepper]).ok).toBe(false);
    // The stored value is not the bare scrypt output.
    expect(hash.slice(3)).not.toBe(legacyPinHash("1234", salt));
  });

  it("accepts a legacy (unpeppered) verifier and asks for an upgrade", () => {
    const salt = generateSalt();
    const legacy = legacyPinHash("1234", salt);
    expect(verifyPin("1234", salt, legacy, [pepper])).toEqual({ ok: true, upgrade: true });
    expect(verifyPin("9999", salt, legacy, [pepper])).toEqual({ ok: false });
  });

  it("accepts a verifier under the previous pepper and asks for an upgrade", () => {
    const salt = generateSalt();
    const hash = hashPin("1234", salt, oldPepper);
    expect(verifyPin("1234", salt, hash, [pepper, oldPepper])).toEqual({ ok: true, upgrade: true });
    expect(verifyPin("1234", salt, hash, [pepper])).toEqual({ ok: false });
  });

  it("rejects malformed verifiers without throwing", () => {
    const salt = generateSalt();
    expect(verifyPin("1234", salt, "v2:zz", [pepper])).toEqual({ ok: false });
    expect(verifyPin("1234", salt, "", [pepper])).toEqual({ ok: false });
    expect(() => verifyPin("1234", salt, "v2:00", [])).toThrow(CryptoError);
  });

  it("produces different hashes for different salts", () => {
    expect(hashPin("1234", generateSalt(), pepper)).not.toBe(
      hashPin("1234", generateSalt(), pepper),
    );
  });
});

describe("legacy AES-256-GCM encrypt / decrypt (old rows)", () => {
  const key = deriveKey("test-secret", generateSalt());

  it("round-trips plaintext", () => {
    const plain = "sensitive: IBAN ES91 2100 0418 4502 0005 1332";
    const ct = encrypt(plain, key);
    expect(decrypt(ct, key)).toBe(plain);
  });

  it("produces different ciphertexts for the same plaintext (random IV)", () => {
    const a = encrypt("hello", key);
    const b = encrypt("hello", key);
    expect(a).not.toBe(b);
  });

  it("rejects tampered ciphertext", () => {
    const ct = encrypt("hello", key);
    const buf = Buffer.from(ct, "base64");
    const lastIdx = buf.length - 1;
    buf[lastIdx] = (buf[lastIdx] ?? 0) ^ 0x01;
    const tampered = buf.toString("base64");
    expect(() => decrypt(tampered, key)).toThrow(CryptoError);
  });

  it("rejects decryption with the wrong key", () => {
    const ct = encrypt("hello", key);
    const otherKey = deriveKey("other-secret", generateSalt());
    expect(() => decrypt(ct, otherKey)).toThrow(CryptoError);
  });

  it("throws if key has wrong length", () => {
    const badKey = Buffer.alloc(16);
    expect(() => encrypt("hi", badKey)).toThrow(CryptoError);
  });

  it("handles unicode correctly", () => {
    const plain = "ñ á é í ó ú — 日本語 — 🔐";
    const ct = encrypt(plain, key);
    expect(decrypt(ct, key)).toBe(plain);
  });
});

describe("deriveEncryptionKey", () => {
  it("is deterministic for the same inputs", () => {
    const salt = generateSalt();
    const a = deriveEncryptionKey("123456", "app-secret", salt);
    const b = deriveEncryptionKey("123456", "app-secret", salt);
    expect(a.equals(b)).toBe(true);
  });

  it("differs if any input changes", () => {
    const salt = generateSalt();
    const base = deriveEncryptionKey("123456", "app-secret", salt);
    expect(deriveEncryptionKey("123457", "app-secret", salt).equals(base)).toBe(false);
    expect(deriveEncryptionKey("123456", "app-secret-2", salt).equals(base)).toBe(false);
    expect(deriveEncryptionKey("123456", "app-secret", generateSalt()).equals(base)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Official test vectors: they pin the platform primitives every construction
// here is built from, so a broken or swapped implementation fails loudly.
// ---------------------------------------------------------------------------

describe("official test vectors", () => {
  it("AES-256-GCM: GCM spec (McGrew & Viega) test case 16, with AAD", () => {
    const key = hex("feffe9928665731c6d6a8f9467308308 feffe9928665731c6d6a8f9467308308");
    const iv = hex("cafebabefacedbaddecaf888");
    const aad = hex("feedfacedeadbeeffeedfacedeadbeefabaddad2");
    const pt = hex(`d9313225f88406e5a55909c5aff5269a 86a7a9531534f7da2e4c303d8a318a72
      1c3c0c95956809532fcf0e2449a6b525 b16aedf5aa0de657ba637b39`);
    const ct = hex(`522dc1f099567d07f47f37a32a84427d 643a8cdcbfe5c0c97598a2bd2555d1aa
      8cb08e48590dbb3da7b08b1056828838 c5f61e6393ba7a0abcc9f662`);
    const tag = hex("76fc6ece0f4e1768cddf8853bb2d551b");

    const c = createCipheriv("aes-256-gcm", key, iv);
    c.setAAD(aad);
    expect(Buffer.concat([c.update(pt), c.final()]).equals(ct)).toBe(true);
    expect(c.getAuthTag().equals(tag)).toBe(true);

    const d = createDecipheriv("aes-256-gcm", key, iv);
    d.setAAD(aad);
    d.setAuthTag(tag);
    expect(Buffer.concat([d.update(ct), d.final()]).equals(pt)).toBe(true);
  });

  it("HKDF-SHA256: RFC 5869 test case 1", () => {
    const okm = hkdfSync(
      "sha256",
      hex("0b".repeat(22)),
      hex("000102030405060708090a0b0c"),
      hex("f0f1f2f3f4f5f6f7f8f9"),
      42,
    );
    expect(Buffer.from(okm).toString("hex")).toBe(
      "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865",
    );
  });

  it("HMAC-SHA256: RFC 4231 test cases 1 and 2", () => {
    expect(
      createHmac("sha256", hex("0b".repeat(20)))
        .update("Hi There")
        .digest("hex"),
    ).toBe("b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7");
    expect(createHmac("sha256", "Jefe").update("what do ya want for nothing?").digest("hex")).toBe(
      "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
    );
  });

  it("scrypt: RFC 7914 section 12, N=1024 r=8 p=16", () => {
    expect(scryptSync("password", "NaCl", 64, { N: 1024, r: 8, p: 16 }).toString("hex")).toBe(
      "fdbabe1c9d3472007856e7190d01e9fe7c6ad7cbc8237830e77376634b373162" +
        "2eaf30d92e22a3886ff109279d9830dac727afb94a83ee6d8360cbdfa2cc0640",
    );
  });

  it('SHA-256: FIPS 180-4 example "abc"', () => {
    expect(createHash("sha256").update("abc").digest("hex")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});

// ---------------------------------------------------------------------------
// Versioned, context-bound field encryption.
// ---------------------------------------------------------------------------

describe("field encryption (v2)", () => {
  const key = generateDataKey();
  const ctx = FIELD.providerCredentials;

  it("round-trips and is tagged with the current version", () => {
    const value = encryptField('{"secretId":"abc","secretKey":"xyz"}', key, ctx);
    expect(value.startsWith(`${CURRENT_FIELD_VERSION}:`)).toBe(true);
    expect(isLegacyCiphertext(value)).toBe(false);
    expect(decryptField(value, key, ctx)).toBe('{"secretId":"abc","secretKey":"xyz"}');
  });

  it("round-trips empty and unicode plaintext", () => {
    expect(decryptField(encryptField("", key, ctx), key, ctx)).toBe("");
    const plain = "ñ á — 日本語 — 🔐";
    expect(decryptField(encryptField(plain, key, ctx), key, ctx)).toBe(plain);
  });

  it("uses a fresh IV every time", () => {
    expect(encryptField("same", key, ctx)).not.toBe(encryptField("same", key, ctx));
  });

  it("still reads legacy untagged ciphertext (backward compatibility)", () => {
    const legacy = encrypt("old bank token", key);
    expect(isLegacyCiphertext(legacy)).toBe(true);
    expect(decryptField(legacy, key, ctx)).toBe("old bank token");
  });

  it("binds the value to its context: another column can't read it", () => {
    const value = encryptField("acc-123", key, FIELD.accountRef);
    expect(() => decryptField(value, key, FIELD.requisitionRef)).toThrow(CryptoError);
    expect(() => decryptField(value, key, FIELD.linkChoicePayload)).toThrow(CryptoError);
  });

  it("rejects the wrong key", () => {
    const value = encryptField("hello", key, ctx);
    expect(() => decryptField(value, generateDataKey(), ctx)).toThrow(CryptoError);
  });

  it("rejects a flipped bit anywhere in iv, tag or ciphertext", () => {
    const value = encryptField("hello world", key, ctx);
    const [version, body] = value.split(":") as [string, string];
    const raw = Buffer.from(body, "base64");
    for (const i of [0, 11, 12, 27, 28, raw.length - 1]) {
      const bad = Buffer.from(raw);
      bad[i] = (bad[i] ?? 0) ^ 0x01;
      expect(() => decryptField(`${version}:${bad.toString("base64")}`, key, ctx)).toThrow(
        CryptoError,
      );
    }
  });

  it("treats Object.prototype names as unknown versions, with a CryptoError", () => {
    const value = encryptField("hello", key, ctx);
    const body = value.slice(value.indexOf(":") + 1);
    for (const name of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
      expect(() => decryptField(`${name}:${body}`, key, ctx)).toThrow(CryptoError);
      expect(() => decryptField(`${name}:${body}`, key, ctx)).toThrow(/unknown ciphertext version/);
    }
  });

  it("rejects unknown versions, a downgrade to legacy, truncation and garbage", () => {
    const value = encryptField("hello", key, ctx);
    const body = value.slice(value.indexOf(":") + 1);
    expect(() => decryptField(`v9:${body}`, key, ctx)).toThrow(/unknown ciphertext version/);
    expect(() => decryptField(`v1:${body}`, key, ctx)).toThrow(CryptoError);
    // Stripping the tag turns it into a legacy value, which then fails its own check.
    expect(() => decryptField(body, key, ctx)).toThrow(CryptoError);
    expect(() => decryptField(`v2:${body.slice(0, 20)}`, key, ctx)).toThrow(CryptoError);
    expect(() => decryptField("v2:!!!not base64!!!", key, ctx)).toThrow(/malformed/);
    expect(() => decryptField("v2:", key, ctx)).toThrow(CryptoError);
    expect(() => decryptField("", key, ctx)).toThrow(CryptoError);
  });

  it("rejects bad keys and empty contexts", () => {
    expect(() => encryptField("x", Buffer.alloc(16), ctx)).toThrow(CryptoError);
    expect(() => encryptField("x", key, "")).toThrow(CryptoError);
    expect(() => decryptField(encryptField("x", key, ctx), key, "")).toThrow(CryptoError);
  });

  it("never puts the plaintext, the ciphertext or the key in an error", () => {
    const secret = "sk_live_SUPERSECRET_token_123";
    const value = encryptField(secret, key, ctx);
    let message = "";
    try {
      decryptField(value, generateDataKey(), ctx);
    } catch (err) {
      message = `${(err as Error).message} ${(err as Error).stack ?? ""}`;
    }
    expect(message).toContain("decryption failed");
    expect(message).not.toContain(secret);
    expect(message).not.toContain(value.slice(3, 20));
    expect(message).not.toContain(key.toString("hex"));
    expect(message).not.toContain(key.toString("base64"));
  });
});

describe("APP_SECRET subkeys and key ids", () => {
  const secret = "app-secret-0123456789abcdef0123456789abcdef";

  it("are deterministic, 32 bytes, and separated by purpose and secret", () => {
    const a = deriveAppSubkey(secret, "pin-pepper");
    expect(a).toHaveLength(32);
    expect(deriveAppSubkey(secret, "pin-pepper").equals(a)).toBe(true);
    expect(deriveAppSubkey(secret, "backup").equals(a)).toBe(false);
    expect(deriveAppSubkey(`${secret}x`, "pin-pepper").equals(a)).toBe(false);
    expect(() => deriveAppSubkey("", "backup")).toThrow(CryptoError);
    expect(() => deriveAppSubkey(secret, "")).toThrow(CryptoError);
  });

  it("key ids are short, stable and reveal nothing of the key", () => {
    const k = randomBytes(32);
    expect(keyId(k)).toMatch(/^[0-9a-f]{16}$/);
    expect(keyId(k)).toBe(keyId(k));
    expect(keyId(randomBytes(32))).not.toBe(keyId(k));
    expect(k.toString("hex")).not.toContain(keyId(k));
  });
});

describe("blind index", () => {
  const dek = generateDataKey();

  it("is deterministic per key and purpose", () => {
    const a = blindIndex("ES9121000418450200051332", dek, "iban");
    expect(blindIndex("ES9121000418450200051332", dek, "iban")).toBe(a);
    expect(blindIndex("ES9121000418450200051333", dek, "iban")).not.toBe(a);
    expect(blindIndex("ES9121000418450200051332", dek, "other")).not.toBe(a);
  });

  it("differs per user (data key) and doesn't contain the value", () => {
    const a = blindIndex("ES9121000418450200051332", dek, "iban");
    expect(blindIndex("ES9121000418450200051332", generateDataKey(), "iban")).not.toBe(a);
    expect(a).not.toContain("1332");
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("rejects a key of the wrong length", () => {
    expect(() => blindIndex("x", Buffer.alloc(16), "iban")).toThrow(CryptoError);
  });
});
