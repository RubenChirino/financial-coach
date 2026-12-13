/**
 * Enums and constants for the Investments tool (Tools → /investments).
 *
 * Client-safe: the DB schema, server code and client components all import
 * this file, so it must not import anything (no drizzle, no server-only).
 * Adding a value is a code change only — SQLite text columns carry no CHECK
 * constraint — but renaming or removing one needs a data migration.
 */

/** Fixed-point scale of `units_e8` columns: 1 unit = 100_000_000. */
export const UNITS_SCALE = 100_000_000;

/** Basis points in 100%. Weights and percentages are stored in bps. */
export const BPS = 10_000;

/** Most transactions one "assign a broker" request may change. */
export const MAX_BULK_ASSIGN = 5_000;

export const TIERS = ["conservative", "moderate", "aggressive"] as const;
export type Tier = (typeof TIERS)[number];

/** Mutually exclusive portfolio sleeves; a tier's targets sum to 10_000 bps. */
export const SLEEVES = ["core_equity", "satellite", "fixed_income", "real_assets", "cash"] as const;
export type Sleeve = (typeof SLEEVES)[number];

export const VEHICLES = [
  "etf",
  "etc",
  /** A metal held directly (Revolut's XAU, XAG…), priced per troy ounce at spot. */
  "commodity",
  "stock",
  "index_fund",
  "money_market_fund",
  "fx_cash",
  "index",
] as const;
export type Vehicle = (typeof VEHICLES)[number];

export const DISTRIBUTIONS = ["acc", "dist"] as const;
export type Distribution = (typeof DISTRIBUTIONS)[number];

/** Who supplied a security's metadata. Wipe keeps `seed` rows only. */
export const METADATA_SOURCES = ["seed", "ai", "user"] as const;
export type MetadataSource = (typeof METADATA_SOURCES)[number];

export const LISTING_STATUSES = ["active", "candidate", "invalid"] as const;
export type ListingStatus = (typeof LISTING_STATUSES)[number];

export const BAR_SOURCES = ["provider", "manual"] as const;
export type BarSource = (typeof BAR_SOURCES)[number];

export const CORPORATE_ACTION_TYPES = ["split", "dividend"] as const;
export type CorporateActionType = (typeof CORPORATE_ACTION_TYPES)[number];

export const FX_SOURCES = ["ecb", "manual"] as const;
export type FxSource = (typeof FX_SOURCES)[number];

export const TXN_TYPES = ["buy", "sell", "dividend", "fee", "transfer_in", "transfer_out"] as const;
export type TxnType = (typeof TXN_TYPES)[number];

/** Spain matches lots per (security, ownership): joint holdings are a separate queue. */
export const OWNERSHIPS = ["sole", "joint"] as const;
export type Ownership = (typeof OWNERSHIPS)[number];

export const TXN_SOURCES = ["manual", "recommendation", "import"] as const;
export type TxnSource = (typeof TXN_SOURCES)[number];

/**
 * Where a transaction's price came from: typed by the user, an intraday bar,
 * a daily bar (open of the next session when the instant was out of hours),
 * or a manually entered bar.
 */
export const PRICE_SOURCES = ["user", "intraday", "daily", "manual_bar"] as const;
export type PriceSource = (typeof PRICE_SOURCES)[number];

export const CLOSE_REASONS = [
  "manual",
  "alert",
  "rebalance",
  "take_profit",
  "need_cash",
  "other",
] as const;
export type CloseReason = (typeof CLOSE_REASONS)[number];

/** Tax module selector. `other` gets plain FIFO with no jurisdiction rules. */
export const JURISDICTIONS = ["ES", "other"] as const;
export type Jurisdiction = (typeof JURISDICTIONS)[number];

export const ANALYSIS_KINDS = ["full", "rebalance", "review"] as const;
export type AnalysisKind = (typeof ANALYSIS_KINDS)[number];

export const ANALYSIS_TRIGGERS = [
  "manual",
  "schedule",
  "first_run",
  "market_event",
  "severe_trigger",
] as const;
export type AnalysisTrigger = (typeof ANALYSIS_TRIGGERS)[number];

export const ANALYSIS_STATUSES = ["running", "ok", "skipped", "failed"] as const;
export type AnalysisStatus = (typeof ANALYSIS_STATUSES)[number];

/** The fixed rules, the optimizer on top of them, or the model on top of that. */
export const REC_ORIGINS = ["baseline", "quant", "llm"] as const;
export type RecOrigin = (typeof REC_ORIGINS)[number];

export const REC_STATUSES = ["active", "superseded", "accepted", "dismissed"] as const;
export type RecStatus = (typeof REC_STATUSES)[number];

export const HORIZONS = ["mid", "long"] as const;
export type Horizon = (typeof HORIZONS)[number];

export const ALERT_ORIGINS = ["ai", "rules"] as const;
export type AlertOrigin = (typeof ALERT_ORIGINS)[number];

export const ALERT_KINDS = [
  "exit",
  "context",
  "rebalance",
  "take_profit",
  "dividend",
  "data_stale",
] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];

export const ALERT_ACTIONS = [
  "hold",
  "consider_close",
  "close",
  "rebalance",
  "record_dividend",
  "info",
] as const;
export type AlertAction = (typeof ALERT_ACTIONS)[number];

export const ALERT_SEVERITIES = ["info", "warning", "critical"] as const;
export type AlertSeverity = (typeof ALERT_SEVERITIES)[number];

export const ALERT_STATUSES = ["open", "dismissed", "acted", "resolved"] as const;
export type AlertStatus = (typeof ALERT_STATUSES)[number];

/** Append-only memory events (invest_journal.type). */
export const JOURNAL_TYPES = [
  "analysis_run",
  "reconfirmed",
  "rec_accepted",
  "rec_dismissed",
  "txn_recorded",
  "txn_edited",
  "txn_deleted",
  "alert_raised",
  "alert_dismissed",
  "alert_acted",
  "review_hold",
  "settings_changed",
  "disclaimer_ack",
  "security_confirmed",
  /** The model proposed a symbol outside the universe; it waits for the user's confirmation. */
  "security_proposed",
  /** The user turned a proposal down; the listing is marked invalid. */
  "security_rejected",
  /** A market event (VIX spike, benchmark fall) prompted a rebalance check. */
  "market_event",
] as const;
export type JournalType = (typeof JOURNAL_TYPES)[number];

export const JOB_STATUSES = ["ok", "error", "skipped"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
