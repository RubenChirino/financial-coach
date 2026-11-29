/**
 * ECB euro foreign exchange reference rates: keyless, published once per
 * business day around 16:00 CET, as "1 EUR = X foreign".
 */

export const ECB_DAILY_URL = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml";

export interface RateMap {
  [currency: string]: number;
}

/** Parses the daily XML. Each rate looks like `<Cube currency='USD' rate='1.0823'/>`. */
export function parseECBDailyXml(xml: string): { day: string | null; rates: RateMap } {
  const rates: RateMap = { EUR: 1 };
  const pattern = /currency='([A-Z]{3})'\s+rate='([0-9.]+)'/g;
  for (const m of xml.matchAll(pattern)) {
    const [, currency, rate] = m;
    const value = Number.parseFloat(rate ?? "");
    if (currency && Number.isFinite(value) && value > 0) rates[currency] = value;
  }
  const day = /time='(\d{4}-\d{2}-\d{2})'/.exec(xml)?.[1] ?? null;
  return { day, rates };
}

export async function fetchECBRates(): Promise<RateMap> {
  const res = await fetch(ECB_DAILY_URL, {
    next: { revalidate: 3600 },
  });
  if (!res.ok) throw new Error(`ECB fetch failed: ${res.status}`);
  return parseECBDailyXml(await res.text()).rates;
}
