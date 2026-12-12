"use client";

import { NextIntlClientProvider, useLocale, useMessages } from "next-intl";
import type { ReactNode } from "react";

/**
 * Gives one page's client components a namespace the rest of the app doesn't
 * need (`PAGE_MESSAGE_PATHS`), on top of the messages every page has. The
 * page passes it from the server: `messages={{ import: messages.import }}`.
 */
export function PageMessages({
  messages,
  children,
}: {
  messages: Partial<ReturnType<typeof useMessages>>;
  children: ReactNode;
}) {
  const shared = useMessages();
  return (
    <NextIntlClientProvider locale={useLocale()} messages={{ ...shared, ...messages }}>
      {children}
    </NextIntlClientProvider>
  );
}
