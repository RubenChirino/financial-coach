import { ProviderError } from "./http";
import {
  type MarketDataProvider,
  type ProviderUsage,
  QUOTES_PER_REQUEST,
  type Quote,
} from "./market-data";

/**
 * A call budget for one refresh run, so a run never spends the provider's
 * daily quota down to nothing (EODHD Free allows 20 calls a day; a spent
 * quota answers 402 to every later request, page opens included).
 *
 * The budget is what the provider says is left today (`usage()`, free of
 * charge), minus a reserve that only page opens and an analysis'
 * check of proposed symbols may spend (`useReserve`).
 * Every call is charged before it is made; one the budget can't cover fails
 * with `rate_limited`, which callers already treat as "stop for now". When the
 * provider hasn't reported usage today, there is no budget and calls go through
 * as before: the provider's own 402 is the limit then.
 *
 * Runs overlap (a page open, the scheduler, an analysis), so they all draw on
 * one count per provider account and day: a call one of them makes is gone for
 * the others at once, before the provider's own count shows it.
 */

/** Calls each method costs, as EODHD publishes them; quotes cost one per symbol. */
export const CALL_COST = {
  dailyBars: 1,
  splits: 1,
  dividends: 1,
  search: 1,
  intraday: 5,
} as const;

/** Share of the daily limit left untouched for interactive use. */
export const RESERVE_SHARE = 0.1;
/** Never fewer calls than this in reserve (Free: 2 of 20). */
export const MIN_RESERVE = 2;
/**
 * A daily limit at or under this is a small plan (EODHD Free: 20). There,
 * delayed quotes would spend the day on a few symbols, so none are fetched
 * (holdings are valued at the last close), daily bars are fetched only once
 * a new session has closed, and the rest of the universe is refreshed in
 * rotation, stalest first (`refresh.ts`).
 */
export const SMALL_PLAN_LIMIT = 1_000;

/** Calls an account has left today, shared by every run that spends them. */
export interface Allowance {
  left: number;
  /**
   * What a refusal for lack of calls (402) showed: fewer remain than the call
   * cost, whatever `left` says. Stands until the provider reports a count, so
   * runs that can't read one don't keep asking. Infinity without a refusal.
   */
  ceiling: number;
  /** The charges still under way. */
  open: Set<Charge>;
  /** The UTC day it counts; empty for a budget of its own. */
  day: string;
}

/** Calls that may still go back to the account. */
interface Refund {
  calls: number;
}

/** A call charged to an allowance and not settled yet. */
export interface Charge {
  cost: number;
  day: string;
  /**
   * What may come back if it isn't billed: its own cost, and no more than each
   * usage report since has left room for. A report's room is shared by the
   * charges that were under way then.
   */
  limits: Refund[];
}

export class CallBudget {
  private spent = 0;
  private readonly allowance: Allowance;
  /** What this run may spend at most, whatever the others give back. */
  private readonly cap: number;

  constructor(
    /** The account's shared count, or a number for a budget of its own. */
    allowance: Allowance | number,
    /** The provider's daily limit; null when unknown. */
    readonly dailyLimit: number | null = null,
    /** Calls of the allowance this run must leave for page opens. */
    private readonly reserve = 0,
  ) {
    this.allowance =
      typeof allowance === "number"
        ? { left: allowance, ceiling: Infinity, open: new Set(), day: "" }
        : allowance;
    this.cap = Math.max(0, this.allowance.left - reserve);
  }

  /** A plan too small for quotes and daily refreshes of everything. */
  get smallPlan(): boolean {
    return this.dailyLimit !== null && this.dailyLimit <= SMALL_PLAN_LIMIT;
  }

  get left(): number {
    const { left, ceiling } = this.allowance;
    return Math.max(0, Math.min(this.cap - this.spent, Math.min(left, ceiling) - this.reserve));
  }

  get used(): number {
    return this.spent;
  }

  canAfford(cost: number): boolean {
    return cost <= this.left;
  }

  /**
   * Charges `cost` calls, or throws `rate_limited` without charging anything.
   * The charge is closed with `settle` once the call ends.
   */
  take(cost: number, what: string): Charge {
    if (cost > this.left) {
      throw new ProviderError(
        "rate_limited",
        `the day's market data budget is spent (needed ${cost} for ${what}, ${this.left} left)`,
      );
    }
    const charge: Charge = { cost, day: this.allowance.day, limits: [] };
    this.allowance.left -= cost;
    this.allowance.ceiling -= cost;
    this.allowance.open.add(charge);
    this.spent += cost;
    return charge;
  }

  /**
   * Closes a charge. One the provider didn't bill goes back to the account, so
   * an outage doesn't use up the day, but never past what the provider reported
   * meanwhile. Not to this run, which would retry without end. `refused`: the
   * provider had fewer calls left than it cost.
   */
  settle(charge: Charge, billed: boolean, refused = false): void {
    this.allowance.open.delete(charge);
    // The count has started a new day since: this call isn't in it.
    if (charge.day !== this.allowance.day) return;
    const back = Math.min(charge.cost, ...charge.limits.map((l) => l.calls));
    for (const limit of charge.limits) limit.calls -= back;
    if (!billed) this.allowance.left += back;
    if (refused) this.allowance.ceiling = Math.min(this.allowance.ceiling, charge.cost - 1);
  }
}

/** Calls kept for page opens, from the daily limit. */
export function reserveOf(dailyLimit: number): number {
  return Math.max(MIN_RESERVE, Math.ceil(dailyLimit * RESERVE_SHARE));
}

/**
 * Calls left today, from the provider's usage: the daily allowance plus extra
 * calls, minus what was spent today (a counter dated another day has reset).
 * Null when usage is unknown, or today's count is.
 */
export function callsAvailable(usage: ProviderUsage | null, todayUtc: string): number | null {
  if (!usage || usage.dailyLimit <= 0) return null;
  const used = usage.day === null || usage.day === todayUtc ? usage.used : 0;
  if (used === null) return null;
  return Math.max(0, usage.dailyLimit + usage.extra - used);
}

interface AccountDay extends Allowance {
  /** The day's allowance as last reported: buying calls or a bigger plan raises it. */
  total: number;
  /** The plan's daily limit as last reported, without extra calls. */
  dailyLimit: number;
}

const ACCOUNTS = Symbol.for("financial-coach.investments.call-allowances");
type WithAccounts = typeof globalThis & { [ACCOUNTS]?: Map<string, AccountDay> };
/** Providers that don't name their account count on their own. */
const unnamed = new WeakMap<MarketDataProvider, AccountDay>();

/** On `globalThis`: the scheduler and the pages can load their own copy of this module. */
function namedAccounts(): Map<string, AccountDay> {
  const g = globalThis as WithAccounts;
  g[ACCOUNTS] ??= new Map();
  return g[ACCOUNTS];
}

function knownAccount(provider: MarketDataProvider): AccountDay | undefined {
  return provider.account ? namedAccounts().get(provider.account) : unnamed.get(provider);
}

/** The charges under way may give back `room` calls between them, on top of earlier limits. */
function capRefunds(open: ReadonlySet<Charge>, room: number): void {
  const shared: Refund = { calls: room };
  for (const charge of open) charge.limits.push(shared);
}

/**
 * The account's shared count for the day, brought in line with what the
 * provider just reported; null when there's nothing to count. The lower of
 * the two counts wins: ours knows the calls still under way, theirs the calls
 * made outside these budgets. A report without today's count changes only the
 * plan's size: our own count stands, since nothing shows that calls were
 * added, or the whole day when there is none yet (the size still decides what
 * is worth fetching, and the provider refuses what it can't cover).
 *
 * There is one count per account, started again in place each day, so a run
 * that began before midnight keeps charging the count everyone else reads. A
 * run can also ask with yesterday's date after that: the newest day stands.
 */
function allowanceFor(
  provider: MarketDataProvider,
  usage: ProviderUsage,
  today: string,
): AccountDay | null {
  if (usage.dailyLimit <= 0) return null;
  const known = knownAccount(provider);
  const day = [today, usage.day ?? today, known?.day ?? today].reduce((a, b) => (a > b ? a : b));
  const available = callsAvailable(usage, day);
  const { dailyLimit } = usage;
  const total = dailyLimit + usage.extra;
  if (known && known.day === day) {
    if (available === null) return Object.assign(known, { dailyLimit });
    known.left = Math.min(known.left + Math.max(0, total - known.total), available);
    capRefunds(known.open, available - known.left);
    return Object.assign(known, { total, dailyLimit, ceiling: Infinity });
  }
  const fresh: AccountDay = {
    day,
    total,
    dailyLimit,
    left: available ?? total,
    ceiling: Infinity,
    open: new Set(),
  };
  if (known) return Object.assign(known, fresh);
  if (provider.account) namedAccounts().set(provider.account, fresh);
  else unnamed.set(provider, fresh);
  return fresh;
}

/** EODHD refused the call for lack of calls (402). */
function outOfCalls(err: unknown): boolean {
  return err instanceof ProviderError && err.status === 402;
}

/** Whether a failed call cost nothing: it got no answer, or was refused for lack of calls. */
function notBilled(err: unknown): boolean {
  return outOfCalls(err) || (err instanceof ProviderError && err.code === "unavailable");
}

const budgets = new WeakMap<MarketDataProvider, CallBudget>();

/** The budget a provider from `withBudget` charges; null for a plain provider. */
export function budgetOf(provider: MarketDataProvider): CallBudget | null {
  return budgets.get(provider) ?? null;
}

/** `provider` with every call charged to `budget` first (a refused call rejects). */
export function withBudget(provider: MarketDataProvider, budget: CallBudget): MarketDataProvider {
  const charged = async <T>(cost: number, what: string, call: () => Promise<T>): Promise<T> => {
    const charge = budget.take(cost, what);
    let billed = true;
    let refused = false;
    try {
      return await call();
    } catch (err) {
      billed = !notBilled(err);
      refused = outOfCalls(err);
      throw err;
    } finally {
      budget.settle(charge, billed, refused);
    }
  };
  const wrapped: MarketDataProvider = {
    id: provider.id,
    account: provider.account,
    usage: provider.usage
      ? () => (provider.usage as () => Promise<ProviderUsage | null>)()
      : undefined,
    async dailyBars(symbol, fromDay, toDay) {
      return charged(CALL_COST.dailyBars, `${symbol} history`, () =>
        provider.dailyBars(symbol, fromDay, toDay),
      );
    },
    async intraday(symbol, interval, fromMs, toMs) {
      return charged(CALL_COST.intraday, `${symbol} intraday`, () =>
        provider.intraday(symbol, interval, fromMs, toMs),
      );
    },
    async quotes(symbols) {
      // One charge per request: a failed one doesn't give back those answered before it.
      const distinct = [...new Set(symbols)];
      const out = new Map<string, Quote>();
      for (let i = 0; i < distinct.length; i += QUOTES_PER_REQUEST) {
        const batch = distinct.slice(i, i + QUOTES_PER_REQUEST);
        const quotes = await charged(batch.length, "quotes", () => provider.quotes(batch));
        for (const [symbol, quote] of quotes) out.set(symbol, quote);
      }
      return out;
    },
    async splits(symbol, fromDay) {
      return charged(CALL_COST.splits, `${symbol} splits`, () => provider.splits(symbol, fromDay));
    },
    async dividends(symbol, fromDay) {
      return charged(CALL_COST.dividends, `${symbol} dividends`, () =>
        provider.dividends(symbol, fromDay),
      );
    },
    async search(query) {
      return charged(CALL_COST.search, "search", () => provider.search(query));
    },
  };
  budgets.set(wrapped, budget);
  return wrapped;
}

export interface BudgetedProvider {
  provider: MarketDataProvider;
  /** Null when the provider never reported usage today: no budget applies. */
  budget: CallBudget | null;
}

/**
 * The provider for one run, wrapped in today's budget when usage is known:
 * just reported, or counted here since an earlier report of the same day.
 * A provider that already charges a budget is returned as it is, so nested
 * refreshes share one budget. `useReserve` is for what the user is waiting
 * for (a page open, a proposed symbol): it may spend the calls refreshes leave.
 */
export async function budgeted(
  provider: MarketDataProvider,
  now: number,
  opts: { useReserve?: boolean } = {},
): Promise<BudgetedProvider> {
  const existing = budgetOf(provider);
  if (existing) return { provider, budget: existing };
  let usage: ProviderUsage | null = null;
  try {
    usage = provider.usage ? await provider.usage() : null;
  } catch {
    // Usage is a courtesy: without it, and without a count of our own, the provider's limit applies.
    usage = null;
  }
  const today = new Date(now).toISOString().slice(0, 10);
  const known = knownAccount(provider);
  const allowance = usage
    ? allowanceFor(provider, usage, today)
    : known && known.day >= today
      ? known
      : null;
  if (!allowance) return { provider, budget: null };
  const { dailyLimit } = allowance;
  const reserve = opts.useReserve ? 0 : reserveOf(dailyLimit);
  const budget = new CallBudget(allowance, dailyLimit, reserve);
  return { provider: withBudget(provider, budget), budget };
}

/**
 * Which of two equally old universe listings to refresh first: the core
 * sleeves before satellites, and a second listing of a security after every
 * first one (it adds a venue, not new information).
 */
export function refreshRank(item: {
  sleeve: string | null;
  held: boolean;
  secondary?: boolean;
}): number {
  if (item.held) return 0;
  if (item.secondary) return 5;
  if (item.sleeve === "core_equity" || item.sleeve === "fixed_income") return 1;
  if (item.sleeve === "real_assets") return 2;
  // Data proxies (indices, US-domiciled ETFs) feed the market lines and beta.
  if (item.sleeve === null) return 3;
  return 4;
}
