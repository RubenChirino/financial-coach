import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "@/test/db-fixture";

const fixture = await createTestDb();
vi.mock("@/db/client", () => ({ db: fixture.db, client: fixture.client }));
const testEnv: Record<string, string | undefined> = { INVEST_NEWS_FEEDS: undefined };
vi.mock("@/lib/env", () => ({ env: () => testEnv }));

const schema = await import("@/db/schema");
const {
  companyFeed,
  defaultFeeds,
  feedsFor,
  googleNewsUrl,
  pruneNews,
  recentHeadlines,
  refreshNews,
} = await import("./news");

const NOW = Date.parse("2026-11-28T12:00:00Z");
const rss = (items: { title: string; url: string; at: number; source?: string }[]) =>
  `<rss version="2.0"><channel>${items
    .map(
      (i) =>
        `<item><title>${i.title}${i.source ? ` - ${i.source}` : ""}</title><link>${i.url}</link><pubDate>${new Date(i.at).toUTCString()}</pubDate>${i.source ? `<source url="https://x.example">${i.source}</source>` : ""}</item>`,
    )
    .join("")}</channel></rss>`;

let served: string[] = [];
let respond: (url: URL) => Response = () => new Response(rss([]));
const fetchImpl = (async (input: RequestInfo | URL) => {
  const url = new URL(String(input));
  served.push(url.toString());
  return respond(url);
}) as typeof fetch;

beforeEach(async () => {
  served = [];
  testEnv.INVEST_NEWS_FEEDS = undefined;
  await fixture.db.delete(schema.investNews);
  await fixture.db.delete(schema.investJobs);
});

describe("news feeds", () => {
  it("builds fixed topic queries for the last week, plus valid custom feeds", () => {
    expect(googleNewsUrl("gold price", "en")).toBe(
      "https://news.google.com/rss/search?q=gold%20price%20when%3A7d&hl=en-US&gl=US&ceid=US:en",
    );
    testEnv.INVEST_NEWS_FEEDS =
      "https://feeds.example.com/a.xml, http://insecure.example/b, nonsense";
    const feeds = defaultFeeds();
    expect(feeds.filter((f) => f.id.startsWith("custom-")).map((f) => f.url)).toEqual([
      "https://feeds.example.com/a.xml",
    ]);
    expect(feeds.some((f) => f.id === "ecb-press")).toBe(true);
    const gold = feedsFor(feeds, new Set(["gold"])).map((f) => f.id);
    expect(gold).toContain("gnews-gold-en");
    expect(gold).toContain("gnews-markets-en");
    expect(gold).not.toContain("gnews-tech-en");
  });

  it("stores new items once, skips fresh feeds and backs off after a failure", async () => {
    const feeds = [
      {
        id: "a",
        url: "https://news.google.com/rss/search?q=a",
        exposures: "all" as const,
        language: "en",
      },
      {
        id: "b",
        url: "https://news.google.com/rss/search?q=b",
        exposures: "all" as const,
        language: "en",
      },
    ];
    respond = (url) =>
      url.searchParams.get("q") === "b"
        ? new Response("", { status: 503 })
        : new Response(
            rss([
              {
                title: "Fresh story",
                url: "https://n.example/1",
                at: NOW - 3_600_000,
                source: "Wire",
              },
              { title: "Old story", url: "https://n.example/2", at: NOW - 30 * 86_400_000 },
            ]),
          );
    const first = await refreshNews(feeds, { now: NOW, fetchImpl });
    expect(first).toEqual({ fetched: 1, stored: 1, failed: 1 });
    const rows = await fixture.db.select().from(schema.investNews);
    expect(rows.map((r) => [r.title, r.publisher, r.feed])).toEqual([["Fresh story", "Wire", "a"]]);

    served = [];
    // Ten minutes later: "a" is fresh and "b" is backing off, so nothing is fetched.
    expect(await refreshNews(feeds, { now: NOW + 10 * 60_000, fetchImpl })).toEqual({
      fetched: 0,
      stored: 0,
      failed: 0,
    });
    expect(served).toEqual([]);
    // Three hours later both are due again; the stored item isn't duplicated.
    const later = await refreshNews(feeds, { now: NOW + 3 * 3_600_000, fetchImpl });
    expect(later).toEqual({ fetched: 1, stored: 0, failed: 1 });
    expect(served).toHaveLength(2);
    const [jobB] = await fixture.db
      .select()
      .from(schema.investJobs)
      .where(eq(schema.investJobs.key, "news:b"));
    expect(jobB).toMatchObject({ failures: 2, lastStatus: "error" });
    expect(jobB?.lastError).toContain("unavailable");
    expect(jobB?.nextRunAt?.getTime()).toBe(NOW + 3 * 3_600_000 + 30 * 60_000);
  });

  it("selects the newest distinct headlines from the given feeds or securities", async () => {
    const [sec] = await fixture.db
      .insert(schema.investSecurities)
      .values({ name: "Co", vehicle: "stock", metadataSource: "seed" })
      .returning();
    const row = (
      feed: string,
      title: string,
      hoursAgo: number,
      securityId: number | null = null,
    ) => ({
      feed,
      title,
      url: `https://n.example/${feed}/${hoursAgo}`,
      publishedAt: new Date(NOW - hoursAgo * 3_600_000),
      securityId,
    });
    await fixture.db
      .insert(schema.investNews)
      .values([
        row("gnews-gold-en", "Gold rises", 1),
        row("gnews-markets-en", "Gold rises!", 2),
        row("gnews-markets-en", "Stocks slip", 3),
        row("gnews-tech-en", "Chips rally", 4),
        row("gnews-sec-1", "Co beats estimates", 5, sec!.id),
        row("gnews-markets-en", "Ancient news", 24 * 20),
      ]);
    const picked = await recentHeadlines({
      feedIds: ["gnews-gold-en", "gnews-markets-en"],
      securityIds: [sec!.id],
      sinceMs: NOW - 14 * 86_400_000,
      limit: 10,
    });
    expect(picked.map((h) => h.title)).toEqual(["Gold rises", "Stocks slip", "Co beats estimates"]);
    expect(companyFeed({ securityId: 7, newsQuery: "ASML" }).url).toContain("%22ASML%22%20stock");
  });

  it("drops headlines past the 90-day retention and keeps the rest", async () => {
    const at = (days: number) => ({
      feed: "gnews-markets-en",
      title: `Story ${days}`,
      url: `https://n.example/${days}`,
      publishedAt: new Date(NOW - days * 86_400_000),
    });
    await fixture.db.insert(schema.investNews).values([at(1), at(89), at(91), at(400)]);
    expect(await pruneNews(NOW)).toBe(2);
    const left = await fixture.db
      .select({ title: schema.investNews.title })
      .from(schema.investNews);
    expect(left.map((r) => r.title).sort()).toEqual(["Story 1", "Story 89"]);
  });
});
