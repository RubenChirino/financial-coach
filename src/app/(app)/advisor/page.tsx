import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { type CoachTab, CoachTabs } from "@/components/advisor/coach-tabs";
import { DigestFeed } from "@/components/advisor/digest-feed";
import { getAdvisorProviderStateAction } from "@/lib/advisor/actions";
import { messagesWithCharts } from "@/lib/advisor/chat-charts";
import { getConversationMessages, listConversations } from "@/lib/advisor/conversations";
import {
  buildDigest,
  type ChatContextSnapshot,
  getChatContextSnapshot,
} from "@/lib/advisor/digest";
import { draftOwnerFor } from "@/lib/advisor/draft-owner";
import { getCurrentSession } from "@/lib/auth/session";
import { getAccountsTotal } from "@/lib/dashboard/summary";
import { env } from "@/lib/env";
import { formatAmount } from "@/lib/format";
import { getLocale } from "@/lib/i18n/locale";
import { getVisibleInsights } from "@/lib/insights/visible";
import { AdvisorChat } from "./advisor-chat";

export const dynamic = "force-dynamic";

export default async function AdvisorPage({
  searchParams,
}: {
  searchParams?: Promise<{ c?: string; tab?: string }>;
}) {
  const session = await getCurrentSession();
  if (!session) redirect("/lock");

  const sp = (await searchParams) ?? {};
  const activeTab: CoachTab = sp.tab === "chat" ? "chat" : "digest";

  const [t, tDigest, tChat, locale, providerState, accountsTotal] = await Promise.all([
    getTranslations("advisor"),
    getTranslations("advisor.digest"),
    getTranslations("advisor.chat"),
    getLocale(),
    getAdvisorProviderStateAction(),
    getAccountsTotal(session.userId),
  ]);
  const intlLocale = locale === "es" ? "es-ES" : "en-US";
  const currency = accountsTotal.currency;
  const fmt = (cents: number) => formatAmount(cents, currency, intlLocale);

  const tabs = (
    <CoachTabs
      active={activeTab}
      digestLabel={tChat("tabDigest")}
      chatLabel={tChat("tabChat")}
      preserveSearchParams={sp.c ? { c: sp.c } : undefined}
      label={tChat("tabsLabel")}
    />
  );

  if (activeTab === "digest") {
    // Already sorted warnings first.
    const [topInsight] = await getVisibleInsights(session.userId, locale);

    const digest = await buildDigest(
      session.userId,
      // Raw templates: buildDigest fills in counts and amounts itself, and
      // formatting them here without those values fails.
      {
        headlineSaving: tDigest.raw("headlineSaving"),
        headlineFlat: tDigest.raw("headlineFlat"),
        headlineIncomplete: tDigest.raw("headlineIncomplete"),
        headlineEmpty: tDigest.raw("headlineEmpty"),
        itemReviewTitle: tDigest.raw("itemReviewTitle"),
        itemReviewBody: tDigest.raw("itemReviewBody"),
        itemReviewAction: tDigest.raw("itemReviewAction"),
        itemSubsTitle: tDigest.raw("itemSubsTitle"),
        itemSubsBody: tDigest.raw("itemSubsBody"),
        itemSubsAction: tDigest.raw("itemSubsAction"),
        itemTopCatTitle: tDigest.raw("itemTopCatTitle"),
        itemTopCatBody: tDigest.raw("itemTopCatBody"),
        itemTopCatAction: tDigest.raw("itemTopCatAction"),
        itemAllGoodTitle: tDigest.raw("itemAllGoodTitle"),
        itemAllGoodBody: tDigest.raw("itemAllGoodBody"),
        itemAllGoodAction: tDigest.raw("itemAllGoodAction"),
        statSavings: tDigest.raw("statSavings"),
        statSubs: tDigest.raw("statSubs"),
        statAlerts: tDigest.raw("statAlerts"),
        statConfidence: tDigest.raw("statConfidence"),
        confidenceLow: tDigest.raw("confidenceLow"),
        confidenceMedium: tDigest.raw("confidenceMedium"),
        confidenceHigh: tDigest.raw("confidenceHigh"),
      },
      fmt,
    );

    const todayLabel = new Intl.DateTimeFormat(intlLocale, {
      weekday: "long",
      day: "numeric",
      month: "long",
    }).format(new Date());

    return (
      <div className="mx-auto max-w-6xl">
        <header className="mb-4 flex items-center justify-between gap-2">
          <div>
            <h1 className="text-display font-semibold tracking-tight text-ink-1">{t("title")}</h1>
            {env().AUTH_MODE !== "oauth" && (
              <p className="mt-1 text-caption text-ink-3">
                {providerState.isLocal
                  ? t("providerLocal", { model: providerState.model })
                  : t("providerCloud", {
                      provider: providerState.provider,
                      model: providerState.model,
                    })}
              </p>
            )}
          </div>
        </header>
        {tabs}
        <DigestFeed
          digest={digest}
          todayLabel={todayLabel}
          topInsightKey={topInsight?.key ?? null}
          strings={{
            eyebrow: tDigest("eyebrow"),
            brief: tDigest("brief"),
            discuss: tDigest("discuss"),
            markResolved: tDigest("markResolved"),
            markResolvedDone: tDigest("markResolvedDone"),
            markResolvedNone: tDigest("markResolvedNone"),
          }}
          emptyTitle={tDigest("emptyTitle")}
          emptyBody={tDigest("emptyBody")}
          emptyAction={tDigest("emptyAction")}
        />
      </div>
    );
  }

  // Chat tab
  // `c=new` starts an empty conversation; no `c` opens the latest one.
  const startNew = sp.c === "new";
  const requestedId = sp.c && !startNew ? Number(sp.c) : null;
  const safeRequested = requestedId && Number.isFinite(requestedId) ? requestedId : null;
  const [conversations, contextSnapshot] = await Promise.all([
    listConversations(session.userId),
    getChatContextSnapshot(session.userId),
  ]);
  const activeId = startNew ? null : (safeRequested ?? conversations[0]?.id ?? null);
  const activeMessages = activeId
    ? await messagesWithCharts(
        session.userId,
        await getConversationMessages(session.userId, activeId),
        locale === "en" ? "en" : "es",
      )
    : [];

  const context: ChatContextSnapshot = contextSnapshot;
  const owner = await draftOwnerFor(session);
  const suggestions = [tChat("suggestion1"), tChat("suggestion2"), tChat("suggestion3")];

  return (
    <div className="mx-auto max-w-6xl">
      <header className="mb-4 flex items-center justify-between gap-2">
        <div>
          <h1 className="text-display font-semibold tracking-tight text-ink-1">{t("title")}</h1>
          <p className="mt-1 text-caption text-ink-3">
            {providerState.isLocal
              ? t("providerLocal", { model: providerState.model })
              : t("providerCloud", {
                  provider: providerState.provider,
                  model: providerState.model,
                })}
          </p>
        </div>
      </header>
      {tabs}
      <AdvisorChat
        locale={locale}
        conversations={conversations}
        activeConversationId={activeId}
        initialMessages={activeMessages.map((m) => ({
          id: String(m.id),
          role: m.role,
          parts: m.parts,
        }))}
        providerState={providerState}
        isGuest={session.isGuest === true}
        context={context}
        suggestions={suggestions}
        draftOwner={owner}
        labels={{
          empty: t("empty"),
          placeholder: t("placeholder"),
          send: t("send"),
          sending: t("sending"),
          stop: t("stop"),
          newChat: t("newChat"),
          deleteChat: t("deleteChat"),
          confirmDelete: t("confirmDelete"),
          consentTitle: t("consentTitle"),
          // Raw: the chat fills in {provider} itself.
          consentBody: t.raw("consentBody"),
          consentAccept: t("consentAccept"),
          consentCancel: t("consentCancel"),
          errorRequest: t("errorRequest"),
          errorGuest: t("errorGuest"),
          contextOn: tChat("contextOn"),
          tryAsking: tChat("tryAsking"),
          whoReceives: tChat("whoReceives"),
          online: tChat("online"),
          coachName: tChat("coachName"),
          conversationsHeading: tChat("conversationsHeading"),
        }}
      />
    </div>
  );
}
