# Post-quantum readiness

An audit of every cryptographic mechanism in Financial Coach against a
cryptographically relevant quantum computer (CRQC), what was changed, and what
is still open. Last reviewed: 2026-12-06.

**Short version.** The app encrypts, hashes and authenticates with symmetric
primitives only (AES-256-GCM, HKDF/HMAC-SHA-256, scrypt). Shor's algorithm
breaks none of them, and Grover's algorithm leaves AES-256 at about 128-bit
security, which NIST, NCSC and BSI all accept. Nothing the app owns needs
ML-KEM or ML-DSA today. The real post-quantum exposure is **TLS key exchange**
("harvest now, decrypt later"), and that is run by Node.js, Vercel and each
provider: 14 of the 17 hosts the app calls (plus Vercel and Turso's API)
already pick hybrid X25519MLKEM768 on a default connection. This work made the app's own crypto **agile** (versioned,
context-bound, rotatable), closed two classical gaps that mattered more than
any quantum one (plaintext backups and a PIN verifier that did not depend on
APP_SECRET), and added a check that *measures* PQ TLS instead of assuming it.

Contents: [A. Audit](#a-audit) · [B. Risk](#b-risk) ·
[C. Implementation](#c-implementation) · [D. Remaining gaps](#d-remaining-gaps) ·
[E. Validation](#e-validation) · [F. Final assessment](#f-final-assessment) ·
[Runbooks](#runbooks)

---

## A. Audit

"Quantum status" assumes a CRQC: Shor breaks RSA, ECDH and ECDSA/EdDSA;
Grover halves the security of symmetric keys and hash preimages.
"Owner" says who can change it: **app** (this repository) or **provider**.

| # | Mechanism | Where | Algorithm and parameters | Quantum status | Owner |
|---|---|---|---|---|---|
| 1 | Column encryption (bank credentials, requisition and account refs, link-choice payloads) | `src/lib/crypto.ts` `encryptField` / `decryptField` | AES-256-GCM, 96-bit random IV, 128-bit tag. **Now** `v2:` tag + AAD `fc:field:v2:<table.column>`. Legacy values: no tag, no AAD | Safe (~128-bit vs Grover) | app |
| 2 | Per-user data key (DEK) wrap | `crypto.ts` `wrapDataKey`, `src/lib/auth/keys.ts` | AES-256-GCM, `v1:` tag, AAD bound to the user id | Safe | app |
| 3 | PIN key-encryption key (KEK) | `crypto.ts` `deriveKey`, `keys.ts` `pinKeySource` | scrypt(PIN ‖ APP_SECRET, salt) N=2¹⁶ r=8 p=1 → 256-bit | Safe vs quantum; strength is the PIN's entropy plus APP_SECRET | app |
| 4 | OAuth-mode KEK | `keys.ts` `oauthKeySource` | HKDF-SHA-256(APP_SECRET, per-user salt) | Safe | app |
| 5 | PIN verifier (`users.pin_hash`) | `crypto.ts` `hashPin`, `src/lib/auth/pin.ts` | **Was** scrypt(PIN, salt) only. **Now** `v2:` HMAC-SHA-256(pepper, scrypt(PIN, salt)); pepper = APP_SECRET subkey | Safe. The old form could be brute-forced offline from a leaked DB or backup (10⁴–10⁶ PINs); now that needs APP_SECRET too | app |
| 6 | APP_SECRET subkeys | `crypto.ts` `deriveAppSubkey`, `src/lib/auth/app-keys.ts` | HKDF-SHA-256, info `fc:app-subkey:v1:<purpose>` (`pin-pepper`, `backup`) | Safe | app |
| 7 | Blind index (IBAN / account-number lookup) | `crypto.ts` `accountNumberDigest` | HMAC-SHA-256 under an HKDF subkey of the DEK | Safe | app |
| 8 | App session (PIN mode) | `src/lib/auth/session.ts` | 256-bit random token, stored as SHA-256; DEK wrapped per session with AES-256-GCM, **now** AAD-bound to the session row | Safe | app |
| 9 | Auth.js session (OAuth mode) | `src/lib/auth/oauth-config.ts` (next-auth 5 β, jose 6) | JWE `dir` + A256CBC-HS512, key from HKDF(AUTH_SECRET) | Safe (symmetric) | app config, library |
| 10 | OAuth ID tokens | Google, Microsoft Entra, GitHub | RS256 / ES256, verified once at sign-in | Breakable by Shor in theory. Signatures, not secrecy: a future forgery cannot replay a past sign-in, so no harvest-now exposure | provider |
| 11 | Inbound TLS | Vercel edge (hosted) / none (local loopback) | Vercel offers X25519MLKEM768 by default; `vercel.com` verified | Hybrid PQ key exchange; certificates still ECDSA/RSA | provider |
| 12 | Outbound TLS | Node.js 24.15.0, OpenSSL 3.5.5 | Offers X25519MLKEM768 first, falls back to X25519 | Hybrid PQ where the server supports it (see the provider matrix) | runtime + provider |
| 13 | Database transport (Turso / libSQL) | `src/db/client.ts`, `src/db/url.ts` | TLS via libSQL client. **Now** `http:` refused except loopback | Depends on Turso's TLS (see D) | provider |
| 14 | Backups | `/api/backup`, `src/lib/backup/snapshot.ts` | **Was** plaintext SQLite, no MAC. **Now** `.fcbk`: AES-256-GCM, per-file HKDF key, header as AAD | Safe | app |
| 15 | Cron authentication | `src/lib/cron/auth.ts` | Bearer secret, constant-time SHA-256 compare; **now** ≥ 32 chars | Safe | app |
| 16 | Bank-link state | `src/lib/security/link-state.ts` | **Was** guessable reference. **Now** 256-bit random, bound to an httpOnly cookie holding its SHA-256 | Safe | app |
| 17 | Third-party crypto dependencies | `node:crypto` (OpenSSL 3.5), jose 6, next-auth 5 | No userland cipher implementations | OpenSSL 3.5 already ships ML-KEM / ML-DSA / SLH-DSA for when they are needed | runtime |

Out of scope by design: the LLM providers see prompts in TLS only (row 12);
email digests via Resend are TLS only and contain no account numbers.

### Standards consulted

| Standard | Status (2026-12) | Relevance here |
|---|---|---|
| FIPS 203 (ML-KEM) | Final, 2024-08 | Not needed: the app does no public-key key exchange of its own. Used by TLS (X25519MLKEM768). |
| FIPS 204 (ML-DSA), FIPS 205 (SLH-DSA) | Final, 2024-08 | Not needed: the app signs nothing. Trigger: any asymmetric JWT or signed export. |
| NIST IR 8547 | Final, 2026-10 | Deprecates RSA/ECC (112-bit) after 2030, disallows after 2035. Keeps AES-256, SHA-256/384, HMAC, HKDF. Our symmetric choices comply. |
| NIST SP 800-227 | Final | KEM guidance; relevant only if a KEM is ever added (see D). |
| RFC 10024 (X25519MLKEM768 for TLS 1.3) | Published | The hybrid group Node and Vercel negotiate. |
| RFC 9964 (ML-DSA in JOSE/COSE) | Published | The path if Auth.js or the app ever signs JWTs asymmetrically. |
| HPKE-PQ, X-Wing | IETF drafts | Watch. Would matter for public-key encryption to an offline recipient (e.g. backups for a third party), which the app does not do. |
| NCSC, BSI TR-02102 | Current | Both accept AES-256 and SHA-2 against quantum attackers and recommend hybrid key exchange, as TLS here does. |

### Provider matrix (measured)

`scripts/pq-tls-check.ts` makes two TLS 1.3 handshakes to each host: one
offering **only** X25519MLKEM768 (does the host accept it?) and one with
Node's default groups, as the app connects (which group does the host pick
when classical ones are offered too?). A host that fails both is reported as
unknown, not as classical. Run on 2026-12-06 from the dev container (Node
24.15.0, OpenSSL 3.5.5):

| Host | Used for | Hybrid PQ (accepted, and picked by default) |
|---|---|---|
| api.anthropic.com, api.openai.com, generativelanguage.googleapis.com | LLM providers | yes |
| bankaccountdata.gocardless.com | GoCardless | yes |
| auth.truelayer.com, api.truelayer.com, auth.truelayer-sandbox.com | TrueLayer | yes |
| api.resend.com | Email digest | yes |
| eodhd.com | Market data | yes |
| data-api.ecb.europa.eu, www.ecb.europa.eu | FX rates | yes |
| news.google.com | News RSS | yes |
| accounts.google.com, oauth2.googleapis.com | Google sign-in | yes |
| vercel.com | Vercel edge (stand-in for the deployment) | yes |
| api.turso.tech, app.turso.tech | Turso platform API | yes |
| login.microsoftonline.com | Microsoft Entra sign-in | **no**: hybrid-only refused (connection reset); default picks secp384r1 |
| github.com, api.github.com | GitHub sign-in | **no**: hybrid-only refused (handshake failure); default picks X25519 |

Not measured: your own Turso database host (`*.turso.io`, it is in your
private `.env.local`) and your own deployment's domain. Run
`docker compose run --rm dev pnpm tsx scripts/pq-tls-check.ts <host> …` to add
them. The result is a snapshot; re-run it before relying on it.

---

## B. Risk

| Severity | Finding | Why | Status |
|---|---|---|---|
| **Critical** | Backups were plaintext SQLite with no integrity check | A downloaded or weekly backup exposed every non-encrypted column and the PIN verifier; a modified backup restored silently | Fixed (C.4) |
| **High** | PIN verifier did not depend on APP_SECRET | A leaked DB or backup allowed offline PIN brute force, and the PIN is half of the PIN-mode KEK | Fixed (C.3) |
| **High** | Full IBAN stored in plaintext in `accounts.name` by CSV import | Defeated the encryption of the same IBAN next to it | Fixed for new imports; existing rows need the opt-in script (D) |
| **High** | Bank-link state was guessable and not bound to the browser | Login CSRF / account mix-up on the provider callback | Fixed (classical-hardening change) |
| **Medium** | Harvest-now-decrypt-later on outbound TLS to Entra and GitHub | Classical-only key exchange; only sign-in traffic, no financial data | Provider-dependent (D) |
| **Medium** | Ciphertext not bound to its column, no version tag | A value could be moved between columns; no migration path for a future algorithm | Fixed for columns and session wraps (C.1). Two values of the same column and user can still be swapped between rows |
| **Medium** | Callback origin derived from request headers, http possible | Authorization code could be sent to the wrong origin or over http | Fixed (classical-hardening change) |
| **Medium** | No APP_SECRET rotation path | A suspected leak had no remedy short of losing data | Fixed (C.2, runbook below) |
| **Medium** | CSRF guard compared with `req.url`, and needed Origin/Referer on same-origin navigations | Backup download always refused under `Referrer-Policy: no-referrer`; backup, restore and chat refused in the dev container | Fixed (classical-hardening change) |
| **Low** | `CRON_SECRET` had no minimum length; remote DB over `http:` allowed; data dir world-readable; restore leaked an absolute path; installer passed APP_SECRET through `sed` argv | Classical hygiene | Fixed (classical-hardening change) |
| **Low** | OAuth ID-token signatures (RS256/ES256) | Forgeable only by a future CRQC, and only for new sign-ins | Provider-dependent |

No finding is Critical *because of* quantum computing. The quantum-specific
risk is limited to TLS sessions with hosts that do not yet offer hybrid key
exchange.

---

## C. Implementation

All primitives come from `node:crypto` (OpenSSL). No custom cipher, KDF or MAC.

### C.1 Versioned, context-bound field encryption

- `encryptField(plain, key, context)` → `v2:` + base64(iv ‖ tag ‖ ciphertext),
  AES-256-GCM, AAD `fc:field:v2:<context>`. Contexts are fixed per column
  (`FIELD.*` in `crypto.ts`); session wraps also bind the token hash.
  Ordinary fields are bound to their column, not their row: someone who can
  write the database can still swap two values of the same column and user
  (values of other users fail, their data key differs).
- A suite registry (`FIELD_SUITES`) maps the version tag to algorithm and
  sizes. A future suite gets a new tag (`v3:`) and an entry; readers dispatch
  on the tag. Base64 never contains `:`, so legacy (untagged) values are told
  apart without ambiguity.
- `decryptField` reads `v2:` and legacy values, rejects unknown versions and
  malformed input, and throws `CryptoError` with no plaintext, key or
  ciphertext in the message.
- **Lazy upgrade** (`src/lib/auth/reencrypt.ts`): a PIN user's DEK exists only
  while they are unlocked, so there is no offline bulk migration. After a PIN
  unlock, or an OAuth user's first request in a process, the user's untagged
  values in the four encrypted columns are rewritten to `v2:` with a guarded
  `UPDATE … WHERE col = old`. A value that does not decrypt is left alone and
  counted. The legacy read path stays.

### C.2 APP_SECRET subkeys and rotation

- `deriveAppSubkey(APP_SECRET, purpose)`: HKDF-SHA-256, info
  `fc:app-subkey:v1:<purpose>`, so the PIN pepper and the backup key are
  independent of each other and of the KEKs.
- Optional `APP_SECRET_PREVIOUS`. Unwrapping a DEK, verifying a PIN and
  decrypting a backup try the current secret, then the previous one. Whatever
  only the previous secret opens is re-wrapped or re-hashed under the current
  one, with guarded updates. `env.ts` refuses a previous secret equal to the
  current one. See the [rotation runbook](#rotate-app_secret).

### C.3 Peppered PIN verifier

- New verifiers: `v2:` + hex(HMAC-SHA-256(pin-pepper subkey, scrypt(PIN, salt))).
- `verifyPin` checks the legacy form and every pepper (current, previous)
  without an early exit, and reports `upgrade: true` for a legacy verifier or
  an old pepper. A successful unlock then rewrites it with
  `UPDATE … WHERE pin_hash = old`, which keeps the existing
  `replaceSessionsIfPinHash` race guard correct.

### C.4 Encrypted backups (`.fcbk`)

- Layout: `FCBK` | format 1 | suite 1 | key id (8) | salt (32) | IV (12) |
  ciphertext | GCM tag (16). The 58-byte header is the AAD.
- File key = HKDF-SHA-256(backup subkey, salt, `fc:backup:v1`): a fresh key
  per file, so IVs never repeat under one key. The key id (HKDF of the
  subkey, 8 bytes) names which APP_SECRET made the file.
- Streaming encryption for the weekly snapshot (`VACUUM INTO` a temporary
  file → encrypt → rename, mode 0600, temporaries removed). `/api/backup`
  serves `application/octet-stream` with a `.fcbk` name.
- Restore decrypts in memory and stages the plaintext only after the tag has
  verified; a tampered, truncated or foreign file returns
  `400 backup_unreadable` and writes nothing. Plain SQLite backups from
  before this change still restore. Old plaintext snapshots age out under the
  8-file retention; nothing was deleted.
- Symmetric on purpose: restoring needs APP_SECRET anyway (the encrypted
  columns inside do), and AES-256 needs no PQ replacement.

### C.5 PQ TLS: measured, not claimed

- `scripts/pq-tls-check.ts` (manual, results above): it reports whether each
  host accepts the hybrid group and which group a default connection picks,
  and keeps unreachable hosts apart as unknown.
- `src/lib/security/pq-tls.ts`, called from `src/instrumentation.ts`, logs a
  warning at startup when the runtime cannot offer X25519MLKEM768 (OpenSSL
  < 3.5). Outbound TLS is **not** forced to PQ-only: that would break
  Entra and GitHub sign-in.

### C.6 Classical hardening (separate change)

IBAN masking with a keyed digest; 256-bit bank-link state bound to an
httpOnly SameSite=Lax cookie, single-use TrueLayer finalisation; callback
origin from `NEXT_PUBLIC_SITE_URL`; `http:` database URLs refused off
loopback; data dir 0700 and DB 0600; `CRON_SECRET` ≥ 32 characters; no path
in the restore response; installer writes `.env.local` under `umask 077`;
CSRF guard fixed; `pnpm audit --prod --audit-level=high` blocks CI.

### Performance

`vitest bench` (`src/lib/crypto.bench.ts`) in the dev container:

| Operation | Time |
|---|---|
| `encryptField` (v2, with AAD) | ≈ 5.3 µs |
| legacy `encrypt` | ≈ 4.6 µs |
| Backup encryption, 50 MB in memory | ≈ 14 ms |

The scrypt-based PIN derivation (tens of ms, by design) dominates unlock; the
pepper HMAC adds microseconds.

---

## D. Remaining gaps

**Fully implemented:** C.1–C.5 and the classical items in C.6, with tests.

**Partially implemented**

- *Existing plaintext IBANs.* New imports store a masked name; an old account
  is masked when its IBAN is imported again. Accounts that are never
  re-imported keep the full IBAN in `accounts.name` until
  `scripts/mask-account-ibans.ts --apply` is run (dry run by default). It has
  **not** been run against any real database.
- *Lazy re-encryption.* Legacy ciphertext of a user who never unlocks again
  stays in the legacy format (still AES-256-GCM, just without AAD/version).
- *Rotation completion is not tracked.* Nothing records which users have
  been moved to the new APP_SECRET; the only safe signal is "every user has
  unlocked since the switch". Removing `APP_SECRET_PREVIOUS` earlier makes
  the remaining users' data unreadable.
- *Rollback.* Once this release runs, users who unlock get a `v2:` PIN
  verifier and `v2:` field values, which the previous release cannot read:
  it rejects the correct PIN and fails on those columns. Redeploying the old
  code is not a recovery; see [Rolling back](#rolling-back-this-release).
- *Row binding.* Field values are bound to their column, not their row (C.1).
- *TrueLayer PKCE.* State binding is in place; PKCE (S256) was not added
  because support on TrueLayer's auth endpoint was not confirmed.

**Provider-dependent**

- Microsoft Entra and GitHub do not offer hybrid PQ TLS (measured). Sign-in
  traffic only; nothing the app can change.
- OAuth ID tokens are RS256/ES256; PQ signatures (RFC 9964) depend on the
  identity providers.
- Web PKI certificates are ECDSA/RSA everywhere; PQ or Merkle Tree
  Certificates depend on CAs, browsers and Vercel.
- Turso database hosts and your own deployment domain are unmeasured here
  (see the provider matrix).

**Future (triggers, not tasks)**

- ML-KEM hybrid HPKE (once draft-ietf-hpke-pq is an RFC): only if the app
  ever encrypts *to* a public key, e.g. backups for an offline recipient.
- ML-DSA (FIPS 204 / RFC 9964): only if the app ever issues asymmetric
  signatures (JWTs, signed exports).
- A `v3:` field suite: only if AES-256-GCM is deprecated; the registry and
  the lazy upgrade carry it.

---

## E. Validation

Run in the dev container:

```bash
docker compose run --rm dev pnpm test
```

```bash
docker compose run --rm dev pnpm typecheck
```

```bash
docker compose run --rm dev pnpm tsx scripts/pq-tls-check.ts
```

Coverage added:

- **Official vectors** (`crypto.test.ts`): AES-256-GCM with AAD (McGrew–Viega
  test case 16), HKDF-SHA-256 (RFC 5869 TC1), HMAC-SHA-256 (RFC 4231 TC1, TC2),
  scrypt (RFC 7914, N=1024), SHA-256 ("abc").
- **Field encryption:** round trips; legacy values still decrypt; wrong
  context, wrong key, flipped IV/tag/ciphertext/prefix bits, unknown version,
  truncated and malformed input, empty input all fail with `CryptoError`.
- **Keys** (`keys.test.ts`, real test DB): pepper upgrade from legacy, lazy
  re-encryption, rotation (DEK re-wrap, PIN re-hash, refusal without
  `APP_SECRET_PREVIOUS`), and the guarded-update races. Backups made under
  the previous APP_SECRET still open (`envelope.test.ts`).
- **Sessions:** wraps bound to their row; legacy session rows still unlock.
- **Backups** (`envelope.test.ts`, `snapshot.test.ts`): round trip, tampered
  header/body, truncation, wrong APP_SECRET, plain-SQLite legacy restore.
- **Classical fixes:** link-state binding and replay, cron secret length,
  database URL scheme, IBAN masking, CSRF guard (dev-container host, no-referrer
  navigation), env checks.
- **No leaks:** `CryptoError` messages (fields, backups) contain no
  plaintext, ciphertext or key; the cron-secret warning (spied `console`)
  never prints the secret.
- **End to end** (production build in a scratch container, never the real
  database): onboarding writes a `v2:` PIN verifier and a wrapped DEK; the
  download is `.fcbk` (starts with `FCBK`, no SQLite header or schema text);
  restoring it stages a valid SQLite file; tampered header, tampered body and
  truncated copies return `backup_unreadable`; data dir 0700, files 0600.
- **Dependencies:** `pnpm audit --prod` reported no known vulnerabilities and
  now blocks CI at high.

---

## F. Final assessment

- **Post-quantum protected:** all data the app encrypts itself (symmetric,
  ~128-bit against Grover), backups, PIN verifiers, sessions; TLS to 14 of the
  17 hosts the app calls, plus Vercel and Turso's API (hybrid X25519MLKEM768,
  picked on default connections; provider and runtime controlled).
- **Classical only, provider-controlled:** TLS to Entra and GitHub;
  OAuth ID-token signatures; web certificates.
- **Not claimed:** the app does not implement ML-KEM or ML-DSA, because it has
  no public-key operation to replace. Adding them would add code without
  removing risk.
- **Readiness:** the format is versioned and the keys are rotatable, so a
  future algorithm change is a registry entry plus the existing lazy upgrade,
  not a migration project.

---

## Runbooks

### Rotate APP_SECRET

Needs your explicit go-ahead; it changes a production secret.

1. **Preflight.** Every user must already have a wrapped DEK. A user whose
   `users.wrapped_dek` is NULL still derives their key from APP_SECRET
   directly, and would lose access after the switch:

   ```sql
   SELECT count(*) FROM users WHERE wrapped_dek IS NULL;
   ```

   It must return 0. Otherwise have those users unlock once first (unlocking
   writes the wrapped DEK).
2. Back up the database and keep the **old** APP_SECRET offline.
3. Generate the new value (`openssl rand -hex 32`). Set `APP_SECRET` to it
   and `APP_SECRET_PREVIOUS` to the old one. Redeploy or restart.
4. Each user is moved on their next unlock (PIN mode) or request (OAuth mode):
   DEK re-wrapped, PIN verifier re-peppered. New backups use the new key; old
   `.fcbk` files still restore while `APP_SECRET_PREVIOUS` is set.
5. Remove `APP_SECRET_PREVIOUS` only when every user has unlocked since step 3
   (not tracked, see D) and you no longer need to restore older backups.
   Unlocking moves the live database, not backups: a `.fcbk` made before the
   switch is still encrypted under the old secret. A backup made **during**
   the rotation is encrypted under the new secret but can still hold PIN
   verifiers and wrapped keys of users who had not unlocked yet, which need
   the old secret. Keep the old secret with every backup made before the
   last user unlocked, and judge a backup by when it was made relative to
   that, not by its key id.

### Key loss and recovery

- **APP_SECRET lost:** encrypted columns, PIN-mode data keys and `.fcbk`
  backups cannot be recovered. Plaintext columns survive. Keep it offline
  (password manager, printed copy); `scripts/install-deps.sh` reminds you.
- **PIN forgotten (PIN mode):** the DEK cannot be unwrapped without it. The
  encrypted columns (bank credentials and provider references) are lost; bank
  connections must be linked again. Transactions and other plaintext data stay.
- **AUTH_SECRET lost or changed (OAuth mode):** only open sessions end; users
  sign in again. Data keys derive from APP_SECRET, not AUTH_SECRET.
- **Backup made under another APP_SECRET** (another installation, or before a
  rotation): set that secret as `APP_SECRET` while restoring and until every
  user in the backup has unlocked once. `APP_SECRET_PREVIOUS` is enough only
  for users whose `wrapped_dek` is set in the backup: a user whose
  `wrapped_dek` is NULL derives their key from the current `APP_SECRET` alone,
  and their first unlock under a different secret would wrap the wrong key,
  leaving their encrypted columns unreadable for good. Check the restored file
  with the same query as the rotation preflight before the first unlock.

### Rolling back this release

The previous release reads neither `v2:` PIN verifiers nor `v2:` field values,
and every unlock writes them. So:

1. Before deploying, take a backup with the previous release (plain SQLite) and
   keep it as the recovery point.
2. To roll back, restore that backup together with the old code. Changes made
   since then are lost.
3. Do not run the old and new releases against the same database at the same
   time.
