import "server-only";

import { and, desc, gte, inArray, lt, or } from "drizzle-orm";
import { db } from "@/db/client";
import { investJobs, investNews } from "@/db/schema";
import { env } from "@/lib/env";
import { DEFAULT_ALLOWED_HOSTS, ProviderError, redact } from "./providers/http";
import { type FeedItem, fetchFeed, safeHttpsUrl } from "./providers/rss";

/**
 * Headlines for the analysis: a fixed set of market topics (the same for
 * every user, so a query never reveals what anyone holds), ECB press
 * releases, any extra feeds in `INVEST_NEWS_FEEDS`, and company names for the
 * curated stocks the rules put forward as candidates. Each feed is fetched at
 * most every two hours; failures back off. Only titles, links, publishers
 * and dates are kept, for 90 days.
 */

export interface NewsFeed {
  id: string;
  url: string;
  /** Exposure keys the feed is about; "all" for general market news. */
  exposures: readonly string[] | "all";
  language: string | null;
  /** Set for a company feed. */
  securityId?: number;
}

interface Topic {
  id: string;
  query: string;
  lang: "en" | "es";
  exposures: readonly string[] | "all";
}

const BONDS = [
  "bond_eur_gov",
  "bond_eur_gov_short",
  "bond_eur_corp",
  "bond_global_agg_eur_h",
  "bond_eur_infl",
  "mm_eur",
];

const TOPICS: readonly Topic[] = [
  { id: "markets", query: "stock market", lang: "en", exposures: "all" },
  { id: "ecb", query: "ECB interest rates", lang: "en", exposures: "all" },
  { id: "inflation", query: "eurozone inflation", lang: "en", exposures: "all" },
  { id: "bolsa", query: "bolsa mercados", lang: "es", exposures: "all" },
  { id: "bce", query: "BCE tipos de interés", lang: "es", exposures: "all" },
  {
    id: "world",
    query: "global stocks MSCI World",
    lang: "en",
    exposures: [
      "eq_global",
      "eq_developed",
      "eq_world_minvol",
      "eq_world_quality",
      "eq_world_value",
      "eq_world_small",
    ],
  },
  { id: "japan", query: "Japan stocks Nikkei", lang: "en", exposures: ["eq_japan"] },
  { id: "us", query: "S&P 500", lang: "en", exposures: ["eq_us", "eq_us_tech"] },
  { id: "em", query: "emerging markets stocks", lang: "en", exposures: ["eq_em"] },
  { id: "europe", query: "European stocks", lang: "en", exposures: ["eq_europe", "eq_eurozone"] },
  {
    id: "tech",
    query: "technology stocks",
    lang: "en",
    exposures: ["eq_us_tech", "eq_global_tech", "eq_semis", "eq_robotics"],
  },
  { id: "semis", query: "semiconductor stocks", lang: "en", exposures: ["eq_semis"] },
  { id: "clean", query: "clean energy stocks", lang: "en", exposures: ["eq_clean_energy"] },
  { id: "bonds", query: "euro government bonds", lang: "en", exposures: BONDS },
  { id: "gold", query: "gold price", lang: "en", exposures: ["gold"] },
  { id: "oro", query: "precio del oro", lang: "es", exposures: ["gold"] },
];

const GOOGLE_NEWS_EDITIONS = {
  en: "hl=en-US&gl=US&ceid=US:en",
  es: "hl=es&gl=ES&ceid=ES:es",
} as const;

/** A Google News search feed for the last week of `query`. */
export function googleNewsUrl(query: string, lang: "en" | "es"): string {
  const q = encodeURIComponent(`${query} when:7d`);
  return `https://news.google.com/rss/search?q=${q}&${GOOGLE_NEWS_EDITIONS[lang]}`;
}

export const ECB_PRESS_FEED = "https://www.ecb.europa.eu/rss/press.html";

/** Extra https feeds from `INVEST_NEWS_FEEDS` (comma-separated), as general news. */
function customFeeds(): NewsFeed[] {
  const raw = env().INVEST_NEWS_FEEDS ?? "";
  const out: NewsFeed[] = [];
  for (const part of raw.split(",")) {
    const url = safeHttpsUrl(part);
    if (url) out.push({ id: `custom-${out.length + 1}`, url, exposures: "all", language: null });
  }
  return out;
}

export function defaultFeeds(): NewsFeed[] {
  return [
    ...TOPICS.map((t) => ({
      id: `gnews-${t.id}-${t.lang}`,
      url: googleNewsUrl(t.query, t.lang),
      exposures: t.exposures,
      language: t.lang,
    })),
    { id: "ecb-press", url: ECB_PRESS_FEED, exposures: "all", language: "en" },
    ...customFeeds(),
  ];
}

/** A feed per curated stock, searched by company name. */
export function companyFeed(stock: { securityId: number; newsQuery: string }): NewsFeed {
  return {
    id: `gnews-sec-${stock.securityId}`,
    url: googleNewsUrl(`"${stock.newsQuery}" stock`, "en"),
    exposures: ["single_stock"],
    language: "en",
    securityId: stock.securityId,
  };
}

/** Feeds about any of `exposures`, plus every general one. */
export function feedsFor(feeds: readonly NewsFeed[], exposures: ReadonlySet<string>): NewsFeed[] {
  return feeds.filter((f) => f.exposures === "all" || f.exposures.some((e) => exposures.has(e)));
}

const FRESH_MS = 2 * 3_600_000;
const RETENTION_MS = 90 * 86_400_000;
/** Older items aren't stored at all: the analysis looks at the last two weeks. */
const MAX_AGE_ON_INSERT_MS = 14 * 86_400_000;
const MAX_BACKOFF_MS = 6 * 3_600_000;
const CONCURRENCY = 4;

function hostsFor(feeds: readonly NewsFeed[]): string[] {
  const hosts = new Set(DEFAULT_ALLOWED_HOSTS);
  for (const f of feeds) hosts.add(new URL(f.url).hostname);
  return [...hosts];
}

async function jobState(keys: string[]) {
  if (keys.length === 0) return new Map<string, typeof investJobs.$inferSelect>();
  const rows = await db.select().from(investJobs).where(inArray(investJobs.key, keys));
  return new Map(rows.map((r) => [r.key, r]));
}

async function saveJob(
  key: string,
  ok: boolean,
  error: string | null,
  failures: number,
  now: number,
) {
  const at = new Date(now);
  const values = ok
    ? {
        lastRunAt: at,
        lastSuccessAt: at,
        lastStatus: "ok" as const,
        lastError: null,
        failures: 0,
        nextRunAt: null,
      }
    : {
        lastRunAt: at,
        lastStatus: "error" as const,
        lastError: error ? redact(error).slice(0, 200) : null,
        failures,
        nextRunAt: new Date(now + Math.min(MAX_BACKOFF_MS, 15 * 60_000 * 2 ** (failures - 1))),
      };
  await db
    .insert(investJobs)
    .values({ key, ...values, updatedAt: at })
    .onConflictDoUpdate({ target: investJobs.key, set: { ...values, updatedAt: at } });
}

async function storeItems(
  feed: NewsFeed,
  items: readonly FeedItem[],
  now: number,
): Promise<number> {
  const rows = items
    .filter((i) => i.publishedAt >= now - MAX_AGE_ON_INSERT_MS && i.publishedAt <= now + 86_400_000)
    .map((i) => ({
      securityId: feed.securityId ?? null,
      url: i.url,
      title: i.title,
      publisher: i.publisher,
      publishedAt: new Date(i.publishedAt),
      feed: feed.id,
      language: feed.language,
    }));
  if (rows.length === 0) return 0;
  const inserted = await db
    .insert(investNews)
    .values(rows)
    .onConflictDoNothing({ target: investNews.url })
    .returning({ id: investNews.id });
  return inserted.length;
}

export interface NewsRefresh {
  fetched: number;
  stored: number;
  failed: number;
}

/** Fetches the feeds that are due (not fresh, not backing off) and stores new items. */
export async function refreshNews(
  feeds: readonly NewsFeed[],
  options: { now?: number; fetchImpl?: typeof fetch } = {},
): Promise<NewsRefresh> {
  const now = options.now ?? Date.now();
  const state = await jobState(feeds.map((f) => `news:${f.id}`));
  const due = feeds.filter((f) => {
    const job = state.get(`news:${f.id}`);
    if (job?.nextRunAt && job.nextRunAt.getTime() > now) return false;
    return !job?.lastSuccessAt || now - job.lastSuccessAt.getTime() > FRESH_MS;
  });
  const allowedHosts = hostsFor(feeds);
  const result: NewsRefresh = { fetched: 0, stored: 0, failed: 0 };
  for (let i = 0; i < due.length; i += CONCURRENCY) {
    await Promise.all(
      due.slice(i, i + CONCURRENCY).map(async (feed) => {
        const key = `news:${feed.id}`;
        try {
          const items = await fetchFeed(feed.url, { allowedHosts, fetchImpl: options.fetchImpl });
          result.fetched += 1;
          result.stored += await storeItems(feed, items, now);
          await saveJob(key, true, null, 0, now);
        } catch (err) {
          result.failed += 1;
          const message =
            err instanceof ProviderError ? `${err.code}: ${err.message}` : String(err);
          await saveJob(key, false, message, (state.get(key)?.failures ?? 0) + 1, now);
        }
      }),
    );
  }
  await pruneNews(now);
  return result;
}

/** Drops headlines older than the 90-day retention. Returns how many went. */
export async function pruneNews(now: number): Promise<number> {
  const gone = await db
    .delete(investNews)
    .where(lt(investNews.publishedAt, new Date(now - RETENTION_MS)))
    .returning({ id: investNews.id });
  return gone.length;
}

export interface Headline {
  id: number;
  title: string;
  url: string;
  publisher: string | null;
  publishedAt: number;
  feed: string;
  securityId: number | null;
}

/** Normalized for de-duplication: the same story from two feeds or outlets. */
function titleKey(title: string): string {
  return title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .slice(0, 80);
}

/** The newest distinct headlines from the given feeds (or about the given securities). */
export async function recentHeadlines(opts: {
  feedIds: readonly string[];
  securityIds?: readonly number[];
  sinceMs: number;
  limit: number;
}): Promise<Headline[]> {
  const scope = [
    ...(opts.feedIds.length > 0 ? [inArray(investNews.feed, [...opts.feedIds])] : []),
    ...(opts.securityIds && opts.securityIds.length > 0
      ? [inArray(investNews.securityId, [...opts.securityIds])]
      : []),
  ];
  if (scope.length === 0) return [];
  const rows = await db
    .select()
    .from(investNews)
    .where(and(gte(investNews.publishedAt, new Date(opts.sinceMs)), or(...scope)))
    .orderBy(desc(investNews.publishedAt))
    .limit(opts.limit * 4);
  const seen = new Set<string>();
  const out: Headline[] = [];
  for (const r of rows) {
    const key = titleKey(r.title);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: r.id,
      title: r.title,
      url: r.url,
      publisher: r.publisher,
      publishedAt: r.publishedAt.getTime(),
      feed: r.feed,
      securityId: r.securityId,
    });
    if (out.length >= opts.limit) break;
  }
  return out;
}
