import "server-only";

import { getTranslations } from "next-intl/server";
import type { TourStep } from "@/components/tour-button";

/** Where a step points; without `element` it is a centred card. */
export type TourAnchor = Pick<TourStep, "element" | "side" | "align">;

/**
 * A page's guided tour: its anchors joined with the copy under
 * `tours.<page>.<n>`, counting from 1. The copy stays on the server; only
 * the page that shows a tour sends its own steps to the browser.
 */
export async function getTour(page: string, anchors: readonly TourAnchor[]) {
  const t = await getTranslations("tours");
  return {
    label: t("label"),
    steps: anchors.map(
      (anchor, i): TourStep => ({
        ...anchor,
        title: t(`${page}.${i + 1}.title`),
        description: t(`${page}.${i + 1}.body`),
      }),
    ),
  };
}
