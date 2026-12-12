import { House, Plane, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { BarList } from "@/components/charts/bar-list";
import { ChartFrame } from "@/components/charts/chart-frame";
import { Timeline } from "@/components/charts/timeline";
import { WorldMap } from "@/components/charts/world-map";
import { HeroAmount } from "@/components/money/hero-amount";
import { Money } from "@/components/money/money";
import { NoDataState } from "@/components/no-data-state";
import { CityEditor } from "@/components/travels/city-editor";
import { HomeLocationForm } from "@/components/travels/home-location-form";
import { SyncButton } from "@/components/travels/sync-button";
import { TripCard } from "@/components/travels/trip-card";
import { TripDetail } from "@/components/travels/trip-detail";
import { TripSheet } from "@/components/travels/trip-sheet";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { GlassCard } from "@/components/ui/glass-card";
import { hasFinancialData } from "@/lib/accounts/has-data";
import { getAdvisorProviderStateAction } from "@/lib/advisor/actions";
import { getCurrentSession } from "@/lib/auth/session";
import { getUser } from "@/lib/auth/user";
import { intlLocaleFor } from "@/lib/i18n/intl";
import { getLocale } from "@/lib/i18n/locale";
import { aggregateTravelsByCountry } from "@/lib/travels/aggregate";
import { getCityLabels } from "@/lib/travels/city";
import { countryName, countryOptions, flagFromCode } from "@/lib/travels/countries";
import { listTravels, type Travel } from "@/lib/travels/detect";
import { inferHomeLocation } from "@/lib/travels/sync";
import { tripsInHome } from "@/lib/travels/totals";
import {
  spendByPlace,
  spendUnknown,
  type TripStats,
  timelineRange,
  tripTotals,
} from "@/lib/travels/trip-stats";

export const dynamic = "force-dynamic";

/** Places in the spending card; the trip list below has every one. */
const MAX_PLACES = 6;

/** "Italy" for a trip abroad, "Galicia, Spain" for one inside the home country. */
function placeLabel(trip: Pick<Travel, "countryCode" | "region">, locale: string): string {
  const country = countryName(trip.countryCode, locale);
  return trip.region ? `${trip.region}, ${country}` : country;
}

export default async function TravelsPage({
  searchParams,
}: {
  searchParams?: Promise<{ id?: string }>;
}) {
  const session = await getCurrentSession();
  if (!session) redirect("/lock");
  const { userId, isGuest } = session;
  const sp = (await searchParams) ?? {};

  const [t, locale, user, hasData] = await Promise.all([
    getTranslations("travels"),
    getLocale(),
    getUser(),
    hasFinancialData(userId),
  ]);
  const intlLocale = intlLocaleFor(locale);

  // Finding trips needs transactions; asking where the user lives before
  // there are any to classify would be a dead end.
  if (!hasData) {
    return (
      <Screen>
        <NoDataState Icon={Plane} title={t("noDataTitle")} description={t("noDataBody")} />
      </Screen>
    );
  }

  let homeCountry = user?.homeCountry ?? null;
  let homeCity = user?.homeCity ?? null;
  if (!homeCountry) {
    const guess = await inferHomeLocation(userId);
    if (!isGuest || !guess.countryCode) {
      // Nothing to guess from, and a guest can't save a home.
      if (isGuest) {
        return (
          <Screen>
            <EmptyState Icon={House} title={t("homeTitle")} description={t("homeGuest")} />
          </Screen>
        );
      }
      return (
        <Screen>
          <GlassCard className="max-w-2xl space-y-5">
            <div>
              <h2 className="text-title text-ink-1">{t("homeTitle")}</h2>
              <p className="mt-1 text-callout text-ink-2">{t("homeBody")}</p>
            </div>
            <HomeLocationForm
              initialCity={guess.city}
              initialCountry={guess.countryCode}
              countryOptions={countryOptions(locale)}
              saveLabel={t("homeConfirm")}
            />
          </GlassCard>
        </Screen>
      );
    }
    // A guest can't save a home, so the guess stands in for it.
    homeCountry = guess.countryCode;
    homeCity = guess.city;
  }

  const homeCountryName = countryName(homeCountry, locale);
  const travels = await listTravels({ userId, homeCountry, homeCity });

  if (travels.length === 0) {
    return (
      <Screen>
        <EmptyState
          Icon={Plane}
          title={t("emptyTitle")}
          description={t("emptyBody", { country: homeCountryName })}
          action={isGuest ? undefined : <SyncButton primary />}
        />
      </Screen>
    );
  }

  const [{ home, trips }, labels, providerState] = await Promise.all([
    tripsInHome(userId, travels),
    getCityLabels(
      userId,
      travels.map((tr) => tr.tripKey),
    ),
    getAdvisorProviderStateAction(),
  ]);
  const dates = new Intl.DateTimeFormat(intlLocale, { dateStyle: "medium", timeZone: "UTC" });
  const cityOf = (trip: Travel) => labels.get(trip.tripKey)?.city ?? trip.city ?? null;
  /** "Lisbon" over "Portugal · 13–17 Jul 2026"; just the dates when no city is known. */
  const naming = (trip: Travel) => {
    const city = cityOf(trip);
    const place = placeLabel(trip, locale);
    const range = dates.formatRange(trip.startDate, trip.endDate);
    return { title: city ?? place, subtitle: city ? `${place} · ${range}` : range };
  };
  const selected = sp.id ? trips.find(({ trip }) => trip.tripKey === sp.id) : undefined;

  return (
    <Screen>
      <Summary trips={trips} home={home} intlLocale={intlLocale}>
        {isGuest ? null : <SyncButton />}
        <Button asChild size="sm" variant="ghost">
          <Link href="/settings">
            <House aria-hidden />
            {t("homeBadge", { city: homeCity ?? homeCountryName, country: homeCountryName })}
          </Link>
        </Button>
      </Summary>

      <VisitedMap travels={travels} homeCountry={homeCountry} locale={locale} />

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
        <TripTimeline
          trips={travels.map((trip) => ({ trip, label: naming(trip).title }))}
          intlLocale={intlLocale}
        />
        <Places trips={trips} home={home} locale={locale} intlLocale={intlLocale} />
      </div>

      <section aria-labelledby="all-trips">
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <h2 id="all-trips" className="text-title text-ink-1">
            {t("allTrips")}
          </h2>
          <span className="text-callout text-ink-2">{t("tripCount", { count: trips.length })}</span>
        </div>
        <ul className="m-0 grid list-none grid-cols-1 gap-4 p-0 md:grid-cols-2 xl:grid-cols-3">
          {trips.map(({ trip, stats }) => (
            <li key={trip.tripKey} className="min-w-0 [&>a]:h-full">
              <TripCard
                tripKey={trip.tripKey}
                flag={trip.flag}
                {...naming(trip)}
                payments={trip.txCount}
                stats={stats}
                currency={home}
                intlLocale={intlLocale}
              />
            </li>
          ))}
        </ul>
        <p className="mt-4 max-w-3xl text-subhead text-ink-3">
          {t("limitationNote", { country: homeCountryName })}
        </p>
      </section>

      {selected ? (
        <TripSheet
          key={selected.trip.tripKey}
          tripKey={selected.trip.tripKey}
          flag={selected.trip.flag}
          {...naming(selected.trip)}
        >
          <TripDetail {...selected} currency={home} intlLocale={intlLocale}>
            {isGuest ? null : (
              <CityEditor
                tripKey={selected.trip.tripKey}
                initialCity={cityOf(selected.trip)}
                initialSource={labels.get(selected.trip.tripKey)?.source ?? null}
                aiAvailable={!providerState.consentNeeded}
              />
            )}
          </TripDetail>
        </TripSheet>
      ) : null}
    </Screen>
  );
}

function Screen({ children }: { children: ReactNode }) {
  return <div className="mx-auto max-w-6xl space-y-6">{children}</div>;
}

type TripWithStats = { trip: Travel; stats: TripStats };

/** What every trip cost together, and how much travelling that was. */
async function Summary({
  trips,
  home,
  intlLocale,
  children,
}: {
  trips: TripWithStats[];
  home: string;
  intlLocale: string;
  children: ReactNode;
}) {
  const t = await getTranslations("travels");
  const { daysAway, spentCents, perDayCents, unconverted } = tripTotals(trips);
  // No payment on any trip could be converted: there is no total to show.
  const unknown = spendUnknown({ spentCents, unconverted });
  const places = spendByPlace(trips).length;
  return (
    <section aria-labelledby="trips-total" className="space-y-4">
      <div>
        <h2 id="trips-total" className="text-callout font-medium text-ink-2">
          {t("spentOnTrips")}
        </h2>
        {unknown ? (
          <p className="text-display text-ink-3">{t("noRateShort")}</p>
        ) : (
          <HeroAmount cents={spentCents} currency={home} intlLocale={intlLocale} />
        )}
        <p className="mt-1 text-callout text-ink-2">
          {t("tripCount", { count: trips.length })} · {t("placeCount", { count: places })} ·{" "}
          {t("daysAwayCount", { count: daysAway })} ·{" "}
          {t.rich("perDayShort", {
            amt: () =>
              unknown ? (
                <span className="font-semibold text-ink-1">{t("noRateShort")}</span>
              ) : (
                <Money
                  cents={perDayCents}
                  currency={home}
                  intlLocale={intlLocale}
                  round
                  className="font-semibold text-ink-1"
                />
              ),
          })}
        </p>
        {unconverted.length > 0 ? (
          <p className="mt-2 flex items-start gap-2 text-subhead text-ink-2">
            <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
            {t("unconverted", { currencies: unconverted.join(", ") })}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </section>
  );
}

/** A year of trips on one line of months. */
async function TripTimeline({
  trips,
  intlLocale,
}: {
  trips: { trip: Travel; label: string }[];
  intlLocale: string;
}) {
  const t = await getTranslations("travels");
  const now = new Date();
  const range = timelineRange(
    trips.map(({ trip }) => trip),
    now,
  );
  const months = new Intl.DateTimeFormat(intlLocale, {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  return (
    <GlassCard>
      <h2 className="text-headline text-ink-1">{t("timelineTitle")}</h2>
      <p className="mb-4 text-subhead text-ink-2">
        {months.formatRange(Date.parse(range.from), Date.parse(range.to))}
      </p>
      <ChartFrame title={t("timelineTitle")} readable>
        <Timeline
          items={trips.map(({ trip, label }) => ({
            key: trip.tripKey,
            label,
            start: trip.startDate.toISOString().slice(0, 10),
            end: trip.endDate.toISOString().slice(0, 10),
            tone: "hub",
            href: `/travels?id=${encodeURIComponent(trip.tripKey)}`,
            scroll: false,
            replace: true,
          }))}
          from={range.from}
          to={range.to}
          today={range.current ? now.toISOString().slice(0, 10) : undefined}
          todayLabel={t("today")}
          intlLocale={intlLocale}
        />
      </ChartFrame>
    </GlassCard>
  );
}

/** Every country with a trip, shaded by how many, each linking to its latest trip. */
async function VisitedMap({
  travels,
  homeCountry,
  locale,
}: {
  travels: Travel[];
  homeCountry: string;
  locale: string;
}) {
  const t = await getTranslations("travels");
  const visits = aggregateTravelsByCountry(travels);
  // The latest trip per country: `travels` comes newest first.
  const latest = new Map<string, string>();
  for (const trip of travels) {
    const code = trip.countryCode.toUpperCase();
    if (!latest.has(code)) latest.set(code, trip.tripKey);
  }
  const describe = (v: (typeof visits)[number]) =>
    `${countryName(v.countryCode, locale)} · ${t("tripCount", { count: v.trips })} · ${t("days", { count: v.days })}`;
  return (
    <GlassCard>
      <ChartFrame
        title={t("mapTitle")}
        showTitle
        readable
        summary={t("mapSummary", { count: visits.length })}
        table={{
          columns: [t("mapCountry"), t("mapTrips"), t("mapDays")],
          // Linked here too: the map's own links are hidden from screen readers
          // and the keyboard.
          rows: visits.map((v) => {
            const key = latest.get(v.countryCode.toUpperCase());
            const name = countryName(v.countryCode, locale);
            return {
              key: v.countryCode,
              cells: [
                key ? (
                  <Link
                    key="country"
                    href={`/travels?id=${encodeURIComponent(key)}`}
                    replace
                    scroll={false}
                    className="underline-offset-2 hover:underline"
                  >
                    {name}
                  </Link>
                ) : (
                  name
                ),
                v.trips,
                v.days,
              ],
            };
          }),
        }}
      >
        <WorldMap
          className="mt-4"
          home={homeCountry}
          homeLabel={t("mapHome")}
          legend={[t("mapFewer"), t("mapMore")]}
          countries={visits.map((v) => {
            const key = latest.get(v.countryCode.toUpperCase());
            return {
              code: v.countryCode,
              value: v.trips,
              title: describe(v),
              href: key ? `/travels?id=${encodeURIComponent(key)}` : undefined,
              replace: true,
            };
          })}
        />
      </ChartFrame>
    </GlassCard>
  );
}

/** Where the money went: a bar per country, or per region at home. */
async function Places({
  trips,
  home,
  locale,
  intlLocale,
}: {
  trips: TripWithStats[];
  home: string;
  locale: string;
  intlLocale: string;
}) {
  const t = await getTranslations("travels");
  const places = spendByPlace(trips);
  const more = places.length - MAX_PLACES;
  return (
    <GlassCard>
      <ChartFrame title={t("placesTitle")} showTitle readable>
        <BarList
          className="mt-3"
          items={places.slice(0, MAX_PLACES).map((p) => ({
            key: p.key,
            label: (
              <>
                <span aria-hidden>{flagFromCode(p.countryCode)}</span> {placeLabel(p, locale)}
              </>
            ),
            sub: `${t("tripCount", { count: p.trips })} · ${t("days", { count: p.days })}`,
            value: p.spentCents,
            display: spendUnknown(p) ? (
              t("noRateShort")
            ) : (
              <Money cents={p.spentCents} currency={home} intlLocale={intlLocale} />
            ),
          }))}
        />
      </ChartFrame>
      {more > 0 ? (
        <p className="mt-3 text-subhead text-ink-2">{t("morePlaces", { count: more })}</p>
      ) : null}
    </GlassCard>
  );
}
