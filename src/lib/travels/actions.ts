"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db } from "@/db/client";
import { users } from "@/db/schema";
import { unlessRemoved } from "@/lib/auth/removed";
import { getCurrentSession } from "@/lib/auth/session";
import { getUser, updateUserHomeLocation } from "@/lib/auth/user";
import {
  type LlmHandle,
  llmRefusalCode,
  recheckEachSend,
  resolveModelForUser,
} from "@/lib/llm/gateway";
import { generateCity, getCityLabels, upsertCity } from "./city";
import { countryName } from "./countries";
import { listTravels } from "./detect";
import { type CityBatchResult, countTravelCities, resolveCityBatch } from "./sync";

export interface CityActionResult {
  ok: boolean;
  city?: string | null;
  error?: string;
}

const MAX_CITY_LEN = 60;

async function loadUser(userId: number) {
  return db.query.users.findFirst({ where: eq(users.id, userId) });
}

/** Save a user-typed city for a trip. Empty/blank clears nothing — use a value. */
export async function setCityAction(tripKey: string, city: string): Promise<CityActionResult> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, error: "unauthenticated" };
  if (session.isGuest) return { ok: false, error: "guestReadOnly" };

  const trimmed = city.trim();
  if (!trimmed || trimmed.length > MAX_CITY_LEN) {
    return { ok: false, error: "invalidCity" };
  }

  return unlessRemoved(async () => {
    await upsertCity(session.userId, tripKey, trimmed, "user");
    revalidatePath("/travels");
    return { ok: true, city: trimmed };
  });
}

/**
 * Guess a trip's city with the LLM and cache it. The gateway enforces cloud
 * consent and the quota. Never overwrites a city the user typed.
 */
export async function guessCityAction(tripKey: string): Promise<CityActionResult> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, error: "unauthenticated" };
  if (session.isGuest) return { ok: false, error: "guestReadOnly" };

  const user = await loadUser(session.userId);
  if (!user) return { ok: false, error: "userNotFound" };
  if (!user.homeCountry) return { ok: false, error: "homeNotSet" };

  // A city the user set by hand always wins — don't spend an LLM call.
  const existing = await getCityLabels(session.userId, [tripKey]);
  if (existing.get(tripKey)?.source === "user") {
    return { ok: true, city: existing.get(tripKey)?.city ?? null };
  }

  const trip = (
    await listTravels({
      userId: session.userId,
      homeCountry: user.homeCountry,
      homeCity: user.homeCity,
    })
  ).find((t) => t.tripKey === tripKey);
  if (!trip) return { ok: false, error: "tripNotFound" };

  let llm: LlmHandle;
  try {
    llm = await resolveModelForUser(session.userId, "travel-city");
  } catch (err) {
    const refusal = llmRefusalCode(err);
    if (refusal) return { ok: false, error: refusal };
    throw err;
  }
  const city = await generateCity({
    llm,
    country: countryName(trip.countryCode, "en"),
    currency: trip.currency,
    merchantNames: trip.merchantNames,
  });

  return unlessRemoved(async () => {
    if (city) await upsertCity(session.userId, tripKey, city, "ai");
    revalidatePath("/travels");
    return { ok: true, city };
  });
}

export interface TravelCountResult {
  ok: boolean;
  count?: number;
  error?: string;
}

/** How many places the "detect trips" run will scan — sizes the progress bar. */
export async function countTravelCitiesAction(): Promise<TravelCountResult> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, error: "unauthenticated" };
  const user = await loadUser(session.userId);
  if (!user?.homeCountry) return { ok: true, count: 0 };
  try {
    return { ok: true, count: await countTravelCities(session.userId) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "failed" };
  }
}

export interface TravelBatchResult extends Partial<CityBatchResult> {
  ok: boolean;
  error?: string;
}

/**
 * Resolve one forward batch of places to countries (caching them) so newly
 * detected foreign payments surface as trips. Called in a loop by the
 * background "detect trips" card. Uses the LLM when available/consented; the
 * home country biases it so home-country towns aren't sent abroad.
 */
export async function resolveTravelCitiesBatchAction(opts: {
  afterKey?: string;
  limit?: number;
}): Promise<TravelBatchResult> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, error: "unauthenticated" };
  if (session.isGuest) return { ok: false, error: "guestReadOnly" };

  const user = await loadUser(session.userId);
  if (!user) return { ok: false, error: "userNotFound" };
  if (!user.homeCountry) return { ok: true, scanned: 0, resolved: 0, hasMore: false };

  // Without consent or quota the run still completes, resolving nothing. A
  // batch sends its places in groups: each group after the first asks again,
  // so a revoke during the batch stops the rest (they stay unresolved).
  const llm = () =>
    resolveModelForUser(session.userId, "travel-places").then(
      (handle) => recheckEachSend(handle, session.userId),
      (err: unknown) => {
        if (llmRefusalCode(err)) return null;
        throw err;
      },
    );

  try {
    const res = await resolveCityBatch({
      userId: session.userId,
      afterKey: opts.afterKey,
      limit: opts.limit,
      llm,
      homeCountry: user.homeCountry,
    });
    if (!res.hasMore) revalidatePath("/travels");
    return { ok: true, ...res };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "failed" };
  }
}

export interface HomeLocationResult {
  ok: boolean;
  error?: string;
}

/** Persist the user's home city + country (ISO alpha-2). Country is required. */
export async function setHomeLocationAction(
  city: string,
  countryCode: string,
): Promise<HomeLocationResult> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, error: "unauthenticated" };
  if (session.isGuest) return { ok: false, error: "guestReadOnly" };

  const cc = countryCode.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(cc)) return { ok: false, error: "invalidCountry" };
  const trimmedCity = city.trim().slice(0, MAX_CITY_LEN) || null;

  const user = await getUser();
  if (!user) return { ok: false, error: "userNotFound" };

  await updateUserHomeLocation(user.id, trimmedCity, cc);
  revalidatePath("/travels");
  revalidatePath("/settings");
  return { ok: true };
}
