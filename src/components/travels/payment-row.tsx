import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Money } from "@/components/money/money";
import type { TravelTransaction } from "@/lib/travels/detect";

/**
 * A payment in a trip. Opening it shows what the merchant name hides: the
 * bank's full description, the city read from it and the exact date.
 */
export function PaymentRow({
  payment: p,
  intlLocale,
}: {
  payment: TravelTransaction;
  intlLocale: string;
}) {
  const t = useTranslations("travels");
  const date = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(intlLocale, { ...options, timeZone: "UTC" }).format(p.bookingDate);
  return (
    <li>
      <details className="group">
        <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 rounded-control px-1 py-2 hover:bg-glass-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand [&::-webkit-details-marker]:hidden">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-callout font-medium text-ink-1">
              {p.merchantName ?? p.rawDescription}
            </span>
            <span className="block text-subhead text-ink-2">
              {date({ day: "numeric", month: "short" })}
            </span>
          </span>
          <Money
            cents={p.amountCents}
            currency={p.currency}
            intlLocale={intlLocale}
            className="shrink-0 text-callout font-semibold"
          />
          <ChevronDown
            aria-hidden
            className="size-4 shrink-0 text-ink-3 transition-transform duration-(--dur-2) group-open:rotate-180"
          />
        </summary>
        <dl className="mb-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 rounded-control bg-nest px-3.5 py-3 text-subhead">
          <Detail label={t("detailDescription")}>{p.rawDescription}</Detail>
          {p.city ? <Detail label={t("city")}>{p.city}</Detail> : null}
          <Detail label={t("detailDate")}>{date({ dateStyle: "full" })}</Detail>
          <Detail label={t("detailAmount")}>
            <Money
              cents={p.amountCents}
              currency={p.currency}
              intlLocale={intlLocale}
              convert={false}
            />
          </Detail>
        </dl>
      </details>
    </li>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-ink-3">{label}</dt>
      <dd className="m-0 min-w-0 break-words text-ink-1">{children}</dd>
    </>
  );
}
