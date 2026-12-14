import { relations, sql } from "drizzle-orm";
import {
  type AnySQLiteColumn,
  customType,
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import {
  ALERT_ACTIONS,
  ALERT_KINDS,
  ALERT_ORIGINS,
  ALERT_SEVERITIES,
  ALERT_STATUSES,
  ANALYSIS_KINDS,
  ANALYSIS_STATUSES,
  ANALYSIS_TRIGGERS,
  BAR_SOURCES,
  CLOSE_REASONS,
  CORPORATE_ACTION_TYPES,
  DISTRIBUTIONS,
  FX_SOURCES,
  HORIZONS,
  JOB_STATUSES,
  JOURNAL_TYPES,
  JURISDICTIONS,
  LISTING_STATUSES,
  METADATA_SOURCES,
  OWNERSHIPS,
  PRICE_SOURCES,
  REC_ORIGINS,
  REC_STATUSES,
  SLEEVES,
  TIERS,
  TXN_SOURCES,
  TXN_TYPES,
  VEHICLES,
} from "../lib/investments/types";

/**
 * Ciphertext column: stores AES-256-GCM encrypted values as a base64 string.
 * Encryption/decryption happens at the application layer via lib/crypto.ts.
 * The column itself stores an opaque string — never plaintext.
 */
export const encryptedText = customType<{ data: string; driverData: string }>({
  dataType: () => "text",
  toDriver: (value) => value,
  fromDriver: (value) => value,
});

const timestamp = (name: string) =>
  integer(name, { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch() * 1000)`);

/** A person's role on a local install; see `users.role`. */
export const USER_ROLES = ["owner", "member"] as const;
export type UserRole = (typeof USER_ROLES)[number];

/** What a money account is for; see `accounts.purpose`. */
export const ACCOUNT_PURPOSES = ["spending", "emergency", "savings"] as const;
export type AccountPurpose = (typeof ACCOUNT_PURPOSES)[number];

export const users = sqliteTable(
  "users",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    // pin_hash / pin_salt are nullable so the same `users` table holds:
    //   - local-mode users  → both columns populated, no email
    //   - oauth-mode users  → both columns NULL, email populated
    // The auth code picks the path based on AUTH_MODE env, never on which
    // columns happen to be set on a given row.
    pinHash: text("pin_hash"),
    pinSalt: text("pin_salt"),
    // Still required for both modes: it seeds the per-user AES key. For PIN
    // users the key derivation also mixes the PIN; for OAuth users only the
    // salt + APP_SECRET feed it (so loss of APP_SECRET, in OAuth mode, is the
    // only thing standing between a compromised DB and plaintext).
    encryptionSalt: text("encryption_salt").notNull(),
    /**
     * The user's data key (DEK), wrapped by a key-encryption key derived from
     * the PIN (PIN mode) or APP_SECRET (OAuth mode): `v1:` + base64(iv || tag
     * || ciphertext), AES-256-GCM with associated data `fc:dek:v1:<userId>`.
     * NULL = legacy user whose data key is still the derived one; it gets
     * wrapped on the next unlock / OAuth request. See `lib/auth/keys.ts`.
     */
    wrappedDek: text("wrapped_dek"),
    // OAuth identity (populated only when AUTH_MODE=oauth and the user came
    // through Google/Microsoft/GitHub). `email` is the lookup key, but it is
    // NOT sufficient on its own: matching on email alone means anyone who can
    // get *any* supported provider to assert the victim's address inherits the
    // victim's account and all their financial data. `oauthProvider` pins the
    // row to the provider that created it, so a second provider claiming the
    // same address is rejected instead of silently linked. NULL for local/PIN
    // users and for OAuth rows created before this column existed — those are
    // stamped on their next sign-in.
    email: text("email"),
    oauthProvider: text("oauth_provider"),
    emailVerifiedAt: integer("email_verified_at", { mode: "timestamp_ms" }),
    name: text("name"),
    /**
     * `name` folded for comparing people on a local install (`personNameKey`).
     * NULL for OAuth users and guests, whose display names may repeat.
     */
    nameKey: text("name_key"),
    image: text("image"),
    language: text("language", { enum: ["es", "en"] })
      .notNull()
      .default("es"),
    currency: text("currency").notNull().default("EUR"),
    llmProvider: text("llm_provider", { enum: ["ollama", "anthropic", "openai", "google"] })
      .notNull()
      .default("ollama"),
    llmModel: text("llm_model").notNull().default("qwen2.5:14b-instruct-q4_K_M"),
    /**
     * Consent to send (redacted) data to a cloud model: when it was given and
     * the exact provider and model it was given for (as `resolveProvider`
     * resolved them). It covers that target only; another one asks again.
     * All three are set together, or all NULL.
     */
    cloudLlmConsentAt: integer("cloud_llm_consent_at", { mode: "timestamp_ms" }),
    cloudLlmConsentProvider: text("cloud_llm_consent_provider"),
    cloudLlmConsentModel: text("cloud_llm_consent_model"),
    // Home base for the Travels feature: anything spent in a different country is
    // a "trip". Inferred from the user's most frequent transaction location and
    // confirmed/edited by the user; null until set. `homeCountry` is an ISO-3166
    // alpha-2 code (e.g. "ES").
    homeCity: text("home_city"),
    homeCountry: text("home_country"),
    // Ephemeral "try it" account (OAuth mode only). Read-only: guests can browse
    // the demo but can't persist changes. Purged periodically; their session
    // cookie is session-only so it's gone when the browser closes.
    isGuest: integer("is_guest", { mode: "boolean" }).notNull().default(false),
    /**
     * Local (PIN) mode can hold several people on one install. The first one
     * is the `owner`: only they add, rename, reset or remove people, take or
     * restore the whole-database backup and wipe the install. Everyone else
     * is a `member`. At most one owner (partial unique index below). OAuth
     * users are all `member`; the role means nothing in that mode.
     */
    role: text("role", { enum: USER_ROLES }).notNull().default("member"),
    /**
     * Set when someone else chose this person's PIN (the owner adding them or
     * resetting it): the next unlock asks them to choose their own first.
     */
    mustChangePin: integer("must_change_pin", { mode: "boolean" }).notNull().default(false),
    /**
     * Opt-in to the periodic email digest of insights. Off by default — email
     * is the only feature that sends user-derived content off the box, so it's
     * strictly opt-in and only delivered when an email + RESEND_API_KEY exist.
     */
    digestEmailOptIn: integer("digest_email_opt_in", { mode: "boolean" }).notNull().default(false),
    /**
     * What the user puts toward their debts each month, in home-currency
     * cents. NULL uses the suggestion (half the monthly surplus, never below
     * the minimum payments); see `src/lib/debts/payoff.ts`.
     */
    debtPlanMonthlyCents: integer("debt_plan_monthly_cents"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
  },
  (t) => [
    uniqueIndex("users_email_idx").on(t.email),
    uniqueIndex("users_one_owner_idx").on(t.role).where(sql`${t.role} = 'owner'`),
    // Two people with one name would be indistinguishable on the lock screen.
    // Only PIN users have a key, so OAuth display names may repeat.
    uniqueIndex("users_person_name_idx").on(t.nameKey),
  ],
);

/**
 * Persistent session store. Tokens are hashed at rest (SHA-256 of the raw
 * cookie value) so DB theft alone doesn't yield a valid cookie. The
 * encryption key derived from the PIN is wrapped with an APP_SECRET-derived
 * key and stored as `wrapped_key` — unwrapping needs APP_SECRET.
 *
 * This replaces an earlier in-process Map that was wiped on every dev-server
 * HMR / restart, causing "enter correct PIN → redirected back to /lock" loops.
 */
export const sessions = sqliteTable(
  "sessions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    tokenHash: text("token_hash").notNull().unique(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    wrappedKey: text("wrapped_key").notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    lastActivityAt: integer("last_activity_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => [index("sessions_last_activity_idx").on(t.lastActivityAt)],
);

export const providerCredentials = sqliteTable(
  "provider_credentials",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: text("provider").notNull(),
    encryptedKey: encryptedText("encrypted_key").notNull(),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
  },
  (t) => [uniqueIndex("provider_credentials_user_provider_uniq").on(t.userId, t.provider)],
);

/*
 * Provider ids. Every bank source (GoCardless, TrueLayer, demo, manual, CSV)
 * stores its own id for an institution, requisition, account and transaction
 * in columns that still carry their original `gocardless_*` names. Only the
 * TypeScript property names say what they hold; renaming the columns would be
 * a destructive migration for no runtime gain.
 */
export const institutions = sqliteTable("institutions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  providerInstitutionId: text("gocardless_id").notNull().unique(),
  name: text("name").notNull(),
  logoUrl: text("logo_url"),
  country: text("country").notNull(),
  addedAt: timestamp("added_at"),
});

export const requisitions = sqliteTable(
  "requisitions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    // Owner of this bank connection. Every read/write is scoped by it so users
    // never see each other's data. Added in migration 0013; legacy rows carry
    // 0 (no real user) until the ownership backfill assigns them, so an
    // un-backfilled row is invisible to everyone (fail-safe). The database has
    // triggers (migration 0043), not this foreign key, on the tables of 0013:
    // see `UNCASCADED_PERSON_TABLES`.
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    institutionId: integer("institution_id")
      .notNull()
      .references(() => institutions.id, { onDelete: "cascade" }),
    /**
     * Bank data provider that owns this connection. Lets the app host multiple
     * providers side-by-side (real GoCardless Bank Account Data, Demo seeder
     * for previews, TrueLayer sandbox, …) on the same accounts/transactions
     * tables. Rows written before this column existed default to "gocardless".
     */
    provider: text("provider", { enum: ["gocardless", "demo", "truelayer", "manual"] })
      .notNull()
      .default("gocardless"),
    providerRequisitionId: encryptedText("gocardless_requisition_id").notNull(),
    status: text("status", {
      enum: ["created", "linked", "expired", "suspended", "revoked"],
    })
      .notNull()
      .default("created"),
    reference: text("reference").notNull(),
    link: text("link"),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }),
    createdAt: timestamp("created_at"),
  },
  (t) => [
    index("requisitions_institution_idx").on(t.institutionId),
    index("requisitions_user_idx").on(t.userId),
  ],
);

export const accounts = sqliteTable(
  "accounts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    // Owner of the account — the root anchor for per-user data scoping. See the
    // note on `requisitions.userId`.
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    requisitionId: integer("requisition_id")
      .notNull()
      .references(() => requisitions.id, { onDelete: "cascade" }),
    providerAccountId: encryptedText("gocardless_account_id").notNull(),
    ibanLast4: text("iban_last4"),
    name: text("name").notNull(),
    ownerName: text("owner_name"),
    balanceCents: integer("balance_cents", { mode: "number" }).notNull().default(0),
    currency: text("currency").notNull().default("EUR"),
    /**
     * Account category. Drives icon/grouping and lets net worth include non-bank
     * holdings. `bank` (default) for PSD2/imported accounts; the others are
     * user-entered manual accounts. Liabilities (`loan`) carry a NEGATIVE
     * `balanceCents` so the existing `SUM(balanceCents)` net-worth query stays
     * correct without special-casing.
     */
    kind: text("kind", {
      enum: ["bank", "cash", "investment", "property", "vehicle", "loan", "other"],
    })
      .notNull()
      .default("bank"),
    /** True for user-entered manual accounts (no bank sync). */
    isManual: integer("is_manual", { mode: "boolean" }).notNull().default(false),
    /**
     * What the money is for: day-to-day spending, the emergency fund or
     * savings. Only for money accounts (`bank`, `cash`); NULL reads as
     * `spending`. The advisor and the investment sizing group by it.
     */
    purpose: text("purpose", { enum: ACCOUNT_PURPOSES }),
    /** Debts (`loan`) only: yearly interest in basis points. NULL = unknown. */
    debtRateBps: integer("debt_rate_bps"),
    /** Debts (`loan`) only: the minimum monthly payment, in the account's cents. */
    debtMinPaymentCents: integer("debt_min_payment_cents"),
    lastSyncedAt: integer("last_synced_at", { mode: "timestamp_ms" }),
    /**
     * When the bank was asked for `balanceCents`, so that of two overlapping
     * syncs the later answer stays. Not `lastSyncedAt`: a sync can bring
     * transactions and no balance. NULL until a sync brings one.
     */
    balanceReadAt: integer("balance_read_at", { mode: "timestamp_ms" }),
    createdAt: timestamp("created_at"),
    /**
     * `blindIndex(IBAN or sort code + number, dataKey, "account-number")`:
     * recognises the same bank account when it is linked again under a new
     * consent, without storing the number. NULL for accounts linked before
     * this column existed; those are matched by asking the user.
     */
    ibanHash: text("iban_hash"),
    /**
     * Set when a re-link adopted this account: rows booked on or before this
     * instant were stored under the previous consent, whose transaction ids
     * may differ from the new one's. Also set when the user imports a file or
     * adds a transaction to a bank-linked account (`expectBankCopies`). The
     * pipeline matches such rows by (booking day, amount) instead of by id, so
     * the overlap is not doubled.
     */
    relinkedThrough: integer("relinked_through", { mode: "timestamp_ms" }),
  },
  (t) => [
    index("accounts_requisition_idx").on(t.requisitionId),
    index("accounts_user_idx").on(t.userId),
  ],
);

/**
 * A bank account from a new consent that might be one the user already has
 * (same bank, but nothing proves it is the same account). It waits here,
 * neither linked nor synced, until the user says "continue account X" or
 * "it's a new account". See `src/lib/accounts/link.ts`.
 */
export const accountLinkChoices = sqliteTable(
  "account_link_choices",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The new consent the account arrived with. */
    requisitionId: integer("requisition_id")
      .notNull()
      .references(() => requisitions.id, { onDelete: "cascade" }),
    /** Encrypted JSON of the provider account (`LinkedAccount` in link.ts). */
    payload: encryptedText("payload").notNull(),
    createdAt: timestamp("created_at"),
  },
  (t) => [index("account_link_choices_user_idx").on(t.userId)],
);

/**
 * Daily snapshot of each account's balance so net worth can be charted over
 * time — the live `accounts.balanceCents` is only "now". Written at most once
 * per account per UTC day by `snapshotBalances` after a sync or a manual
 * balance edit. See `src/lib/accounts/history.ts`.
 */
export const balanceHistory = sqliteTable(
  "balance_history",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    balanceCents: integer("balance_cents", { mode: "number" }).notNull(),
    currency: text("currency").notNull().default("EUR"),
    capturedAt: integer("captured_at", { mode: "timestamp_ms" })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
  },
  (t) => [
    index("balance_history_user_captured_idx").on(t.userId, t.capturedAt),
    index("balance_history_account_idx").on(t.accountId),
  ],
);

/**
 * The yearly interest a money account (`bank`, `cash`) earns, as a history:
 * each row holds from its day until the next row, so changing the rate never
 * rewrites what was estimated before. A NULL rate means the account stopped
 * earning that day. One row per account per UTC day; a second change that day
 * replaces it. Interest is only estimated from this, never added to a balance.
 * See `src/lib/interest/`.
 */
export const accountInterestRates = sqliteTable(
  "account_interest_rates",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    /** Yearly rate (AER) in basis points; NULL from this day on = no interest. */
    rateBps: integer("rate_bps"),
    /** The curated bank entry it came from (`src/lib/interest/catalog.ts`); NULL = typed. */
    catalogKey: text("catalog_key"),
    /** Start of the UTC day the rate holds from. */
    effectiveFrom: integer("effective_from", { mode: "timestamp_ms" }).notNull(),
    createdAt: timestamp("created_at"),
  },
  (t) => [
    index("account_interest_rates_user_idx").on(t.userId),
    uniqueIndex("account_interest_rates_account_day_uniq").on(t.accountId, t.effectiveFrom),
  ],
);

export const categories = sqliteTable("categories", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  slug: text("slug").notNull().unique(),
  nameEs: text("name_es").notNull(),
  nameEn: text("name_en").notNull(),
  icon: text("icon").notNull(),
  color: text("color").notNull(),
  parentId: integer("parent_id"),
  isSystem: integer("is_system", { mode: "boolean" }).notNull().default(true),
  /**
   * @deprecated Budgets are per-user — see the `budgets` table. This column is
   * kept only so existing data can be migrated out (migration 0013); it is no
   * longer read or written. The category taxonomy itself is shared across all
   * users, so a per-user value can't live here.
   */
  budgetMonthlyCents: integer("budget_monthly_cents", { mode: "number" }),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at"),
});

/**
 * Per-user monthly budget for a (shared) category. Split out of
 * `categories.budgetMonthlyCents` in migration 0013 because the category
 * taxonomy is shared across users while a budget is private. At most one row
 * per (user, category).
 */
export const budgets = sqliteTable(
  "budgets",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    categoryId: integer("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "cascade" }),
    monthlyCents: integer("monthly_cents", { mode: "number" }).notNull(),
    /** What the amount was typed in: the home currency then, which may have changed since. */
    currency: text("currency").notNull().default("EUR"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
  },
  (t) => [uniqueIndex("budgets_user_cat_uniq").on(t.userId, t.categoryId)],
);

/**
 * One row per CSV/XLS file the user imports. Lets users see what they uploaded
 * and delete a specific batch if they imported something wrong.
 */
export const importBatches = sqliteTable(
  "import_batches",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    /** Owner of the import. Scopes the import-history list per user. */
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Original filename, or null when data was pasted directly. */
    filename: text("filename"),
    rowsParsed: integer("rows_parsed").notNull().default(0),
    rowsInserted: integer("rows_inserted").notNull().default(0),
    rowsDuplicate: integer("rows_duplicate").notNull().default(0),
    createdAt: timestamp("created_at"),
    /**
     * "running" from creation until the ingest finalizes, then "complete". A
     * batch still "running" well after it started was interrupted: its rows are
     * whole and categorized, it can be undone, and re-importing the same file
     * adds only the missing rows. Rows from before this column read "complete".
     */
    status: text("status", { enum: ["running", "complete"] })
      .notNull()
      .default("complete"),
    /**
     * The account the user chose for the whole file. NULL when the importer
     * picked the accounts itself (and for batches from before this column).
     */
    accountId: integer("account_id").references(() => accounts.id, { onDelete: "set null" }),
    /**
     * With a chosen account, what the import did to its balance, so undoing it
     * reverses exactly that: "add" moved it by the rows inserted, "set" put the
     * file's own figure there (`balanceDeltaCents` is how far that moved it),
     * "keep" left it alone.
     */
    balanceMode: text("balance_mode", { enum: ["add", "set", "keep"] }),
    balanceDeltaCents: integer("balance_delta_cents", { mode: "number" }),
    /**
     * When that effect landed, as a count shared by every batch: an "add" when
     * its rows start going in, a "set" when it finalizes. Undo goes by it, not
     * by `id`: two imports into one account can finish in the other order.
     */
    balanceAppliedSeq: integer("balance_applied_seq", { mode: "number" }),
  },
  (t) => [index("import_batches_user_created_idx").on(t.userId, t.createdAt)],
);

/**
 * CSV column mappings the LLM worked out, remembered per user by the file's
 * header row: the next export from the same bank is parsed with the stored
 * mapping, without a model call. `spec` is the mapping as JSON (column
 * indices, formats and the model's one-line note — no row data).
 */
export const importMappings = sqliteTable(
  "import_mappings",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** sha256 of the normalized header row (see `headerKey`). */
    headerHash: text("header_hash").notNull(),
    spec: text("spec").notNull(),
    /** "provider · model" that inferred the mapping, for display. */
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
  },
  (t) => [uniqueIndex("import_mappings_user_header_uniq").on(t.userId, t.headerHash)],
);

export const transactions = sqliteTable(
  "transactions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    // Denormalized owner (== accounts.userId of `accountId`). Denormalized so the
    // many transaction queries filter with a single `eq(transactions.userId, …)`
    // instead of joining through accounts everywhere. Kept in sync on insert.
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accountId: integer("account_id")
      .notNull()
      .references(() => accounts.id, { onDelete: "cascade" }),
    /**
     * The transaction's identity within its account: the provider's id for
     * bank rows, a content hash (+ occurrence ordinal) for imports. Unique per
     * ACCOUNT, not globally — see `transactions_account_external_uniq`. A
     * global constraint made one user's import collide with another's.
     */
    externalId: text("gocardless_transaction_id").notNull(),
    /** Which import batch this came from. Null for bank-synced transactions. */
    importBatchId: integer("import_batch_id").references(() => importBatches.id, {
      onDelete: "set null",
    }),
    bookingDate: integer("booking_date", { mode: "timestamp_ms" }).notNull(),
    valueDate: integer("value_date", { mode: "timestamp_ms" }),
    amountCents: integer("amount_cents", { mode: "number" }).notNull(),
    currency: text("currency").notNull().default("EUR"),
    merchantName: text("merchant_name"),
    rawDescription: text("raw_description").notNull(),
    categoryId: integer("category_id").references(() => categories.id, { onDelete: "set null" }),
    subcategory: text("subcategory"),
    confidence: integer("confidence", { mode: "number" }),
    /**
     * How the category was set: a rule (built-in, learned or AI-learned), a
     * well-known-merchant keyword, the LLM, or the user's own pick ("user" is
     * never overwritten by an automatic pass). NULL when uncategorized, or for
     * rows categorized before this column whose confidence carried no marker.
     * Replaces reading provenance from sentinel confidences (100 / 95 / 1).
     */
    categorySource: text("category_source", { enum: ["rule", "keyword", "llm", "user"] }),
    isRecurring: integer("is_recurring", { mode: "boolean" }).notNull().default(false),
    needsReview: integer("needs_review", { mode: "boolean" }).notNull().default(false),
    notes: text("notes"),
    /**
     * When set, this row is one leg of a detected internal transfer between two
     * of the user's OWN accounts (e.g. checking → savings). Both legs share the
     * same id. Transfer legs are excluded from income/expense/budget/forecast
     * math — moving money between your own pockets is neither earning nor
     * spending — but still count toward account balances and net worth. Null =
     * an ordinary transaction. See `src/lib/transfers/detect.ts`.
     */
    transferGroupId: text("transfer_group_id"),
    /**
     * True when the user manually set or cleared the transfer link on this row.
     * The auto-detector never touches manual rows, so a "these two ARE a
     * transfer" (groupId set) or "this is NOT a transfer" (groupId null,
     * manual true) decision survives re-detection. Manual override always wins.
     */
    transferManual: integer("transfer_manual", { mode: "boolean" }).notNull().default(false),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
  },
  (t) => [
    uniqueIndex("transactions_account_external_uniq").on(t.accountId, t.externalId),
    index("transactions_account_date_idx").on(t.accountId, t.bookingDate),
    index("transactions_category_idx").on(t.categoryId),
    index("transactions_needs_review_idx").on(t.needsReview),
    index("transactions_user_date_idx").on(t.userId, t.bookingDate),
    index("transactions_transfer_group_idx").on(t.transferGroupId),
    index("transactions_user_review_idx").on(t.userId, t.needsReview),
  ],
);

export const categoryRules = sqliteTable(
  "category_rules",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    /**
     * Owner of a user-created rule. NULL = a built-in/seeded rule shared by all
     * users; set = this user's personal rule, learned when they manually
     * re-categorised a merchant. User rules are scoped per user and rank ABOVE
     * the shared defaults (lower `priority`), so a personal correction always
     * wins over a generic guess. See `src/lib/categorize/rules.ts`.
     */
    userId: integer("user_id").references(() => users.id, { onDelete: "cascade" }),
    /** "ai": learned from a confident LLM answer, so the merchant skips the LLM next time. */
    createdBy: text("created_by", { enum: ["system", "user", "ai"] })
      .notNull()
      .default("system"),
    matchPattern: text("match_pattern").notNull(),
    matchType: text("match_type", {
      enum: ["contains", "regex", "merchant_exact"],
    }).notNull(),
    categoryId: integer("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "cascade" }),
    priority: integer("priority").notNull().default(100),
    createdAt: timestamp("created_at"),
  },
  (t) => [
    index("category_rules_priority_idx").on(t.priority),
    index("category_rules_user_idx").on(t.userId),
  ],
);

export const recurringSubscriptions = sqliteTable(
  "recurring_subscriptions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    merchantName: text("merchant_name").notNull(),
    averageAmountCents: integer("average_amount_cents", { mode: "number" }).notNull(),
    frequencyDays: integer("frequency_days").notNull(),
    lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" }).notNull(),
    categoryId: integer("category_id").references(() => categories.id, { onDelete: "set null" }),
    /**
     * Effective state the app reads: `user_status` when the user set one,
     * otherwise what detection concluded.
     */
    isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
    createdAt: timestamp("created_at"),
    /**
     * The detector's grouping key — direction + normalized merchant
     * (`-netflix`, `+acme payroll`). Identifies the series across detection
     * runs, so a re-run updates the row (same id) instead of replacing it.
     * NULL only for rows from before this column, until the next run.
     */
    seriesKey: text("series_key"),
    /**
     * What the user said with the pause/resume toggle ("active" | "inactive");
     * NULL when they never touched it. Detection never writes it, and never
     * deletes a row that has it.
     */
    userStatus: text("user_status", { enum: ["active", "inactive"] }),
    /**
     * Upper-case ISO 4217 code of `average_amount_cents`: detection averages
     * one currency's charges per series (see `detect.ts`) and stores which.
     * NULL means the unit is unknown, so the amount can't be shown as money or
     * added up: a row from before this column, or one kept for the user's
     * pause/resume whose charges were all deleted. Another run may not fix it.
     */
    currency: text("currency"),
  },
  (t) => [uniqueIndex("recurring_subscriptions_user_series_uniq").on(t.userId, t.seriesKey)],
);

/**
 * Persisted city label for a detected travel ("trip").
 *
 * Trips themselves are NOT stored — they're recomputed on every load from the
 * user's foreign-currency transactions (see `src/lib/travels/detect.ts`). The
 * only thing worth persisting is the city, because transactions carry no city
 * data: it is either guessed by the LLM (`source = "ai"`, cached so we don't
 * re-call the model on every render) or typed by the user (`source = "user"`,
 * which always wins over an AI guess).
 *
 * Keyed by `tripKey` = `${currency}:${startEpochDay}` — stable as long as the
 * trip's earliest transaction doesn't change.
 */
export const travelCityLabels = sqliteTable(
  "travel_city_labels",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tripKey: text("trip_key").notNull(),
    city: text("city").notNull(),
    source: text("source", { enum: ["ai", "user"] }).notNull(),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
  },
  // A trip key is only unique within a user — two users can each have a
  // "USD:20100" trip.
  (t) => [uniqueIndex("travel_city_labels_user_trip_uniq").on(t.userId, t.tripKey)],
);

/**
 * Cache mapping a city name (as it appears in a transaction description) to an
 * ISO-3166 country code. Many descriptions carry only a city ("Compra …, Roma,
 * Tarjeta") with no country code, so the Travels "sync" pass resolves those
 * cities once — via the LLM — and caches the answer here to avoid re-querying.
 *
 * `countryCode` is null when the value isn't a real place (e.g. "Itunes.com")
 * so we remember "tried, not a location" and don't ask again. `cityKey` is the
 * normalized (lowercased, trimmed) lookup key.
 */
export const cityCountries = sqliteTable("city_countries", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  cityKey: text("city_key").notNull().unique(),
  /** Original-cased city for display, when resolved. */
  cityLabel: text("city_label"),
  countryCode: text("country_code"),
  /**
   * First-level subdivision used to detect domestic trips: for Spain this is the
   * autonomous community (e.g. "Madrid", "Galicia", "País Vasco"). Null for
   * places outside the home country (where the country alone separates trips) or
   * when unknown.
   */
  region: text("region"),
  source: text("source", { enum: ["ai", "manual"] }).notNull(),
  createdAt: timestamp("created_at"),
  updatedAt: timestamp("updated_at"),
});

/**
 * Savings goals. Progress is tracked manually — the user bumps `saved_cents`
 * themselves (or from the advisor suggestion). No auto-link to accounts yet;
 * that can be wired in a later phase.
 */
export const goals = sqliteTable(
  "goals",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    emoji: text("emoji").notNull().default("🎯"),
    targetCents: integer("target_cents", { mode: "number" }).notNull(),
    savedCents: integer("saved_cents", { mode: "number" }).notNull().default(0),
    /** Of both amounts: the home currency when the goal was made. Never changes. */
    currency: text("currency").notNull().default("EUR"),
    /** Optional soft deadline shown as a countdown. */
    deadline: integer("deadline", { mode: "timestamp_ms" }),
    /** Optional link to a category — e.g. "reduce Dining spend toward this goal". */
    categoryId: integer("category_id").references(() => categories.id, { onDelete: "set null" }),
    notes: text("notes"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
  },
  (t) => [index("goals_user_idx").on(t.userId)],
);

/**
 * Persisted insights generated by the rule engine (Phase 7h).
 *
 * The rule engine writes one row per unique (kind + optional entityId) per
 * refresh cycle. Rows are idempotent — re-running the engine does NOT insert
 * duplicates. Users can dismiss individual insights; dismissed rows are kept
 * for 30 days then pruned.
 */
export const insights = sqliteTable(
  "insights",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind", {
      enum: [
        "overspend",
        "needs_review",
        "unusual_tx",
        "recurring_increase",
        "low_balance",
        "on_track",
        "goal_near",
      ],
    }).notNull(),
    /** Dismissal timestamp; null = not yet dismissed. */
    dismissedAt: integer("dismissed_at", { mode: "timestamp_ms" }),
    /** Optional reference: category id, account id, goal id, etc. */
    entityId: integer("entity_id"),
    /** Short headline (pre-rendered in the user's stored language). */
    title: text("title").notNull(),
    /** One-paragraph body. */
    body: text("body").notNull(),
    actionLabel: text("action_label").notNull(),
    actionHref: text("action_href").notNull(),
    severity: text("severity", { enum: ["info", "warning", "positive"] })
      .notNull()
      .default("info"),
    createdAt: timestamp("created_at"),
  },
  (t) => [
    index("insights_kind_entity_idx").on(t.kind, t.entityId),
    index("insights_dismissed_idx").on(t.dismissedAt),
    index("insights_user_idx").on(t.userId),
  ],
);

/**
 * Insights the user dismissed, by the key each rule computes (for example
 * `overspend:<categoryId>:<YYYY-MM>`). Insights themselves are not stored:
 * they are computed on read, minus the keys dismissed in the last 30 days.
 * A key that changes (a new month, a new price) is a new insight and shows.
 * The `insights` table above is no longer written.
 */
export const insightDismissals = sqliteTable(
  "insight_dismissals",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    insightKey: text("insight_key").notNull(),
    dismissedAt: timestamp("dismissed_at"),
  },
  (t) => [uniqueIndex("insight_dismissals_user_key_uniq").on(t.userId, t.insightKey)],
);

/**
 * Investor profile — answers to the questionnaire on /opportunities. The AI
 * Coach reads this as context to personalize the framing of educational
 * planning content (NOT to recommend specific instruments — see the system
 * prompt), and Investments (/investments) maps it to the highlighted risk
 * tier. At most one row per user; we upsert by `userId`.
 *
 * Storing free-text fields would invite the user to paste sensitive details;
 * we constrain everything to enums to keep the surface narrow.
 */
export const investorProfiles = sqliteTable("investor_profiles", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  ageRange: text("age_range", {
    enum: ["under_25", "25_34", "35_44", "45_54", "55_64", "65_plus"],
  }).notNull(),
  /** Years until the user expects to need this money. */
  horizon: text("horizon", {
    enum: ["under_1y", "1_3y", "3_7y", "7_15y", "over_15y"],
  }).notNull(),
  /** Self-rated reaction to a 20% drawdown. */
  riskTolerance: text("risk_tolerance", {
    enum: ["sell_all", "sell_some", "hold", "buy_more"],
  }).notNull(),
  /** Months of expenses currently held in liquid emergency funds. */
  emergencyFundMonths: text("emergency_fund_months", {
    enum: ["none", "under_3", "3_6", "over_6"],
  }).notNull(),
  dependents: text("dependents", { enum: ["none", "1_2", "3_plus"] }).notNull(),
  primaryGoal: text("primary_goal", {
    enum: ["emergency_fund", "house", "retirement", "education", "freedom", "other"],
  }).notNull(),
  /** User's own free-text note shown back to them, never sent to LLM. */
  note: text("note"),
  createdAt: timestamp("created_at"),
  updatedAt: timestamp("updated_at"),
});

export type Insight = typeof insights.$inferSelect;

export const goalsRelations = relations(goals, ({ one }) => ({
  category: one(categories, { fields: [goals.categoryId], references: [categories.id] }),
}));

export const budgetsRelations = relations(budgets, ({ one }) => ({
  category: one(categories, { fields: [budgets.categoryId], references: [categories.id] }),
}));

export type Budget = typeof budgets.$inferSelect;
export type NewBudget = typeof budgets.$inferInsert;

export type Goal = typeof goals.$inferSelect;
export type NewGoal = typeof goals.$inferInsert;

export const advisorConversations = sqliteTable(
  "advisor_conversations",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull().default(""),
    summary: text("summary").notNull().default(""),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
  },
  (t) => [index("advisor_conversations_user_updated_idx").on(t.userId, t.updatedAt)],
);

export const advisorMessages = sqliteTable(
  "advisor_messages",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    conversationId: integer("conversation_id")
      .notNull()
      .references(() => advisorConversations.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["system", "user", "assistant"] }).notNull(),
    content: text("content").notNull(),
    tokenCount: integer("token_count").notNull().default(0),
    providerUsed: text("provider_used"),
    createdAt: timestamp("created_at"),
  },
  (t) => [index("advisor_messages_conversation_idx").on(t.conversationId)],
);

export const auditLog = sqliteTable(
  "audit_log",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    action: text("action").notNull(),
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    metadataJson: text("metadata_json").notNull().default("{}"),
    createdAt: timestamp("created_at"),
  },
  (t) => [index("audit_log_created_idx").on(t.createdAt)],
);

export const institutionsRelations = relations(institutions, ({ many }) => ({
  requisitions: many(requisitions),
}));

export const requisitionsRelations = relations(requisitions, ({ one, many }) => ({
  institution: one(institutions, {
    fields: [requisitions.institutionId],
    references: [institutions.id],
  }),
  accounts: many(accounts),
}));

export const accountsRelations = relations(accounts, ({ one, many }) => ({
  requisition: one(requisitions, {
    fields: [accounts.requisitionId],
    references: [requisitions.id],
  }),
  transactions: many(transactions),
}));

export const transactionsRelations = relations(transactions, ({ one }) => ({
  account: one(accounts, { fields: [transactions.accountId], references: [accounts.id] }),
  category: one(categories, { fields: [transactions.categoryId], references: [categories.id] }),
}));

export const categoriesRelations = relations(categories, ({ many, one }) => ({
  transactions: many(transactions),
  rules: many(categoryRules),
  parent: one(categories, {
    fields: [categories.parentId],
    references: [categories.id],
    relationName: "category_parent",
  }),
  children: many(categories, { relationName: "category_parent" }),
}));

export const advisorConversationsRelations = relations(advisorConversations, ({ many }) => ({
  messages: many(advisorMessages),
}));

export const advisorMessagesRelations = relations(advisorMessages, ({ one }) => ({
  conversation: one(advisorConversations, {
    fields: [advisorMessages.conversationId],
    references: [advisorConversations.id],
  }),
}));

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Account = typeof accounts.$inferSelect;
export type Transaction = typeof transactions.$inferSelect;
export type NewTransaction = typeof transactions.$inferInsert;
export type Category = typeof categories.$inferSelect;
export type AdvisorConversation = typeof advisorConversations.$inferSelect;
export type AdvisorMessage = typeof advisorMessages.$inferSelect;

// ─── Investments (Tools → /investments) ──────────────────────────────────────
//
// Shared market cache — no user column, kept on wipe like `city_countries`:
//   invest_securities, invest_listings, invest_price_bars,
//   invest_corporate_actions, invest_fx_rates, invest_news.
// Everything else is per user and cascades when the user is deleted.
//
// Representation rules:
//   - money: integer cents, with a `currency` column beside it;
//   - units: integer `units_e8` (1 unit = UNITS_SCALE = 1e8), so holdings sum
//     exactly and a full sell leaves exactly zero;
//   - prices and FX rates: `real` (observations, not balances), in the quote
//     currency's major units with the listing's `price_scale` already applied;
//   - weights: integer basis points (10_000 = 100%);
//   - exchange-local trading days: "YYYY-MM-DD" text.
// Holdings are never stored: lots are derived from invest_transactions (FIFO).

/**
 * One row per security — one ISIN when it has one. The places it trades are
 * rows in `invest_listings`. Seed rows come from lib/investments/universe.ts;
 * `ai` and `user` rows stay unconfirmed until the user confirms the metadata.
 */
export const investSecurities = sqliteTable(
  "invest_securities",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    /** ISO 6166, checksum-validated in code. Null for indices, FX pairs and unknowns. */
    isin: text("isin"),
    name: text("name").notNull(),
    vehicle: text("vehicle", { enum: VEHICLES }).notNull(),
    /** ISO 3166-1 alpha-2 country of domicile (IE, LU, US…). */
    domicile: text("domicile"),
    /** Null = unknown, which keeps an ETF out of recommendations. */
    isUcits: integer("is_ucits", { mode: "boolean" }),
    distribution: text("distribution", { enum: DISTRIBUTIONS }),
    /** Total expense ratio in bps; null when not curated. */
    terBps: integer("ter_bps"),
    /** ISO 4217 currency the share class hedges to; null = unhedged. */
    hedgedTo: text("hedged_to"),
    /** Index or underlying, for display ("FTSE All-World", "Gold spot"). */
    tracks: text("tracks"),
    /** What the holding gives exposure to (eq_global, bond_eur_gov, gold…). */
    exposureKey: text("exposure_key"),
    /** Sleeve the security fills by default. */
    sleeve: text("sleeve", { enum: SLEEVES }),
    /** Leveraged, inverse or short product: never recommended. */
    leveraged: integer("leveraged", { mode: "boolean" }).notNull().default(false),
    /** Approximate fund size in millions of EUR, for the baseline's liquidity tie-break. */
    fundSizeMEur: integer("fund_size_m_eur"),
    /** Approximate look-through currency weights in bps with an `asOf` date. */
    ccyExposureJson: text("ccy_exposure_json"),
    metadataSource: text("metadata_source", { enum: METADATA_SOURCES }).notNull(),
    /** When the user confirmed AI- or user-supplied metadata; null = unconfirmed. */
    confirmedAt: integer("confirmed_at", { mode: "timestamp_ms" }),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
  },
  // SQLite allows many NULLs in a unique index, so this is "unique when present".
  (t) => [uniqueIndex("invest_securities_isin_uniq").on(t.isin)],
);

/**
 * One row per tradable symbol in the provider's `CODE.EXCHANGE` form
 * (VWCE.XETRA, ASML.AS, AAPL.US). Data proxies (indices, US-domiciled ETFs,
 * FX pairs) are listings with `investable = false`: used for stats only.
 */
export const investListings = sqliteTable(
  "invest_listings",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    /** Uppercase, regex-checked in lib/investments/symbols.ts before any insert. */
    symbol: text("symbol").notNull().unique(),
    securityId: integer("security_id")
      .notNull()
      .references(() => investSecurities.id, { onDelete: "cascade" }),
    /** Provider exchange code (XETRA, AS, PA, MC, LSE, US, FOREX, INDX…). */
    exchange: text("exchange").notNull(),
    /** ISO 4217 currency of stored prices (a GBX listing stores GBP, scale 0.01). */
    quoteCurrency: text("quote_currency").notNull(),
    /** Multiplier from provider prices to `quote_currency` major units, applied on ingest. */
    priceScale: real("price_scale").notNull().default(1),
    /** IANA timezone of the exchange: exchange-local days and session snapping. */
    timezone: text("timezone").notNull(),
    /** Search terms for this security's news query (fund or company name). */
    newsQuery: text("news_query"),
    investable: integer("investable", { mode: "boolean" }).notNull().default(true),
    status: text("status", { enum: LISTING_STATUSES }).notNull().default("candidate"),
    /** Why the listing is invalid or still a candidate (provider 404, no ISIN…). */
    statusReason: text("status_reason"),
    /** Trades on an EU regulated market (Spain: 2-month vs 1-year loss rule); null = unknown. */
    euRegulated: integer("eu_regulated", { mode: "boolean" }),
    lastPrice: real("last_price"),
    /** Provider timestamp of `last_price` (delayed quote or last close). */
    lastPriceAt: integer("last_price_at", { mode: "timestamp_ms" }),
    previousClose: real("previous_close"),
    /** First exchange-local day the provider has a bar for. */
    firstBarDay: text("first_bar_day"),
    quoteFetchedAt: integer("quote_fetched_at", { mode: "timestamp_ms" }),
    historyFetchedAt: integer("history_fetched_at", { mode: "timestamp_ms" }),
    actionsFetchedAt: integer("actions_fetched_at", { mode: "timestamp_ms" }),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
  },
  (t) => [index("invest_listings_security_idx").on(t.securityId)],
);

/**
 * Daily bars, raw as traded (not split- or dividend-adjusted): valuation uses
 * `close` directly, and adjusted series are computed in code from these plus
 * `invest_corporate_actions`, so they never go stale.
 */
export const investPriceBars = sqliteTable(
  "invest_price_bars",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    listingId: integer("listing_id")
      .notNull()
      .references(() => investListings.id, { onDelete: "cascade" }),
    /** Exchange-local trading day, "YYYY-MM-DD". */
    day: text("day").notNull(),
    open: real("open"),
    high: real("high"),
    low: real("low"),
    close: real("close").notNull(),
    volume: integer("volume"),
    source: text("source", { enum: BAR_SOURCES }).notNull().default("provider"),
    /** Impossible or unconfirmed bar: kept for audit, skipped by stats and triggers. */
    badBar: integer("bad_bar", { mode: "boolean" }).notNull().default(false),
    fetchedAt: timestamp("fetched_at"),
  },
  (t) => [uniqueIndex("invest_price_bars_listing_day_uniq").on(t.listingId, t.day)],
);

/** Splits and cash dividends per listing, unadjusted as announced. */
export const investCorporateActions = sqliteTable(
  "invest_corporate_actions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    listingId: integer("listing_id")
      .notNull()
      .references(() => investListings.id, { onDelete: "cascade" }),
    type: text("type", { enum: CORPORATE_ACTION_TYPES }).notNull(),
    /** Exchange-local ex-date, "YYYY-MM-DD". */
    exDate: text("ex_date").notNull(),
    /** Split "4/1" → numerator 4 (new units), denominator 1 (old units). */
    splitNumerator: real("split_numerator"),
    splitDenominator: real("split_denominator"),
    /** Dividend per unit as paid at the time (not adjusted for later splits). */
    amountPerUnit: real("amount_per_unit"),
    currency: text("currency"),
    /** Exchange-local payment day, when the provider gives one. */
    payDate: text("pay_date"),
    source: text("source", { enum: BAR_SOURCES }).notNull().default("provider"),
    fetchedAt: timestamp("fetched_at"),
  },
  (t) => [uniqueIndex("invest_corporate_actions_uniq").on(t.listingId, t.type, t.exDate)],
);

/**
 * Daily FX reference rates: `rate` units of `quote` per one `base`. The ECB
 * publishes EUR-based rates only, so crosses (USD→GBP) are computed in code.
 */
export const investFxRates = sqliteTable(
  "invest_fx_rates",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    base: text("base").notNull(),
    quote: text("quote").notNull(),
    /** Publication day, "YYYY-MM-DD" (no weekends or TARGET holidays). */
    day: text("day").notNull(),
    rate: real("rate").notNull(),
    source: text("source", { enum: FX_SOURCES }).notNull().default("ecb"),
    fetchedAt: timestamp("fetched_at"),
  },
  (t) => [uniqueIndex("invest_fx_rates_pair_day_uniq").on(t.base, t.quote, t.day)],
);

/**
 * Macro series for the analysis' market picture: euro AAA yields and €STR
 * from the ECB, US yields, breakeven inflation and credit spreads from FRED.
 * Public data only; one row per series and observation day (monthly series
 * use the month's first day).
 */
export const investMacroPoints = sqliteTable(
  "invest_macro_points",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    /** Series id from `macro/series.ts` ("ea_aaa_10y", "us_hy_oas"…). */
    series: text("series").notNull(),
    day: text("day").notNull(),
    /** In percent, as the source publishes it (3.2 = 3.2%). */
    value: real("value").notNull(),
    fetchedAt: timestamp("fetched_at"),
  },
  (t) => [uniqueIndex("invest_macro_points_series_day_uniq").on(t.series, t.day)],
);

/**
 * Company fundamentals derived from public filings (SEC EDGAR for US
 * issuers), one row per security and source, replaced on each refresh.
 */
export const investFundamentals = sqliteTable(
  "invest_fundamentals",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    securityId: integer("security_id")
      .notNull()
      .references(() => investSecurities.id, { onDelete: "cascade" }),
    source: text("source").notNull(),
    /** End of the latest reporting period the metrics use, "YYYY-MM-DD". */
    asOf: text("as_of"),
    /** `Fundamentals` from `fundamentals/types.ts`, as JSON. */
    metricsJson: text("metrics_json").notNull(),
    fetchedAt: timestamp("fetched_at"),
  },
  (t) => [uniqueIndex("invest_fundamentals_security_source_uniq").on(t.securityId, t.source)],
);

/**
 * Headlines from the news feeds. Titles are stripped of markup and control
 * characters before insert and rendered as text only. Pruned after 90 days.
 */
export const investNews = sqliteTable(
  "invest_news",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    /** Security the item was fetched for; null = general market news. */
    securityId: integer("security_id").references(() => investSecurities.id, {
      onDelete: "cascade",
    }),
    /** https only, checked before insert. */
    url: text("url").notNull(),
    title: text("title").notNull(),
    publisher: text("publisher"),
    publishedAt: integer("published_at", { mode: "timestamp_ms" }).notNull(),
    /** Feed id the item came from (gnews-market-en, ecb-press…). */
    feed: text("feed").notNull(),
    language: text("language"),
    fetchedAt: timestamp("fetched_at"),
  },
  (t) => [
    uniqueIndex("invest_news_url_uniq").on(t.url),
    index("invest_news_published_idx").on(t.publishedAt),
    index("invest_news_security_published_idx").on(t.securityId, t.publishedAt),
  ],
);

/**
 * Scheduler state, one row per job ("prices", "history", "news", "backup",
 * "review:<userId>", "analysis:<userId>"). A conditional UPDATE on the lease
 * columns makes sure two processes on one DB file never run the same job.
 */
export const investJobs = sqliteTable("invest_jobs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  key: text("key").notNull().unique(),
  /** Set for per-user jobs so they go when the user does. */
  userId: integer("user_id").references(() => users.id, { onDelete: "cascade" }),
  leaseOwner: text("lease_owner"),
  leaseUntil: integer("lease_until", { mode: "timestamp_ms" }),
  lastRunAt: integer("last_run_at", { mode: "timestamp_ms" }),
  lastSuccessAt: integer("last_success_at", { mode: "timestamp_ms" }),
  lastStatus: text("last_status", { enum: JOB_STATUSES }),
  /** Redacted (no API keys) and capped before it is stored. */
  lastError: text("last_error"),
  /** Consecutive failures, for exponential backoff (capped at 6 h). */
  failures: integer("failures").notNull().default(0),
  nextRunAt: integer("next_run_at", { mode: "timestamp_ms" }),
  updatedAt: timestamp("updated_at"),
});

/**
 * Per-user Investments settings, at most one row per user. Nullable numbers
 * mean "use the default in code", so defaults can change without a migration.
 */
export const investSettings = sqliteTable("invest_settings", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  userId: integer("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  jurisdiction: text("jurisdiction", { enum: JURISDICTIONS }).notNull().default("ES"),
  /** Overrides the tier the investor profile suggests. */
  preferredTier: text("preferred_tier", { enum: TIERS }),
  emergencyMonthsOverride: integer("emergency_months_override"),
  /** Share of deployable cash to invest, in bps. */
  maxDeployBps: integer("max_deploy_bps"),
  /** Share of the monthly surplus suggested as a contribution, in bps. */
  monthlyContributionBps: integer("monthly_contribution_bps"),
  /**
   * Monthly spending and income the user typed, for when the transactions
   * can't give them (a new account) or get them wrong. Cents in
   * `moneyOverridesCurrency`; ignored once the home currency is another.
   */
  monthlyExpenseOverrideCents: integer("monthly_expense_override_cents"),
  monthlyIncomeOverrideCents: integer("monthly_income_override_cents"),
  /**
   * Fixed amounts to invest now and each month, instead of `maxDeployBps` and
   * `monthlyContributionBps` (kept for switching back). Same currency rule.
   */
  deployFixedCents: integer("deploy_fixed_cents"),
  monthlyContributionFixedCents: integer("monthly_contribution_fixed_cents"),
  moneyOverridesCurrency: text("money_overrides_currency"),
  allowSells: integer("allow_sells", { mode: "boolean" }).notNull().default(false),
  autoAnalysis: integer("auto_analysis", { mode: "boolean" }).notNull().default(true),
  autoReview: integer("auto_review", { mode: "boolean" }).notNull().default(true),
  /** Capital market assumption overrides per sleeve; null = defaults in cma.ts. */
  cmaJson: text("cma_json"),
  inflationBps: integer("inflation_bps"),
  disclaimerAckAt: integer("disclaimer_ack_at", { mode: "timestamp_ms" }),
  createdAt: timestamp("created_at"),
  updatedAt: timestamp("updated_at"),
});

/** The user's brokers and their order rules. Defaults: whole units, no minimum. */
export const investBrokers = sqliteTable(
  "invest_brokers",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    fractional: integer("fractional", { mode: "boolean" }).notNull().default(false),
    minOrderCents: integer("min_order_cents").notNull().default(0),
    currency: text("currency").notNull().default("EUR"),
    /** Brokers with transactions are archived, never deleted. */
    archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
  },
  (t) => [
    index("invest_brokers_user_idx").on(t.userId),
    uniqueIndex("invest_brokers_user_name_uniq").on(t.userId, t.name),
  ],
);

/**
 * One analysis or review run. Hashes and inputs are kept so a recommendation
 * can always be traced back to what the model was shown.
 */
export const investAnalyses = sqliteTable(
  "invest_analyses",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ANALYSIS_KINDS }).notNull(),
    trigger: text("trigger", { enum: ANALYSIS_TRIGGERS }).notNull(),
    status: text("status", { enum: ANALYSIS_STATUSES }).notNull().default("running"),
    /** Refusal code or guard state when skipped (cloud_consent_required, build_emergency_fund_first…). */
    skipReason: text("skip_reason"),
    /** Null when the run used the rules-based baseline only. */
    provider: text("provider"),
    model: text("model"),
    modelDigest: text("model_digest"),
    promptHash: text("prompt_hash"),
    inputsHash: text("inputs_hash"),
    inputsJson: text("inputs_json"),
    baselineJson: text("baseline_json"),
    outputJson: text("output_json"),
    /** Repairs used, clamps applied, rejected symbols. */
    validationJson: text("validation_json"),
    repairs: integer("repairs").notNull().default(0),
    /** Model calls, tokens and estimated cost, in total and per stage; null when no model was called. */
    usageJson: text("usage_json"),
    startedAt: timestamp("started_at"),
    finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
  },
  (t) => [index("invest_analyses_user_started_idx").on(t.userId, t.startedAt)],
);

/** One row per tier × listing of an analysis. Never deleted: it is the advisor's memory. */
export const investRecommendations = sqliteTable(
  "invest_recommendations",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    analysisId: integer("analysis_id")
      .notNull()
      .references(() => investAnalyses.id, { onDelete: "cascade" }),
    tier: text("tier", { enum: TIERS }).notNull(),
    listingId: integer("listing_id")
      .notNull()
      .references(() => investListings.id),
    origin: text("origin", { enum: REC_ORIGINS }).notNull(),
    /** Baseline listing this one replaced in the LLM refinement ("changed vs baseline"). */
    replacesListingId: integer("replaces_listing_id").references(() => investListings.id),
    sleeve: text("sleeve", { enum: SLEEVES }).notNull(),
    weightBps: integer("weight_bps").notNull(),
    targetCents: integer("target_cents").notNull(),
    /** Positive = buy, negative = sell, in `currency` cents. */
    orderCents: integer("order_cents").notNull().default(0),
    orderUnitsE8: integer("order_units_e8").notNull().default(0),
    currency: text("currency").notNull(),
    horizon: text("horizon", { enum: HORIZONS }),
    /** Model prose in the user's language; null for baseline rows (templated on render). */
    rationale: text("rationale"),
    keyStatsJson: text("key_stats_json"),
    sourcesJson: text("sources_json"),
    /** Snapshot for out-of-sample tracking since the recommendation. */
    priceAtRec: real("price_at_rec"),
    fxAtRec: real("fx_at_rec"),
    status: text("status", { enum: REC_STATUSES }).notNull().default("active"),
    statusAt: integer("status_at", { mode: "timestamp_ms" }),
    createdAt: timestamp("created_at"),
  },
  (t) => [
    index("invest_recommendations_user_status_idx").on(t.userId, t.status),
    index("invest_recommendations_analysis_idx").on(t.analysisId),
  ],
);

/**
 * Alerts about a holding or a sleeve, with the stats, base rates and sources
 * behind them. `dedupe_key` stops the same condition from alerting twice.
 */
export const investAlerts = sqliteTable(
  "invest_alerts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Null for portfolio-level alerts (sleeve drift). */
    securityId: integer("security_id").references(() => investSecurities.id),
    sleeve: text("sleeve", { enum: SLEEVES }),
    /** Review run that produced it; null for rules-only alerts. */
    analysisId: integer("analysis_id").references(() => investAnalyses.id, {
      onDelete: "set null",
    }),
    origin: text("origin", { enum: ALERT_ORIGINS }).notNull(),
    kind: text("kind", { enum: ALERT_KINDS }).notNull(),
    action: text("action", { enum: ALERT_ACTIONS }).notNull(),
    severity: text("severity", { enum: ALERT_SEVERITIES }).notNull().default("info"),
    triggersJson: text("triggers_json").notNull().default("[]"),
    statsJson: text("stats_json"),
    baseRatesJson: text("base_rates_json"),
    /** Model prose; null for rules alerts (templated and translated on render). */
    rationale: text("rationale"),
    /** "What would change my mind", from the review. */
    counterpoint: text("counterpoint"),
    sourcesJson: text("sources_json"),
    dedupeKey: text("dedupe_key").notNull(),
    status: text("status", { enum: ALERT_STATUSES }).notNull().default("open"),
    statusAt: integer("status_at", { mode: "timestamp_ms" }),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
  },
  (t) => [
    uniqueIndex("invest_alerts_user_dedupe_uniq").on(t.userId, t.dedupeKey),
    index("invest_alerts_user_status_idx").on(t.userId, t.status),
  ],
);

/**
 * The ledger — the source of truth for holdings. Lots, P/L and positions are
 * derived from these rows on read (FIFO per security and ownership), so editing
 * an old buy recomputes every later sell.
 */
export const investTransactions = sqliteTable(
  "invest_transactions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type", { enum: TXN_TYPES }).notNull(),
    /** Required for every type except broker-level fees. */
    listingId: integer("listing_id").references(() => investListings.id),
    /** UTC instant; for a dividend, the payment date. */
    executedAt: integer("executed_at", { mode: "timestamp_ms" }).notNull(),
    /** IANA timezone the user entered the time in. */
    tz: text("tz").notNull(),
    /** Instant the user typed, when `executed_at` was snapped to a session open. */
    requestedAt: integer("requested_at", { mode: "timestamp_ms" }),
    /** Units × 1e8; zero for fees, and informational for dividends. */
    unitsE8: integer("units_e8").notNull().default(0),
    /** Price per unit as executed (raw, unadjusted), in `price_currency` major units. */
    price: real("price"),
    priceCurrency: text("price_currency"),
    priceSource: text("price_source", { enum: PRICE_SOURCES }),
    /** `currency` per one unit of `price_currency` at `executed_at`. */
    fxToHome: real("fx_to_home"),
    /** Gross amount before fees, in `currency` cents (buy cost or sell proceeds, gross dividend). */
    grossCents: integer("gross_cents").notNull(),
    feesCents: integer("fees_cents").notNull().default(0),
    /** Tax withheld at source on a dividend. */
    withholdingCents: integer("withholding_cents").notNull().default(0),
    /** Home currency the cents columns are in, at the time of recording. */
    currency: text("currency").notNull(),
    brokerId: integer("broker_id").references(() => investBrokers.id, { onDelete: "set null" }),
    ownership: text("ownership", { enum: OWNERSHIPS }).notNull().default("sole"),
    source: text("source", { enum: TXN_SOURCES }).notNull().default("manual"),
    /** Broker reference from an import, for de-duplication. */
    externalId: text("external_id"),
    recommendationId: integer("recommendation_id").references(() => investRecommendations.id, {
      onDelete: "set null",
    }),
    alertId: integer("alert_id").references(() => investAlerts.id, { onDelete: "set null" }),
    closeReason: text("close_reason", { enum: CLOSE_REASONS }),
    /** The other half of a transfer_out / transfer_in pair. */
    linkedTransactionId: integer("linked_transaction_id").references(
      (): AnySQLiteColumn => investTransactions.id,
      { onDelete: "set null" },
    ),
    /** The user's own note; never sent to an LLM. */
    notes: text("notes"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at"),
  },
  (t) => [
    index("invest_transactions_user_executed_idx").on(t.userId, t.executedAt),
    index("invest_transactions_listing_idx").on(t.listingId),
    uniqueIndex("invest_transactions_user_external_uniq").on(t.userId, t.externalId),
  ],
);

/**
 * Append-only memory: what was recommended, reconfirmed, accepted, dismissed,
 * recorded and alerted, and when. Rows are never updated or deleted (except
 * when the user is deleted); referenced rows going away only nulls the link.
 */
export const investJournal = sqliteTable(
  "invest_journal",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type", { enum: JOURNAL_TYPES }).notNull(),
    analysisId: integer("analysis_id").references(() => investAnalyses.id, {
      onDelete: "set null",
    }),
    recommendationId: integer("recommendation_id").references(() => investRecommendations.id, {
      onDelete: "set null",
    }),
    alertId: integer("alert_id").references(() => investAlerts.id, { onDelete: "set null" }),
    transactionId: integer("transaction_id").references(() => investTransactions.id, {
      onDelete: "set null",
    }),
    securityId: integer("security_id").references(() => investSecurities.id, {
      onDelete: "set null",
    }),
    payloadJson: text("payload_json").notNull().default("{}"),
    createdAt: timestamp("created_at"),
  },
  (t) => [
    index("invest_journal_user_created_idx").on(t.userId, t.createdAt),
    index("invest_journal_user_security_idx").on(t.userId, t.securityId),
  ],
);

export type InvestSecurity = typeof investSecurities.$inferSelect;
export type NewInvestSecurity = typeof investSecurities.$inferInsert;
export type InvestListing = typeof investListings.$inferSelect;
export type NewInvestListing = typeof investListings.$inferInsert;
export type InvestPriceBar = typeof investPriceBars.$inferSelect;
export type InvestCorporateAction = typeof investCorporateActions.$inferSelect;
export type InvestFxRate = typeof investFxRates.$inferSelect;
export type InvestNewsItem = typeof investNews.$inferSelect;
export type InvestSettingsRow = typeof investSettings.$inferSelect;
export type InvestBroker = typeof investBrokers.$inferSelect;
export type InvestTransaction = typeof investTransactions.$inferSelect;
export type NewInvestTransaction = typeof investTransactions.$inferInsert;
export type InvestAnalysis = typeof investAnalyses.$inferSelect;
export type InvestRecommendation = typeof investRecommendations.$inferSelect;
export type InvestAlert = typeof investAlerts.$inferSelect;
export type InvestJournalEntry = typeof investJournal.$inferSelect;
