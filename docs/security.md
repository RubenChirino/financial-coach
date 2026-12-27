# Security & threat model

> Architectural context for everything below is in
> [`../ARCHITECTURE.md` §7](../ARCHITECTURE.md#7-security-architecture). This
> document is the threat model itself.

## Goals

1. **Local-first.** Financial data never leaves the user's machine without
   explicit consent.
2. **Encrypted at rest.** Anyone with read access to the database file alone
   cannot recover bank tokens or API keys without the user's PIN (local mode) or
   `APP_SECRET` (hosted mode).
3. **Minimized LLM exposure.** The coach gets rounded aggregates, never
   transaction rows. Features that need the text of a transaction or a file send
   only that part, with identifiers masked but not people's names
   ([what a model receives](#what-a-model-receives)).
4. **Read-only bank access.** The app cannot initiate payments even if
   compromised.
5. **Per-user isolation.** One user can never read or mutate another user's
   data through the app, and the isolation fails *closed*. In local mode this
   holds between the people sharing an install, with the limits under
   [People on one install](#people-on-one-install).

## Trust boundaries

The app makes three kinds of outbound call by default, all server-side, plus
some that only the features using them make (the email digest, and the
Investments tool's market data and news):

| Destination          | What crosses the boundary                                         |
| -------------------- | ----------------------------------------------------------------- |
| Database             | Full data, but secrets are AES-256-GCM ciphertext (file or Turso) |
| Bank-data provider   | OAuth handshake + read-only AIS requests (no payment scopes)      |
| LLM provider         | Depends on the feature ([what a model receives](#what-a-model-receives)): rounded aggregates for the coach, some masked transaction text for others. The chat snapshot has no transaction rows; it includes bank and cash money by purpose, each debt's amount, rate and minimum payment (never its name), the payoff plan's summary and the app's investment sizing, all in whole units. With Investments on, the chat snapshot also carries what you hold and your tier's plan: symbols, names, sleeves, weights, gains and the invested value in whole units, never brokers, notes or units. The Investments analysis and reviews send instrument statistics, rounded amounts, enum-only memory lines and headline titles. Within the analysis, the market brief and the research on instruments carry public data only; the explanation of a plan adds the rounded amounts, profile enums and holdings as percentages; the check of that explanation sees its sentences and the facts they cite. |
| Email (Resend, opt-in) | Only when `RESEND_API_KEY` **and** a per-user `digest_email_opt_in` are set: already-redacted, pre-localized insight summaries — never raw rows or PII |
| Market data (EODHD, Investments) | Only with an `EODHD_API_KEY`: the ticker symbols of instruments you hold or search for, up to three symbols per analysis that the model proposes (checked with a search before anything is stored), and the key itself. Never amounts. The symbols polled from your IP tell EODHD what you hold. |
| ECB (amounts in a currency other than your home one, anywhere in the app; Investments) | Currency codes, to fetch the daily reference rates. Nothing about you. |
| Macro data (ECB, FRED; Investments analysis) | Fixed series ids (euro AAA yields and €STR from the ECB, no key; US yields, breakeven inflation and credit spreads from FRED with the user's `FRED_API_KEY`). Nothing about you. |
| SEC EDGAR (Investments analysis) | Only with `SEC_USER_AGENT`: that User-Agent (the name and contact you chose to give the SEC) and requests for the fixed list of curated US stocks, identical for every user. Never your holdings or amounts. |
| News (Google News search, ECB press RSS; Investments) | Fixed search terms: market topics, and the names of the curated stocks the rules put forward as candidates, identical for every user. Never your holdings, amounts or profile. |

The browser talks only to the app server. The CSP `connect-src` is `'self'`
(plus the local Ollama port in local mode), so a hypothetical XSS payload has no
exfiltration channel.

### What a model receives

Text that comes from your bank or a file is masked before it goes into a prompt,
for local and cloud models alike: IBANs, card numbers, emails, phone numbers,
DNI/NIE, postal codes and long digit runs. **People's names are not masked**, so
the description of a transfer can carry one.

| Feature | What is sent |
|---|---|
| Coach | The snapshot described above, with the names of your top merchants and subscriptions, plus the recent conversation. Your messages and your goals' names go as you typed them. |
| Categorizing | For each merchant that rules and keywords don't recognise, one of its transactions: merchant name, description (up to 200 characters), exact amount and currency. |
| Import format detection | The first 25 non-blank lines of the file, masked: dates, amounts, descriptions and anything above the header, such as the account holder's name. Only when the app can't read the format itself or you ask for AI detection. |
| Travels | A trip's merchant names (or descriptions, without a name), country and currency; place names from your payments and your home country. |
| Invoice reading | The masked text of a PDF, or an image or scanned PDF as it is, with nothing masked. |
| Investments | As described above. The holdings review also sends the symbol, name, days held, gain or loss and weight of the holdings with warning signs. |

## Threat model

| Threat | Mitigation |
|---|---|
| Attacker with filesystem read on the SQLite file | Secret columns AES-256-GCM encrypted under a random per-user data key, wrapped by a key derived from PIN + `APP_SECRET` + per-user salt via scrypt (N=2^16). The file alone yields ciphertext only. |
| Weak / guessed PIN | scrypt KDF makes brute force expensive; the stored PIN verifier is peppered with an `APP_SECRET` subkey (`v2:` HMAC over the scrypt output), so the database or a backup alone can't be used to guess the PIN offline; encryption *also* requires `APP_SECRET` (in `.env`, outside the DB); PIN-unlock attempts are rate-limited with exponential backoff. |
| Ciphertext moved between columns, users or sessions by someone who can write the database | Column values are stored as `v2:` + AES-256-GCM with the column name as associated data (session keys: the token hash too), so a value copied to another column, another user (different data key) or another session fails to decrypt instead of being misread. Not covered: two values of the same column and user can still be swapped between rows. Legacy untagged values are still read and are re-encrypted the next time their owner unlocks. |
| "Harvest now, decrypt later" (recorded traffic or stolen files decrypted by a future quantum computer) | Everything the app encrypts itself is symmetric (AES-256-GCM, HKDF/HMAC-SHA256, scrypt): Grover's algorithm leaves ~128-bit security, which NIST, NCSC and BSI accept. The exposure is TLS key exchange, which Node.js 24 (OpenSSL 3.5) and Vercel run as hybrid X25519MLKEM768 when the other side supports it; `scripts/pq-tls-check.ts` reports which hosts do. Details: [pqc-readiness.md](pqc-readiness.md). |
| Online PIN brute force | In-process backoff limiter: free retries for typos, escalating lockouts (5s → 15s → 30s → 60s → 5min) on top of scrypt's ~100ms cost. With several people, each has their own bucket and the install has a shared one that one person's success never clears, so guessing at every person doesn't multiply the tries. Confirming your PIN before something destructive has its own bucket. |
| One person on a local install reading another's data | Every query is scoped to the signed-in person, as between hosted users; their PIN is checked against their own row; only the owner manages people, backups and the wipe, and the role is read from the database on each call. Limits are [below](#people-on-one-install). |
| Shoulder surfing / left machine unlocked | 15-minute inactivity timeout; PIN required to unlock; session token stored hashed. |
| Stolen session cookie (local) | Cookie holds a random token; the DB stores only its SHA-256 hash; the wrapped encryption key needs `APP_SECRET` to unwrap; rotating `APP_SECRET` invalidates all sessions. |
| Stolen session JWT (hosted) | 24h max lifetime with 6h sliding refresh (vs. the 30-day Auth.js default) — short because the session reads bank data. |
| Cross-user data access (hosted) | Every user-owned table has a `user_id`; every query is scoped to the session's user; the client never supplies a user id. New `user_id` columns default to `0` (no real user) so un-backfilled rows are invisible to everyone — **fail-closed**. |
| Read-only "try it" guest writing data | Guest sessions are flagged; write paths call `assertWritable()` and reject guests; guest accounts are ephemeral (session cookie) and purged after 24h. |
| CSRF on cookie-authenticated endpoints | Server Actions are CSRF-protected by Next.js. Plain `/api/*` handlers (backup-restore, chat) call `guardCsrf()` to pin `Origin`/`Referer`/`Sec-Fetch-Site` to same-origin before any write. |
| XSS / injected script | Strict per-request CSP: `script-src` uses a nonce + `'strict-dynamic'` (no `'unsafe-inline'`); `connect-src 'self'` blocks exfiltration; `frame-ancestors 'none'`, `object-src 'none'`, locked-down `Permissions-Policy`. |
| Prompt injection from a transaction description | Redaction strips IBANs, cards, emails, phones, DNI/NIE, postal codes, and long digit runs, but a hostile description can still reach the model when categorizing or detecting an import's format. Code checks those answers: a category outside the app's list becomes "other", and an import mapping only says where the columns are and how to read them, which code applies row by row. The worst case is a wrong category or mapping. The coach gets redacted merchant names and rounded aggregates, never rows. |
| Runaway/abusive LLM spend | Cloud models are gated behind explicit consent, checked first; then a per-user chat rate limit (20 turns/min). Both run before the message is read or saved and before any model call. |
| LAN adversary | Server binds to `127.0.0.1`; `HOST=0.0.0.0` emits a conspicuous startup warning. |
| Hostile cloud LLM provider | Explicit consent (local mode) for one provider and model, asked again when either changes and revocable in Settings; each feature sends only [what it needs](#what-a-model-receives); consent timestamp recorded. |
| Supply-chain attack on dependencies | Biome + typecheck + `pnpm audit` + CodeQL + Dependabot in CI; lockfile committed. |
| Credentials in git | `gitleaks` in pre-commit hook and CI; `.env*` and `data/` in `.gitignore`; PR template requires confirmation. |
| Payment initiation abuse | Only PSD2 AIS scopes requested (`balances details transactions`); never PIS. Applies to GoCardless and TrueLayer alike. |
| Stored provider credentials (TrueLayer / GoCardless keys) | Encrypted AES-256-GCM in `provider_credentials` with the per-user key; never written to `.env` or logs. |
| Unauthorized trigger of scheduled jobs | `/api/cron/*` require an `Authorization: Bearer <CRON_SECRET>` match; with no `CRON_SECRET` set they return `503` — closed by default. The jobs make no bank-API calls (no per-user key handling headlessly). |
| Server-side request forgery or exfiltration through market-data fetches | One fetch helper for the Investments tool: a fixed host allowlist (`eodhd.com`, `data-api.ecb.europa.eu`, `www.ecb.europa.eu`, `news.google.com`, `api.stlouisfed.org`, `data.sec.gov`, `www.sec.gov`), https only, manual redirects re-checked against the allowlist (at most 3), a 5 MB response cap and a timeout. Symbols must match `CODE.EXCHANGE` and are URL-encoded. |
| Market data API key leaking | The EODHD key travels only in the `api_token` query parameter and the FRED key only in `api_key`; both are read from the environment and redacted from every error message and log line. |
| Prompt injection through news headlines | Only titles reach the model, stripped of control characters and HTML, capped, inside a block labelled untrusted data. The model cites a headline by an opaque id (`N7`) that code resolves to a stored https link. It sets no weight: its opinion on an instrument is clamped, needs at least one fact the app holds, is the median of three answers, and enters the optimizer as a small capped view, weaker than the price and company data. Symbols, weights, bands, caps and amounts are decided in code, so a headline can at most nudge an opinion. |
| Model output reaching links, numbers or markup | The model cites statistics, filings, market readings and headlines by id; the UI shows only values code computed and links it stored (https only, `rel="noopener noreferrer"`). Its text is rendered as plain text. A sentence with a number and no valid citation is dropped, and with a cloud model a second, independent call checks every sentence against the facts it cites: what fails is rewritten once, checked again, and dropped if it still fails. If that check can't run, the plan is shown without an explanation. The market brief gets a check in code instead: each statement needs at least one real fact or headline, shown beside it, and is dropped if it has a figure those don't have. |
| Model-proposed instruments entering a plan | A proposed symbol must match `CODE.EXCHANGE` and come back from the provider's search exactly; indices, currencies and leveraged products are dropped. It is stored as a `candidate` that the buyability rules block until the user checks the ISIN (checksum validated) and, for funds, ticks UCITS. At most three per analysis; a rejected one stays known and isn't proposed again. |
| Prompt injection through the advisor's memory | Memory lines are built from journal enums, a date and a symbol; free text (notes, reasons, payload strings) never reaches the prompt, and unknown enum values are dropped. |
| The chat recommending instruments | The no-instruments rule stays; the one exception is the instruments in the snapshot's `investments` block (what you hold and your plan). Anything else is sent to `/investments`, where code checks every pick. |
| Eval sending data to a cloud model | `pnpm eval:invest` uses an in-memory database and synthetic scenarios only; it loads `.env` (or the file `DOTENV_CONFIG_PATH` names) for the model settings, and the database client is replaced by the in-memory one, so `DATABASE_URL` is never opened. |
| Silent prompt truncation on a local model | Investments calls ask Ollama for a fixed context window (`num_ctx`, `INVEST_LLM_NUM_CTX`) with `truncate: false, shift: false`, and a prompt estimated above 80% of it is refused before the call, so the system rules can't be cut from the front. |
| Runaway LLM spend from the Investments analysis | Each stage has its own hourly window per user, sized for four runs: the brief (4 operations of 3 calls), research (20 of 3), explanations (12 of 3) and checks (12 of 2). Past about $1.75 of estimated spend, a run asks each remaining research question once instead of three times (only where the model's price is known). Research is reused within a day when its inputs haven't changed. Tokens and estimated cost are stored with each run and shown in the app. Cloud providers need the same one-time consent as the chat. |
| Runaway LLM spend from holding reviews | `invest-review` allows 12 operations (batches of up to ten holdings) per user per hour, with one repair each. A hold stands for a week unless a new or more severe signal appears, and a severe signal with a rules alert waits for the next regular review instead of retrying an unreachable model. The scheduler never calls a cloud model the user hasn't consented to. |
| Background jobs running twice or piling up | The in-process scheduler starts only on a long-lived Node.js server (never on Vercel, in `next build` or in tests), keeps one instance per process across hot reloads, takes a lease per job in `invest_jobs` so two servers on one database never run the same job, and backs off up to 6 h after failures. Stored job errors are redacted (no API keys) and capped. |
| Holdings leaking through notifications | Investment alerts appear only in the app (Alerts tab and bell). The email digest drops every `invest_*` insight, so holdings never reach Resend. |
| Backups leaking the database | Weekly `VACUUM INTO` copies go to `data/backups/` (gitignored, created `0700`, files `0600`), next to the database; the newest eight are kept. Nothing is uploaded. A hosted (Turso) database has no local file and is not copied. Backups (weekly and downloaded) are encrypted `.fcbk` files: AES-256-GCM under a per-file key from an `APP_SECRET` subkey, with the header authenticated; a restore writes nothing until the tag verifies. Restoring needs the same `APP_SECRET`. Plaintext `.db` backups from before this remain restorable. |
| Holdings disclosed to the market data provider | Accepted and disclosed: per-symbol requests reveal which instruments you track, tied to your IP. Amounts, units and transaction notes never leave the machine. The tool is off in hosted mode unless `INVEST_ENABLED=on`. |
| Email digest leaking financial data | Doubly gated: per-user `digest_email_opt_in` (off by default) **and** a configured `RESEND_API_KEY`. Only redacted, pre-localized insight summaries are sent — never raw transactions or PII. Disabled entirely in local mode. |

## Hosted-mode tradeoff (read this before deploying)

In OAuth/hosted mode there is no user-held PIN, so the at-rest key derives from
`APP_SECRET` + per-user salt alone (with an `oauth::` domain-separation prefix).
The consequence: **a full server compromise — database *and* `APP_SECRET`
together — can decrypt hosted users' data.** PIN/local mode is strictly stronger
because the PIN (which the server never stores in plaintext) is also required.

This is an accepted, documented tradeoff for the "share an instance with family"
use case. If your threat model includes a full host compromise, run local mode.

## People on one install

A local install can hold up to eight people, each with their own PIN and data
key. The separation between them is enforced by the app, not by cryptography:

- Only bank tokens, provider keys and provider references are encrypted with
  a person's data key. Amounts, descriptions, goals, chats and holdings are
  plaintext in the database file, so anyone who can read that file (the
  computer's user account) reads everyone's money.
- The owner's backup (download and weekly copies) holds everyone's data, and a
  restore replaces everyone's.
- The owner can reach a member's profile by resetting their PIN. The member
  notices: their own PIN stops working and their bank connections are gone.
  Nobody can reset the owner's PIN.
- A PIN reset loses the id of the member's bank consents along with their data
  key, so the app stops using them but can't withdraw them at the provider.
  They end on their own date, or when the member ends them from their bank.
- Only one person is signed in per browser at a time; switching person ends the
  session and reloads the page.
- An install that has had several people must never run an older version of
  the app, which assumes one person: it unlocks only the first and would show
  or wipe everyone's data.

This fits a household sharing one computer. People who don't trust each other,
or the computer's owner, should each run their own install.

## Non-goals

- Protection against a compromised OS user account reading process memory.
- Protection if the user runs the app on hardware they do not control.
- Protection against a malicious or compromised bank-data API response (we trust
  the vendor for the data path; we audit what we persist).
- Protection of hosted-mode data against an attacker holding both the database
  and `APP_SECRET` (see the tradeoff above).

## Reporting

See [`../SECURITY.md`](../SECURITY.md).
