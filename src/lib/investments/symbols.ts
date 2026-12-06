/**
 * Symbol and instrument checks. Client-safe (no imports beyond types): the
 * buy dialog validates symbols with the same rules the server enforces.
 */
import { isEuExchange } from "./exchanges";
import type { ListingStatus, MetadataSource, Vehicle } from "./types";

/**
 * Provider symbol, `CODE.EXCHANGE` (VWCE.XETRA, BRK-B.US, NOVO-B.CO). Checked
 * after upper-casing and before any request, so a symbol can never carry a
 * path (`../`), a query or a host into a URL.
 */
export const SYMBOL_RE = /^[A-Z0-9][A-Z0-9_-]{0,15}\.[A-Z]{1,6}$/;

export function normalizeSymbol(input: string): string | null {
  const symbol = input.trim().toUpperCase();
  return SYMBOL_RE.test(symbol) ? symbol : null;
}

export function splitSymbol(symbol: string): { code: string; exchange: string } {
  const dot = symbol.lastIndexOf(".");
  return { code: symbol.slice(0, dot), exchange: symbol.slice(dot + 1) };
}

/** ISO 6166: two letters, nine alphanumerics, one Luhn check digit. */
export function isValidIsin(raw: string): boolean {
  const isin = raw.trim().toUpperCase();
  if (!/^[A-Z]{2}[A-Z0-9]{9}[0-9]$/.test(isin)) return false;
  let digits = "";
  for (const ch of isin) {
    const code = ch.charCodeAt(0);
    digits += code >= 65 ? String(code - 55) : ch;
  }
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

const LEVERAGED_PATTERNS = [
  /\b-?[1-9](?:\.\d+)?x\b/i, // 2x, 3x, -1x
  /\bx[1-9]\b/i, // "x2"
  /\bleverag/i,
  /\binverse\b/i,
  /\bultra\s*pro\b/i,
  /\b(?:bear|bull)\b/i,
  /\bshort\s*(?:dax|s&p|nasdaq|daily)/i, // ShortDAX, "Short S&P 500"
  /\bdaily\s+short\b/i,
];

/** Name heuristic on top of the curated `leveraged` flag. "Ultrashort Bond" is not leveraged. */
export function looksLeveraged(name: string): boolean {
  return LEVERAGED_PATTERNS.some((re) => re.test(name));
}

export type BuyabilityReason =
  | "not_investable"
  | "not_active"
  | "index"
  | "fx_cash"
  | "commodity"
  | "leveraged"
  | "unconfirmed"
  | "us_fund"
  | "not_ucits"
  | "not_eu_listed"
  | "penny";

/** Vehicles that are tracked but never recommended; each is its own reason. */
const NEVER_RECOMMENDED: ReadonlySet<Vehicle> = new Set(["index", "fx_cash", "commodity"]);

function isNeverRecommended(vehicle: Vehicle): vehicle is "index" | "fx_cash" | "commodity" {
  return NEVER_RECOMMENDED.has(vehicle);
}

export interface BuyabilityInput {
  name: string;
  vehicle: Vehicle;
  isUcits: boolean | null;
  domicile: string | null;
  leveraged: boolean;
  metadataSource: MetadataSource;
  confirmedAt: Date | null;
  investable: boolean;
  status: ListingStatus;
  exchange: string;
  lastPrice: number | null;
}

/**
 * Why a listing may not be recommended, or null when it may. Recording a
 * transaction does not go through this: past holdings can be anything.
 *
 * EU retail investors can't buy US-domiciled ETFs (no PRIIPs KID), so funds
 * must be UCITS and EU-listed; ETCs are notes, never UCITS, so they only need
 * an EU listing. Currencies are exposure analysis only, never a buy. A metal
 * held directly is recorded and tracked, but the advisor recommends gold
 * through physically backed ETCs instead.
 */
export function buyability(input: BuyabilityInput): BuyabilityReason | null {
  if (!input.investable) return "not_investable";
  if (input.status !== "active") return "not_active";
  if (isNeverRecommended(input.vehicle)) return input.vehicle;
  if (input.leveraged || looksLeveraged(input.name)) return "leveraged";
  if (input.metadataSource !== "seed" && input.confirmedAt === null) return "unconfirmed";
  if (input.vehicle === "etf" || input.vehicle === "money_market_fund") {
    if (input.domicile === "US") return "us_fund";
    if (input.isUcits !== true) return "not_ucits";
    if (!isEuExchange(input.exchange)) return "not_eu_listed";
  }
  if (input.vehicle === "etc" && !isEuExchange(input.exchange)) return "not_eu_listed";
  if (input.vehicle === "stock" && input.lastPrice !== null && input.lastPrice < 1) return "penny";
  return null;
}
