import { describe, expect, it } from "vitest";
import { ProviderError } from "./http";
import { cleanText, decodeEntities, fetchFeed, parseRss } from "./rss";

// Synthetic feeds in the shapes Google News and the ECB use.
const item = (inner: string) => `<item>${inner}</item>`;
const feed = (...items: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>t</title>${items.join("")}</channel></rss>`;
const DATE = "<pubDate>Fri, 27 Nov 2026 10:00:00 GMT</pubDate>";
/** Invisible characters are built from code points so none sits in this file. */
const cp = (...codes: number[]) => String.fromCodePoint(...codes);

describe("parseRss", () => {
  it("reads title, link, date and publisher, and drops Google's publisher suffix", () => {
    const xml = feed(
      item(
        `<title>Gold climbs as rates ease - Example Wire</title><link>https://news.google.com/rss/articles/abc?oc=5</link>${DATE}<source url="https://example.com">Example Wire</source>`,
      ),
      item(
        "<title> ECB keeps rates unchanged</title><link>https://www.ecb.europa.eu//press/pr/x.en.html</link><pubDate>Thu, 26 Nov 2026 14:15:00 +0100</pubDate>",
      ),
    );
    expect(parseRss(xml)).toEqual([
      {
        title: "Gold climbs as rates ease",
        url: "https://news.google.com/rss/articles/abc?oc=5",
        publisher: "Example Wire",
        publishedAt: Date.parse("2026-11-27T10:00:00Z"),
      },
      {
        title: "ECB keeps rates unchanged",
        url: "https://www.ecb.europa.eu//press/pr/x.en.html",
        publisher: null,
        publishedAt: Date.parse("2026-11-26T13:15:00Z"),
      },
    ]);
  });

  it("unwraps CDATA, decodes only predefined and numeric entities, and strips markup", () => {
    const xml = feed(
      item(
        `<title><![CDATA[<b>Stocks</b> &amp; bonds]]> &amp; gold &#8364;5 &eacute; &#x1F4C8;</title><link>https://a.example/x?a=1&amp;b=2</link>${DATE}`,
      ),
      item(`<title>S&amp;P &lt; 5000 and &gt; 4000</title><link>https://a.example/y</link>${DATE}`),
    );
    const [first, second] = parseRss(xml);
    // Unknown named entities stay as they are: nothing beyond the predefined set is expanded.
    expect(first?.title).toBe("Stocks & bonds & gold €5 &eacute; 📈");
    expect(first?.url).toBe("https://a.example/x?a=1&b=2");
    expect(second?.title).toBe("S&P < 5000 and > 4000");
  });

  it("refuses a feed with a DTD, so no entity can be defined or expanded", () => {
    const xml = `<?xml version="1.0"?><!DOCTYPE rss [<!ENTITY boom "BOOM">]>${feed(
      item(`<title>&boom;</title><link>https://a.example/</link>${DATE}`),
    )}`;
    expect(() => parseRss(xml)).toThrow(ProviderError);
  });

  it("drops items whose link isn't plain https or whose date or title is missing", () => {
    const xml = feed(
      item(`<title>a</title><link>javascript:alert(1)</link>${DATE}`),
      item(`<title>b</title><link>http://insecure.example/</link>${DATE}`),
      item(`<title>c</title><link>https://user:pw@evil.example/</link>${DATE}`),
      item(`<title>d</title><link>data:text/html,hi</link>${DATE}`),
      item("<title>e</title><link>https://ok.example/</link><pubDate>not a date</pubDate>"),
      item(`<title>   </title><link>https://ok.example/</link>${DATE}`),
      item(`<title>f</title><link>https://ok.example/${"a".repeat(3000)}</link>${DATE}`),
      item(`<titles>g</titles><link>https://ok.example/</link>${DATE}`),
      item(`<title>kept</title><link>https://ok.example/</link>${DATE}`),
    );
    expect(parseRss(xml).map((i) => i.title)).toEqual(["kept"]);
  });

  it("stays linear on malformed input and caps the count", () => {
    expect(parseRss(`<rss>${"<item><title>x".repeat(50_000)}</rss>`)).toEqual([]);
    expect(parseRss(`${"<item".repeat(100_000)}></item>`)).toEqual([]);
    const tagSoup = parseRss(
      item(`<title>${"<b".repeat(100_000)}</title><link>https://ok.example/</link>${DATE}`),
    );
    expect(tagSoup[0]?.title.startsWith("<b<b")).toBe(true);
    const many = feed(
      ...Array.from({ length: 150 }, (_, i) =>
        item(`<title>n${i}</title><link>https://ok.example/${i}</link>${DATE}`),
      ),
    );
    expect(parseRss(many)).toHaveLength(100);
  });
});

describe("text helpers", () => {
  it("turns controls into spaces and drops invisible characters", () => {
    const raw = `a${cp(0)}b${cp(0x202e)}c\n\td${cp(0x200b)}e${cp(0xe0041, 0xe0042)}f${cp(0xe0100)}`;
    expect(cleanText(raw, 50)).toBe("a bc def");
    expect(cleanText(`x${cp(0x2028)}y`, 50)).toBe("x y");
  });

  it("caps length without splitting a surrogate pair", () => {
    expect(cleanText("x".repeat(400), 300)).toHaveLength(300);
    expect(cleanText("😀".repeat(200), 10)).toBe(`${"😀".repeat(4)}…`);
  });

  it("decodes numeric references only when they name a real character", () => {
    expect(decodeEntities("&#0;&#xD800;&#1114112;ok&#x41;&nbsp;")).toBe("okA ");
  });
});

describe("fetchFeed", () => {
  const respond = (status: number, body = "") =>
    (async () => new Response(body, { status })) as unknown as typeof fetch;

  it("goes through the allowlisted fetch and maps refusals", async () => {
    const ok = respond(200, feed(item(`<title>t</title><link>https://ok.example/</link>${DATE}`)));
    expect(
      await fetchFeed("https://news.google.com/rss/search?q=x", { fetchImpl: ok }),
    ).toHaveLength(1);
    await expect(fetchFeed("https://evil.example/rss", { fetchImpl: ok })).rejects.toMatchObject({
      code: "blocked",
    });
    await expect(
      fetchFeed("https://news.google.com/rss/search?q=x", { fetchImpl: respond(429) }),
    ).rejects.toMatchObject({ code: "rate_limited" });
    await expect(
      fetchFeed("https://www.ecb.europa.eu/rss/press.html", { fetchImpl: respond(503) }),
    ).rejects.toMatchObject({ code: "unavailable" });
  });
});
