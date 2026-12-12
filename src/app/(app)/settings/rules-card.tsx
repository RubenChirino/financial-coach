"use client";

import { ArrowRight, Loader2, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState, useTransition } from "react";
import { CategoryIcon } from "@/components/category-icon";
import {
  deleteUserRuleAction,
  listUserRulesAction,
  type UserRule,
} from "@/lib/categorize/rules-actions";

/**
 * Lists the user's learned category rules ("always categorise X as Y") with a
 * delete affordance. Rules are created from the transactions list via the
 * category picker's "Always" offer; this card is where they're reviewed/removed.
 */
export function RulesCard() {
  const t = useTranslations("settings");
  const locale = useLocale();
  const [rules, setRules] = useState<UserRule[] | null>(null);
  const [, startDelete] = useTransition();

  useEffect(() => {
    void listUserRulesAction().then(setRules);
  }, []);

  function remove(id: number) {
    setRules((prev) => prev?.filter((r) => r.id !== id) ?? null);
    startDelete(async () => {
      await deleteUserRuleAction(id);
    });
  }

  if (rules === null) {
    return (
      <div className="flex items-center gap-2 text-subhead text-ink-3">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> {t("rulesLoading")}
      </div>
    );
  }

  if (rules.length === 0) {
    return <p className="text-subhead text-ink-3">{t("rulesEmpty")}</p>;
  }

  return (
    <ul className="space-y-2">
      {rules.map((r) => {
        const name = locale === "es" ? r.categoryNameEs : r.categoryNameEn;
        return (
          <li
            key={r.id}
            className="flex items-center gap-2 rounded-control border border-stroke bg-glass-1 px-3 py-2 text-subhead"
          >
            <span className="truncate font-medium">{r.matchPattern}</span>
            <ArrowRight className="h-3.5 w-3.5 shrink-0 text-ink-3" aria-hidden />
            <span
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-caption font-medium"
              style={{ backgroundColor: `${r.categoryColor}22`, color: r.categoryColor }}
            >
              <CategoryIcon icon={r.categoryIcon} className="h-3 w-3" strokeWidth={2} />
              {name}
            </span>
            <button
              type="button"
              onClick={() => remove(r.id)}
              aria-label={t("rulesDelete")}
              title={t("rulesDelete")}
              className="ml-auto rounded-chip p-1 text-ink-3 hover:bg-nest hover:text-loss"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
