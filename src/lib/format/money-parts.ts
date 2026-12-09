/**
 * An amount split for display, so the decimals and the currency sign can be
 * drawn smaller than the whole part ("1.044" big, ",30 €" small), the way
 * banking apps show balances. Built from `Intl.NumberFormat.formatToParts`,
 * so grouping, decimal mark, sign and currency position follow the locale.
 *
 * Joining `sign + lead + major + minor + trail` gives back exactly what
 * `Intl.NumberFormat(...).format()` would.
 */
export interface MoneyParts {
  /** "-" or "+" (with `signDisplay`), or "" for none. */
  sign: string;
  /** Text before the number: a leading currency sign ("$", "US$ "). */
  lead: string;
  /** The whole part with group separators: "1.044", "1,044". */
  major: string;
  /** Decimal mark and fraction: ",30", ".30". Empty with no fraction digits. */
  minor: string;
  /** Text after the number: a trailing currency sign (" €"). */
  trail: string;
}

export interface MoneyPartsOptions {
  /** Show "+" on positive amounts, as in a change line. */
  signDisplay?: "auto" | "exceptZero" | "never";
  /** Fraction digits; defaults to the currency's (2 for EUR, 0 for JPY). */
  fractionDigits?: number;
}

const formatters = new Map<string, Intl.NumberFormat>();

function formatterFor(locale: string, currency: string, opts: MoneyPartsOptions) {
  const key = `${locale}|${currency}|${opts.signDisplay ?? "auto"}|${opts.fractionDigits ?? ""}`;
  let f = formatters.get(key);
  if (!f) {
    f = new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      signDisplay: opts.signDisplay ?? "auto",
      ...(opts.fractionDigits === undefined
        ? {}
        : {
            minimumFractionDigits: opts.fractionDigits,
            maximumFractionDigits: opts.fractionDigits,
          }),
    });
    formatters.set(key, f);
  }
  return f;
}

/** Splits an amount in minor units (cents) into display parts. */
export function moneyParts(
  amountCents: number,
  currency: string,
  locale: string,
  opts: MoneyPartsOptions = {},
): MoneyParts {
  const parts = formatterFor(locale, currency.toUpperCase(), opts).formatToParts(amountCents / 100);
  const out: MoneyParts = { sign: "", lead: "", major: "", minor: "", trail: "" };
  let seenNumber = false;
  for (const p of parts) {
    switch (p.type) {
      case "minusSign":
      case "plusSign":
        out.sign += p.value;
        break;
      case "integer":
      case "group":
        out.major += p.value;
        seenNumber = true;
        break;
      case "decimal":
      case "fraction":
        out.minor += p.value;
        seenNumber = true;
        break;
      default:
        // currency, literal (spaces), and anything a locale adds around them.
        if (seenNumber) out.trail += p.value;
        else out.lead += p.value;
    }
  }
  return out;
}
