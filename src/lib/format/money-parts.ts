/**
 * An amount split for display, so the decimals and the currency sign can be
 * drawn smaller than the whole part ("1.044" big, ",30 €" small), the way
 * banking apps show balances. Built from `Intl.NumberFormat.formatToParts`,
 * so grouping, decimal mark, sign and currency position follow the locale.
 *
 * The parts keep the locale's own token order: the sign stays where the
 * locale puts it ("-1.044,30 €" in es-ES, "€ -1.044,30" in nl-NL, after the
 * number where a locale writes it there), and so do direction marks. Joining
 * `lead + major + minor + trail` gives back exactly what
 * `Intl.NumberFormat(...).format()` would.
 */
export interface MoneyParts {
  /** Everything before the number, in order: sign and/or leading currency ("-", "-US$", "€ -"). */
  lead: string;
  /** The whole part with group separators: "1.044", "1,044". */
  major: string;
  /** Decimal mark and fraction: ",30", ".30". Empty with no fraction digits. */
  minor: string;
  /** Everything after the number, in order: a trailing currency sign (" €"), or sign. */
  trail: string;
  /** "-" when the amount reads as negative, "+" when a plus sign is shown, else "". */
  sign: "-" | "+" | "";
}

export interface MoneyPartsOptions {
  /** Show "+" on positive amounts, as in a change line. */
  signDisplay?: "auto" | "always" | "exceptZero" | "never";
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
  const out: MoneyParts = { lead: "", major: "", minor: "", trail: "", sign: "" };
  // before → number → after. Once past the number every token goes to
  // `trail`, so the joined parts always come back in Intl's order.
  let stage: "before" | "number" | "after" = "before";
  for (const p of parts) {
    if (p.type === "minusSign") out.sign = "-";
    else if (p.type === "plusSign") out.sign = "+";
    const isMajor = p.type === "integer" || p.type === "group";
    const isMinor = p.type === "decimal" || p.type === "fraction";
    if (stage !== "after" && (isMajor || isMinor)) {
      stage = "number";
      if (isMajor) out.major += p.value;
      else out.minor += p.value;
    } else if (stage === "before") {
      out.lead += p.value;
    } else {
      stage = "after";
      out.trail += p.value;
    }
  }
  return out;
}
