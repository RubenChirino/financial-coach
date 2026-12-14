import "server-only";

/**
 * The only way Investments code talks to the network. Every request:
 *  - must be https to a host on the allowlist (redirects are followed by hand,
 *    at most MAX_REDIRECTS times, and each hop is checked again);
 *  - has a timeout and a response-size cap;
 *  - never lets an API key reach a log line or an error message (`redact`).
 */

export type ProviderErrorCode =
  /** No API key configured: the feature runs on manual prices. */
  | "not_configured"
  /** 401/403: bad key, or the endpoint is not in the user's plan. */
  | "unauthorized"
  /** 404, or an unknown symbol. */
  | "not_found"
  /** 429, a provider's daily quota (EODHD answers 402), or this run's budget. */
  | "rate_limited"
  /** 5xx, a network error or a timeout. */
  | "unavailable"
  /** A body we could not parse or did not expect. */
  | "bad_response"
  /** Refused before or while fetching: host, scheme, redirect or size. */
  | "blocked";

export class ProviderError extends Error {
  readonly code: ProviderErrorCode;
  readonly status: number | null;
  readonly retryAfterMs: number | null;

  constructor(
    code: ProviderErrorCode,
    message: string,
    options: { status?: number; retryAfterMs?: number } = {},
  ) {
    super(message);
    this.name = "ProviderError";
    this.code = code;
    this.status = options.status ?? null;
    this.retryAfterMs = options.retryAfterMs ?? null;
  }
}

/** Market data, FX, macro, filings and news hosts. News feeds from settings are added per call. */
export const DEFAULT_ALLOWED_HOSTS: readonly string[] = [
  "eodhd.com",
  "data-api.ecb.europa.eu",
  "www.ecb.europa.eu",
  "news.google.com",
  "api.stlouisfed.org",
  "data.sec.gov",
  "www.sec.gov",
];

export const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 3;
/** A generic client name: no user, project or machine details leave the app. */
const USER_AGENT = "FinancialCoach/1.0 (local app)";

export interface FetchTextOptions {
  fetchImpl?: typeof fetch;
  allowedHosts?: readonly string[];
  timeoutMs?: number;
  maxBytes?: number;
  accept?: string;
  /** Secret values (API keys) to scrub from any error message. */
  secrets?: readonly string[];
  /**
   * Replaces the generic client name, for a host that requires contact
   * details (SEC EDGAR) and only with what the user configured for it.
   */
  userAgent?: string;
}

export interface FetchTextResult {
  status: number;
  text: string;
  headers: Headers;
  /** Final URL after redirects, redacted. */
  url: string;
}

const SECRET_PARAM = /([?&](?:api_token|apikey|api_key|token|key)=)[^&#\s"']+/gi;

/** Removes API tokens from a string before it is logged, stored or thrown. */
export function redact(text: string, secrets: readonly string[] = []): string {
  let out = text.replace(SECRET_PARAM, "$1REDACTED");
  for (const secret of secrets) {
    if (secret && secret.length >= 4) out = out.split(secret).join("REDACTED");
  }
  return out;
}

function checkUrl(raw: string, allowedHosts: readonly string[], secrets: readonly string[]): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ProviderError("blocked", "invalid URL");
  }
  if (url.protocol !== "https:") {
    throw new ProviderError("blocked", `refused non-https URL: ${redact(url.origin, secrets)}`);
  }
  if (url.username || url.password) {
    throw new ProviderError("blocked", "refused URL with credentials");
  }
  if (!allowedHosts.includes(url.hostname)) {
    throw new ProviderError("blocked", `host not on the allowlist: ${url.hostname}`);
  }
  return url;
}

async function readCapped(res: Response, maxBytes: number): Promise<string> {
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new ProviderError("blocked", `response too large (${declared} bytes)`);
  }
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new ProviderError("blocked", `response too large (over ${maxBytes} bytes)`);
    }
    chunks.push(value);
  }
  const buf = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    buf.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder("utf-8").decode(buf);
}

/** The configured User-Agent (printable ASCII only), or the generic client name. */
function userAgentOf(options: FetchTextOptions): string {
  const custom = options.userAgent?.trim();
  if (custom && !/^[\x20-\x7e]{1,200}$/.test(custom)) {
    throw new ProviderError("blocked", "invalid User-Agent");
  }
  return custom || USER_AGENT;
}

/** GET a URL under the rules above and return status, headers and body text. */
export async function fetchText(
  raw: string,
  options: FetchTextOptions = {},
): Promise<FetchTextResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const allowedHosts = options.allowedHosts ?? DEFAULT_ALLOWED_HOSTS;
  const secrets = options.secrets ?? [];
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? MAX_RESPONSE_BYTES;
  const userAgent = userAgentOf(options);

  let url = checkUrl(raw, allowedHosts, secrets);
  for (let hop = 0; ; hop++) {
    let res: Response;
    try {
      res = await fetchImpl(url.toString(), {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        headers: { Accept: options.accept ?? "*/*", "User-Agent": userAgent },
        cache: "no-store",
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      const reason = name === "TimeoutError" || name === "AbortError" ? "timed out" : "failed";
      const detail = err instanceof Error ? err.message : String(err);
      throw new ProviderError(
        "unavailable",
        redact(`request to ${url.hostname} ${reason}: ${detail}`, secrets),
      );
    }

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      await res.body?.cancel().catch(() => {});
      if (!location || hop >= MAX_REDIRECTS) {
        throw new ProviderError("blocked", `too many or empty redirects from ${url.hostname}`, {
          status: res.status,
        });
      }
      url = checkUrl(new URL(location, url).toString(), allowedHosts, secrets);
      continue;
    }

    const text = await readCapped(res, maxBytes);
    return {
      status: res.status,
      text,
      headers: res.headers,
      url: redact(url.toString(), secrets),
    };
  }
}

function retryAfterMs(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds, 3600) * 1000;
  const at = Date.parse(header);
  if (Number.isFinite(at)) return Math.max(0, Math.min(at - Date.now(), 3_600_000));
  return undefined;
}

/** Maps an HTTP status to a typed error, or null for 2xx. */
export function errorForStatus(
  provider: string,
  status: number,
  retryAfter: string | null = null,
): ProviderError | null {
  if (status >= 200 && status < 300) return null;
  if (status === 401 || status === 403) {
    return new ProviderError(
      "unauthorized",
      `${provider} refused the request (${status}): check the API key and plan`,
      { status },
    );
  }
  if (status === 402) {
    return new ProviderError("rate_limited", `${provider} daily request quota reached`, { status });
  }
  if (status === 404) {
    return new ProviderError("not_found", `${provider} has no data for this symbol`, { status });
  }
  if (status === 429) {
    return new ProviderError("rate_limited", `${provider} rate limit hit`, {
      status,
      retryAfterMs: retryAfterMs(retryAfter),
    });
  }
  if (status >= 500) {
    return new ProviderError("unavailable", `${provider} is unavailable (${status})`, { status });
  }
  return new ProviderError("bad_response", `${provider} answered ${status}`, { status });
}
