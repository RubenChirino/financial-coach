"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { updateCurrencyAction } from "@/lib/settings/actions";
import { SUPPORTED_CURRENCIES } from "@/lib/settings/constants";

export function CurrencySelector({
  current,
  label,
  hintLabel,
}: {
  current: string;
  label: string;
  hintLabel: string;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  function onChange(e: React.ChangeEvent<HTMLSelectElement>) {
    const value = e.target.value;
    startTransition(async () => {
      await updateCurrencyAction(value);
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor="currency-select" className="text-subhead font-medium text-ink-1">
        {label}
      </label>
      <select
        id="currency-select"
        value={current}
        onChange={onChange}
        disabled={isPending}
        className="w-fit rounded-control border border-stroke bg-glass-1 px-3 py-2 text-subhead text-ink-1 disabled:opacity-50"
      >
        {SUPPORTED_CURRENCIES.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
      <p className="text-caption text-ink-3">{hintLabel}</p>
    </div>
  );
}
