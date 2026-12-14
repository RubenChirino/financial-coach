import "server-only";

import { and, eq } from "drizzle-orm";
import NextAuth, { type DefaultSession } from "next-auth";
import type { JWT } from "next-auth/jwt";
import GitHub from "next-auth/providers/github";
import Google from "next-auth/providers/google";
import MicrosoftEntraId from "next-auth/providers/microsoft-entra-id";
import { db } from "@/db/client";
import { users } from "@/db/schema";
import { generateDataKey, generateSalt } from "@/lib/crypto";
import { env } from "@/lib/env";
import { consentCovers, resolveProvider, type UserPrefs } from "@/lib/llm/provider";
import { oauthKeySource, resolveDataKey } from "./keys";

/**
 * Auth.js v5 configuration for OAuth mode.
 *
 * Strategy: JWT-based sessions, no Auth.js DB adapter.
 *
 * Why JWT and not the DB adapter?
 *   - Serverless friendliness: no DB round-trip on every request to read the
 *     session row, just JWT verification with `AUTH_SECRET`.
 *   - Our `users` table is the source of truth for identity. The JWT only
 *     needs to carry `userId` (our internal int PK); everything else (email,
 *     name, image, language, llm prefs) is queried from the DB on demand.
 *
 * First-time sign-in:
 *   - `signIn` callback verifies email is present and (for Google) verified.
 *   - If no `users` row matches the email, we create one with a fresh
 *     `encryptionSalt`. PIN columns stay NULL.
 *
 * Subsequent sign-ins:
 *   - The same `users` row is reused by email lookup.
 *   - `jwt` callback stamps `userId` onto the token on first call after sign-in
 *     so downstream `auth()` / `session()` returns it without a DB hit.
 *
 * Module augmentation at the bottom of this file extends the `Session` and
 * `JWT` types with our `userId` field for typesafe consumption.
 */

// Pull env values into module-scope constants so Auth.js doesn't choke on
// missing values at construction. In local mode, AUTH_SECRET / client IDs are
// expected to be empty — the [...nextauth] route is unreachable so this code
// path is never exercised.
const e = env();

const providers = [];
if (e.GOOGLE_CLIENT_ID && e.GOOGLE_CLIENT_SECRET) {
  providers.push(
    Google({
      clientId: e.GOOGLE_CLIENT_ID,
      clientSecret: e.GOOGLE_CLIENT_SECRET,
      // Force account selection on every sign-in so multi-account users get a
      // chooser instead of silent reuse of the last selection.
      authorization: { params: { prompt: "select_account" } },
    }),
  );
}
if (e.MICROSOFT_CLIENT_ID && e.MICROSOFT_CLIENT_SECRET) {
  providers.push(
    MicrosoftEntraId({
      clientId: e.MICROSOFT_CLIENT_ID,
      clientSecret: e.MICROSOFT_CLIENT_SECRET,
      issuer: `https://login.microsoftonline.com/${e.MICROSOFT_TENANT_ID}/v2.0`,
    }),
  );
}
if (e.GITHUB_CLIENT_ID && e.GITHUB_CLIENT_SECRET) {
  providers.push(
    GitHub({
      clientId: e.GITHUB_CLIENT_ID,
      clientSecret: e.GITHUB_CLIENT_SECRET,
    }),
  );
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  secret: e.AUTH_SECRET ?? "auth-mode-not-enabled",
  // Session lifetime: 24 hours with sliding renewal every 6 hours.
  //
  // Why shorter than the Auth.js default (30d) and our previous 7d:
  //   - This app reads encrypted bank data. A stolen session JWT is enough
  //     to view all transactions until expiry.
  //   - Trade-off: users who don't open the app daily will be asked to
  //     sign in again. That's the right default for financial data — same
  //     posture as banks themselves.
  //   - `updateAge` controls sliding: once a user is active inside a 24h
  //     window, the session is silently refreshed (no re-login) every 6h.
  //     Idle for >24h → next visit requires sign-in.
  session: {
    strategy: "jwt",
    maxAge: 60 * 60 * 24, // 24 hours
    updateAge: 60 * 60 * 6, // sliding refresh every 6h of activity
  },
  pages: {
    signIn: "/lock",
    signOut: "/lock",
    error: "/lock",
  },
  providers,

  callbacks: {
    /**
     * Verify the OAuth profile is acceptable, and find-or-create the matching
     * `users` row. Returning `false` rejects the sign-in.
     */
    async signIn({ user, account, profile }) {
      const email = user.email?.toLowerCase();
      if (!email) return false;

      const provider = account?.provider;
      if (!provider) return false;

      // Google exposes `email_verified` on the profile — reject unverified
      // accounts to avoid account takeover via temporarily-claimed email.
      if (provider === "google") {
        const verified = (profile as { email_verified?: boolean } | undefined)?.email_verified;
        if (verified === false) return false;
      }

      const existing = await db.query.users.findFirst({
        where: eq(users.email, email),
      });
      if (existing) {
        // Account-binding check. Auto-linking two OAuth identities purely
        // because they report the same address is an account-takeover path:
        // not every provider guarantees the address is verified, so an
        // attacker who registers the victim's email with a *different*
        // provider would otherwise land straight in the victim's account.
        //
        // Rows created before this column existed carry NULL — accept those
        // once and stamp the provider so the binding applies from then on.
        if (existing.oauthProvider == null) {
          await db
            .update(users)
            .set({ oauthProvider: provider, updatedAt: new Date() })
            .where(eq(users.id, existing.id));
          return true;
        }
        return existing.oauthProvider === provider;
      }

      // First sign-in for this email: provision a fresh user row. PIN columns
      // stay NULL — this user authenticates exclusively via OAuth. The user
      // gets a random data key, wrapped under the OAuth KEK (APP_SECRET + the
      // encryption salt); see `./keys.ts`.
      const now = new Date();
      const encryptionSalt = generateSalt();
      const [created] = await db
        .insert(users)
        .values({
          email,
          oauthProvider: provider,
          emailVerifiedAt: now,
          name: user.name ?? null,
          image: user.image ?? null,
          encryptionSalt,
          // Hosted-mode defaults: Spanish UI, EUR currency, Gemini as the LLM
          // (free tier; Ollama isn't reachable from a Vercel function). The
          // user can change these in settings post-onboarding.
          language: "es",
          currency: "EUR",
          llmProvider: "google",
          llmModel: e.GOOGLE_MODEL,
          // OAuth users are already on a cloud-hosted service — they implicitly
          // consent to cloud LLM calls (same infrastructure, same trust boundary).
          // The consent gate was designed for local-first users who might not
          // expect their data going to third-party APIs; it doesn't apply here.
          // Recorded for the model it covers, like every consent.
          ...impliedConsent({ provider: "google", model: e.GOOGLE_MODEL }, now),
        })
        .returning({ id: users.id });
      if (!created) return false;
      await resolveDataKey({
        ...oauthKeySource({ id: created.id, encryptionSalt, wrappedDek: null }),
        initialKey: generateDataKey,
      });
      return true;
    },

    /**
     * Stamp `userId` onto the JWT on the first call after sign-in so we don't
     * pay for a DB lookup on every subsequent request that calls `auth()`.
     *
     * Also records consent for OAuth users whose consent doesn't cover the
     * model they use now (signed up before it was set automatically, or the
     * env default moved) — they're on a cloud service already so the consent
     * requirement doesn't apply.
     */
    async jwt({ token, user }) {
      if (user?.email && !token.userId) {
        const row = await db.query.users.findFirst({
          where: eq(users.email, user.email.toLowerCase()),
          columns: {
            id: true,
            llmProvider: true,
            llmModel: true,
            cloudLlmConsentAt: true,
            cloudLlmConsentProvider: true,
            cloudLlmConsentModel: true,
          },
        });
        if (row) {
          token.userId = row.id;
          const target = resolveProvider({ provider: row.llmProvider, model: row.llmModel });
          if (!target.isLocal && !consentCovers(row, target)) {
            // Only while the stored choice is still the one just read: a
            // Settings save in between records its own target and consent,
            // which this stale target must not replace.
            await db
              .update(users)
              .set(impliedConsent(target, new Date()))
              .where(
                and(
                  eq(users.id, row.id),
                  eq(users.llmProvider, row.llmProvider),
                  eq(users.llmModel, row.llmModel),
                ),
              );
          }
        }
      }
      return token;
    },

    /**
     * Expose `userId` on the session object so callers can do
     * `(await auth())?.user.userId` without re-decoding the JWT.
     */
    async session({ session, token }) {
      if (typeof token.userId === "number") {
        session.user.userId = token.userId;
      }
      return session;
    },
  },
});

declare module "next-auth" {
  interface Session {
    user: {
      userId?: number;
    } & DefaultSession["user"];
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    userId?: number;
  }
}

// Re-export the JWT type so other files don't need to import from deep paths.
export type { JWT };

/** Hosted mode's consent: for the model `prefs` resolve to, given `at`. */
function impliedConsent(prefs: UserPrefs, at: Date) {
  const target = resolveProvider(prefs);
  return {
    cloudLlmConsentAt: at,
    cloudLlmConsentProvider: target.provider,
    cloudLlmConsentModel: target.model,
  };
}
