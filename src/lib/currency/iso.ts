import { ACCOUNT_CURRENCIES } from "./codes";

/**
 * Every currency in use (ISO 4217). A transaction can be in any of them, also
 * one without an exchange rate: it stays out of the totals, which say so. A
 * fixed list, not `Intl.supportedValuesOf`, so the server and every browser
 * offer the same ones.
 */
const ISO = `
AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD
CAD CDF CHF CLP CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP
GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD
KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN
NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP
SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VES VND
VED VUV WST XAF XCD XCG XOF XPF YER ZAR ZMW ZWG`
  .trim()
  .split(/\s+/)
  .sort();

const KNOWN = new Set(ISO);

/** The ones the app can convert first, as in the account form, then the rest. */
export const TRANSACTION_CURRENCIES: readonly string[] = [
  ...ACCOUNT_CURRENCIES,
  ...ISO.filter((c) => !ACCOUNT_CURRENCIES.includes(c)),
];

export function isCurrencyCode(code: string): boolean {
  return KNOWN.has(code.toUpperCase());
}
