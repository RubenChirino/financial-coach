"use server";

import { revalidatePath } from "next/cache";
import { getCurrentSession } from "@/lib/auth/session";
import { getUser, updateUserCurrency, updateUserDigestOptIn, updateUserLlm } from "@/lib/auth/user";
import { env } from "@/lib/env";
import type { LlmProvider } from "@/lib/llm/provider";

export async function updateCurrencyAction(currency: string): Promise<void> {
  const session = await getCurrentSession();
  if (!session) throw new Error("Not authenticated");
  if (session.isGuest) throw new Error("guestReadOnly");

  const upper = currency.toUpperCase();
  if (!/^[A-Z]{3}$/.test(upper)) {
    throw new Error("Invalid currency code");
  }

  const user = await getUser();
  if (!user) throw new Error("User not found");

  await updateUserCurrency(user.id, upper);
  revalidatePath("/settings");
  revalidatePath("/");
}

const VALID_PROVIDERS: LlmProvider[] = ["ollama", "anthropic", "openai", "google"];

export async function updateLlmAction(provider: string, model: string): Promise<void> {
  const session = await getCurrentSession();
  if (!session) throw new Error("Not authenticated");
  if (session.isGuest) throw new Error("guestReadOnly");

  if (!VALID_PROVIDERS.includes(provider as LlmProvider)) {
    throw new Error("Invalid provider");
  }
  const trimmedModel = model.trim();
  if (!trimmedModel) throw new Error("Model cannot be empty");

  const user = await getUser();
  if (!user) throw new Error("User not found");

  // A consent covers the model it was given for; another choice asks again,
  // except in hosted mode, where signing in is the consent.
  await updateUserLlm(user.id, provider as LlmProvider, trimmedModel, {
    impliedConsent: env().AUTH_MODE === "oauth",
  });
  revalidatePath("/settings");
  revalidatePath("/advisor");
}

export async function updateDigestOptInAction(optIn: boolean): Promise<void> {
  const session = await getCurrentSession();
  if (!session) throw new Error("Not authenticated");
  if (session.isGuest) throw new Error("guestReadOnly");

  const user = await getUser();
  if (!user) throw new Error("User not found");

  await updateUserDigestOptIn(user.id, optIn);
  revalidatePath("/settings");
}
