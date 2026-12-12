import { Money } from "@/components/money/money";
import { SensitiveText } from "@/components/money/sensitive-text";

/**
 * An amount in the subscription's own currency. One whose currency isn't
 * known is a bare number: giving it the home currency's sign would be a guess.
 */
export function SubscriptionAmount({
  cents,
  currency,
  intlLocale,
}: {
  cents: number;
  currency: string | null;
  intlLocale: string;
}) {
  if (currency) return <Money cents={cents} currency={currency} intlLocale={intlLocale} />;
  const digits = { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  return (
    <SensitiveText className="tnum">
      {new Intl.NumberFormat(intlLocale, digits).format(cents / 100)}
    </SensitiveText>
  );
}
