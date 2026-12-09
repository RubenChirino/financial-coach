import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { intlLocaleFor } from "@/lib/i18n/intl";
import { getLocale } from "@/lib/i18n/locale";
import { KitGallery } from "./kit-gallery";

export const metadata: Metadata = { title: "Tides kit", robots: { index: false } };

/**
 * Every Tides component on one page, with fictional data, for building and
 * reviewing screens. Development only: production builds answer 404.
 */
export default async function KitPage() {
  if (process.env.NODE_ENV === "production") notFound();
  const locale = await getLocale();
  return <KitGallery intlLocale={intlLocaleFor(locale)} />;
}
