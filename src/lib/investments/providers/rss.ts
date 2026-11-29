import "server-only";

import { capText, plainText } from "../text";
import { type FetchTextOptions, fetchText, ProviderError } from "./http";

export { cleanText } from "../text";

/**
 * A deliberately small RSS 2.0 reader for headline feeds (Google News search,
 * ECB press releases). Only what the app shows is kept: title, link,
 * publisher and date.
 *
 *  - A document with a DTD (`<!DOCTYPE`, `<!ENTITY`) is refused outright, so
 *    no entity is ever defined or expanded: only the predefined XML ones,
 *    `&nbsp;` and numeric character references are decoded.
 *  - Elements are found with plain index scans, never backtracking regexes,
 *    so the work stays linear in the size of the feed.
 *  - Titles lose markup, control and invisible characters (bidi overrides,
 *    zero-width, tag characters), are collapsed and capped before they are
 *    stored; the UI renders them as text only.
 *  - Links must be https (no `javascript:`, `data:`, plain http or
 *    credentials); an item without a valid link or date is dropped.
 */

export interface FeedItem {
  title: string;
  url: string;
  publisher: string | null;
  publishedAt: number;
}

export const MAX_TITLE_CHARS = 300;
const MAX_PUBLISHER_CHARS = 80;
const MAX_URL_CHARS = 2_048;
const MAX_ITEMS = 100;

const NAMED: Readonly<Record<string, string>> = {
  lt: "<",
  gt: ">",
  amp: "&",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (match, ref: string) => {
    if (ref.startsWith("#")) {
      const hex = ref[1] === "x" || ref[1] === "X";
      const code = hex ? Number.parseInt(ref.slice(2), 16) : Number(ref.slice(1));
      const valid =
        Number.isInteger(code) && code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff);
      return valid ? String.fromCodePoint(code) : "";
    }
    return NAMED[ref.toLowerCase()] ?? match;
  });
}

interface Element {
  inner: string;
  /** Index just past the closing tag. */
  end: number;
}

const NAME_END = new Set([">", "/", " ", "\t", "\n", "\r"]);

/**
 * The first `<name …>inner</name>` at or after `from`. XML names are
 * case-sensitive and RSS spells them exactly (`pubDate`). Every scan starts
 * where the previous one stopped, so a call is linear in what it reads.
 */
function element(xml: string, name: string, from = 0): Element | null {
  const open = `<${name}`;
  const close = `</${name}>`;
  let at = from;
  for (;;) {
    const start = xml.indexOf(open, at);
    if (start < 0) return null;
    const nameEnd = start + open.length;
    if (!NAME_END.has(xml.charAt(nameEnd))) {
      at = nameEnd; // `<items>` is not `<item>`
      continue;
    }
    const gt = xml.indexOf(">", nameEnd);
    if (gt < 0) return null;
    if (xml.charAt(gt - 1) === "/") {
      at = gt + 1; // `<link/>` has no content
      continue;
    }
    const end = xml.indexOf(close, gt + 1);
    if (end < 0) return null;
    return { inner: xml.slice(gt + 1, end), end: end + close.length };
  }
}

/** An element's text: CDATA markers removed, then entities decoded (feeds put escaped HTML in CDATA too). */
function textOf(inner: string): string {
  let out = "";
  let pos = 0;
  for (;;) {
    const start = inner.indexOf("<![CDATA[", pos);
    if (start < 0) return decodeEntities(out + inner.slice(pos));
    const end = inner.indexOf("]]>", start + 9);
    out += inner.slice(pos, start) + inner.slice(start + 9, end < 0 ? undefined : end);
    if (end < 0) return decodeEntities(out);
    pos = end + 3;
  }
}

export function safeHttpsUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_URL_CHARS) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || !url.hostname) return null;
  return url.toString();
}

function readItem(block: string): FeedItem | null {
  const rawTitle = element(block, "title");
  const rawLink = element(block, "link");
  const rawDate = element(block, "pubDate");
  if (!rawTitle || !rawLink || !rawDate) return null;
  const url = safeHttpsUrl(textOf(rawLink.inner));
  const publishedAt = Date.parse(textOf(rawDate.inner).trim().slice(0, 64));
  if (!url || !Number.isFinite(publishedAt)) return null;
  const source = element(block, "source");
  const publisher = source ? plainText(textOf(source.inner)) : "";
  let title = plainText(textOf(rawTitle.inner));
  // Google News appends " - Publisher" to every title.
  if (publisher && title.endsWith(` - ${publisher}`)) {
    title = title.slice(0, -(publisher.length + 3)).trimEnd();
  }
  if (!title) return null;
  return {
    title: capText(title, MAX_TITLE_CHARS),
    url,
    publisher: publisher ? capText(publisher, MAX_PUBLISHER_CHARS) : null,
    publishedAt,
  };
}

export function parseRss(xml: string, maxItems = MAX_ITEMS): FeedItem[] {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) {
    throw new ProviderError("bad_response", "refused a feed with a document type definition");
  }
  const items: FeedItem[] = [];
  let from = 0;
  while (items.length < maxItems) {
    const found = element(xml, "item", from);
    if (!found) break;
    from = found.end;
    const item = readItem(found.inner);
    if (item) items.push(item);
  }
  return items;
}

export async function fetchFeed(url: string, options: FetchTextOptions = {}): Promise<FeedItem[]> {
  const res = await fetchText(url, {
    accept: "application/rss+xml, application/xml;q=0.9, text/xml;q=0.8",
    timeoutMs: 15_000,
    ...options,
  });
  if (res.status === 404) throw new ProviderError("not_found", "feed not found", { status: 404 });
  if (res.status === 429) {
    throw new ProviderError("rate_limited", "feed rate limit hit", { status: 429 });
  }
  if (res.status < 200 || res.status >= 300) {
    throw new ProviderError("unavailable", `feed answered ${res.status}`, { status: res.status });
  }
  return parseRss(res.text);
}
