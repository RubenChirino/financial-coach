# Architecture

> A deep, opinionated tour of how Financial Coach is built — and *why* it is
> built that way. It doubles as a case study in making sound architectural
> decisions for a real product: at each fork in the road you'll find not just
> the choice we made but the alternatives we weighed and the reasoning that
> separated them.

If you only want to *run* the app, read [SETUP.md](SETUP.md). If you want to
*contribute*, read [CONTRIBUTING.md](CONTRIBUTING.md). If you want to
*understand* the system — or learn how a senior engineer reasons about one —
read on.

---

## Table of contents

1. [First principles](#1-first-principles)
2. [The two runtime modes](#2-the-two-runtime-modes)
3. [System context](#3-system-context)
4. [Technology choices (and the roads not taken)](#4-technology-choices-and-the-roads-not-taken)
5. [Request lifecycle](#5-request-lifecycle)
6. [The data layer](#6-the-data-layer)
7. [Security architecture](#7-security-architecture)
8. [The AI subsystem](#8-the-ai-subsystem)
9. [Bank aggregation](#9-bank-aggregation)
10. [The categorization pipeline](#10-the-categorization-pipeline)
11. [Derived intelligence](#11-derived-intelligence)
12. [Frontend architecture](#12-frontend-architecture)
13. [Quality & delivery](#13-quality--delivery)
14. [Cross-cutting lessons](#14-cross-cutting-lessons)
15. [Where things live](#15-where-things-live)

---

## 1. First principles

Every non-trivial decision in this codebase descends from four principles.
When two principles conflict (they sometimes do), the one higher in this list
wins. Naming them explicitly is what keeps a year of incremental features from
drifting into incoherence.

1. **Privacy is a property, not a feature.** Financial data is among the most
   sensitive a person owns. The default posture is that nothing leaves the
   user's machine. Every outbound byte must be deliberate, minimal, redacted,
   and consented to. This is why the app binds to `127.0.0.1`, why PII is
   stripped before *any* LLM call (even a local one), and why the coach only ever
   sees rounded aggregates instead of transaction rows. Features that need the
   text of a transaction or a file send only that part
   ([what each one sends](docs/security.md#what-a-model-receives)).

2. **Local-first, cloud-optional.** The reference deployment is a single binary
   on your laptop talking to a SQLite file. Everything else — multi-user
   hosting, Turso, OAuth — is an *additive* mode layered on the same code, never
   a different application. One schema, one set of business logic, two ways to
   run it.

3. **The blast radius of a bug is bounded by design.** A finance app that can
   leak PII or rack up paid API calls has to assume any single layer can fail.
   Hence: read-only bank scopes (the app *cannot* move money even if fully
   compromised), encryption at rest keyed by a secret that isn't in the
   database, per-user data scoping that fails *closed*, and rate limits in front
   of every paid path.

4. **Honest software.** The AI coach never invents numbers and never gives
   regulated investment advice. Forecasts are transparent arithmetic the user
   can verify, not a black-box model. When the app doesn't know something, it
   says so. Trust is the entire value proposition; one hallucinated balance
   destroys it.

Hold these four in mind and most of what follows will read as inevitable rather
than arbitrary.

---

## 2. The two runtime modes

The single most important structural decision is that the app runs in two modes
from **one codebase**, switched by the `AUTH_MODE` environment variable.

| Dimension        | `AUTH_MODE=local` (default)            | `AUTH_MODE=oauth` (hosted)                       |
| ---------------- | -------------------------------------- | ------------------------------------------------ |
| Users            | 1–8 people, each with a PIN; one owner | Many (one row per OAuth identity)                |
| Authentication   | 4-digit PIN, custom DB-backed sessions | Auth.js v5, Google / Microsoft / GitHub          |
| Database         | SQLite file on disk (`data/*.db`)      | libSQL / Turso (hosted SQLite over HTTP)         |
| At-rest key      | Random DEK, wrapped by `scrypt(PIN ∷ APP_SECRET, salt)` | Random DEK, wrapped by `HKDF(APP_SECRET, salt)` |
| Default LLM      | Ollama (local, free, private)          | Gemini (Ollama is unreachable from serverless)   |
| Network exposure | `127.0.0.1` only                       | Public HTTPS                                      |
| Cloud consent    | Explicit one-time modal                | Implicit (already on a cloud service)            |

> **Decision — one codebase, two modes vs. two products.**
> The tempting alternative is to ship "the local app" and "the SaaS" as separate
> codebases (or a fork). That doubles the maintenance surface and guarantees the
> two drift apart. Instead we made *mode* a runtime concern resolved at a single
> seam (`getCurrentSession()` in [`src/lib/auth/session.ts`](src/lib/auth/session.ts)).
> Downstream code — every page, every server action — receives an identical
> `SessionData` shape (`{ userId, encryptionKey, … }`) and never branches on
> mode. The cost is a little indirection in the auth layer; the payoff is that
> 99% of the application is mode-agnostic and a feature written once works in
> both worlds.

The mode boundary is deliberately *thin and low*. It lives entirely inside
`getCurrentSession()`: PIN mode reads a hashed-token cookie and looks up a DB
session row; OAuth mode defers to Auth.js's JWT and derives the key on demand.
Both return the same object. Everything above that line is blissfully unaware.

---

## 3. System context

```
                    ┌─────────────────────────────────────────────┐
                    │                  Browser                     │
                    │   React 19 UI · PWA · privacy/currency store │
                    └───────────────┬─────────────────────────────┘
                                    │  HTTPS / localhost
                                    │  (RSC payloads, Server Actions, /api)
                    ┌───────────────▼─────────────────────────────┐
                    │            Next.js 16 server                 │
                    │  proxy.ts: auth gate · CSP nonce · headers   │
                    │  ┌────────────┐  ┌────────────┐  ┌─────────┐ │
                    │  │ auth /     │  │ business   │  │ redact  │ │
                    │  │ sessions / │  │ logic      │  │ + LLM   │ │
                    │  │ crypto     │  │ (lib/*)    │  │ context │ │
                    │  └─────┬──────┘  └─────┬──────┘  └────┬────┘ │
                    └────────┼───────────────┼──────────────┼──────┘
                             │               │              │
                  ┌──────────▼───┐   ┌────────▼───────┐  ┌───▼─────────────┐
                  │  Database    │   │  Bank provider │  │  LLM provider   │
                  │  SQLite file │   │  GoCardless /  │  │  Ollama (local) │
                  │  or Turso    │   │  TrueLayer     │  │  / Claude /     │
                  │  (libSQL)    │   │  (PSD2, AIS)   │  │  OpenAI / Gemini│
                  └──────────────┘   └────────────────┘  └─────────────────┘
                                       outbound egress       outbound egress
                                       (read-only scopes)     (redacted only)
```

The browser talks only to the app server. The app server makes exactly **three**
kinds of outbound call, all from server-side code, never the browser:

1. **The database** — local file (in-process libSQL) or Turso over HTTPS.
2. **A bank data provider** — GoCardless or TrueLayer, using PSD2 *Account
   Information Service* scopes only (balances + transactions; never payments).
3. **An LLM provider** — local Ollama daemon, or a cloud API receiving
   [what each AI feature needs](docs/security.md#what-a-model-receives): totals
   for the coach, some masked transaction text for others.

There is no analytics endpoint, no telemetry, no third-party script, no ad
network. The [Content-Security-Policy](#73-defense-in-depth-csp-csrf-headers)
enforces this at the browser: `connect-src` is `'self'` (plus the local Ollama
port in local mode), so even a hypothetical XSS payload has nowhere to phone
home.

---

## 4. Technology choices (and the roads not taken)

The stack is intentionally boring where boring is a virtue and modern where
modern earns its keep. Here is the full inventory with the reasoning behind each
load-bearing choice.

### 4.1 Language & runtime — TypeScript on Node 24 LTS

TypeScript end to end, `strict` mode on. For an app whose bugs leak PII or money,
a compiler that proves "this value can't be null here" and "this currency code is
one of these literals" is worth its weight. The schema's column enums
(`"created" | "linked" | "expired" | …`) flow into the query layer and out to the
UI as exhaustive unions, so adding a status forces every `switch` to be revisited.

> **Decision — TypeScript vs. plain JS / Rust / Go.** A native language (Rust,
> Go) would give a single distributable binary, attractive for "double-click to
> run." But the product is a *web UI* with a rich, fast-moving frontend; React +
> TypeScript is the path of least resistance there, and Next.js lets the same
> language and types span client and server. The frontier of LLM tooling (the
> Vercel AI SDK, provider clients) is also TS-first. Node 24 LTS: `.nvmrc`
> pins the exact release for local work and CI, and `package.json` `engines`
> is `24.x`, so Vercel builds on the major set in the project settings instead
> of the newest one (an open range like `>=22` made it pick Node 26).

### 4.2 Framework — Next.js 16 (App Router) + React 19

The App Router's **React Server Components** are the backbone. Most pages are
async server components that query the database directly and render HTML — no
client-side data fetching, no loading spinners, no API surface to secure for
reads. **Server Actions** handle mutations as type-safe RPC: a form calls a
server function directly, and Next.js handles the wire protocol *and the CSRF
protection* for free.

> **Decision — RSC + Server Actions vs. SPA + REST/tRPC.** A classic
> SPA-over-REST split would mean: build and secure a JSON API, duplicate types
> across the wire, manage client cache invalidation, and ship the data-fetching
> logic to the browser. With RSC, a page that shows your dashboard is *one async
> function* that runs on the server, touches the DB, and streams HTML. The
> sensitive query never leaves the server; there's no endpoint to find. We pay
> for this with a steeper mental model (the server/client boundary is real and
> unforgiving — see [§12](#12-frontend-architecture)) and a framework that moves
> fast. We judged the security and simplicity dividend worth it for a data-dense,
> mostly-read application. Plain `/api` route handlers still exist for the few
> cases RSC can't serve: streaming LLM responses, file downloads, OAuth
> callbacks, health checks.

A Next.js 16 detail worth flagging: middleware is now conventionally a file
named [`src/proxy.ts`](src/proxy.ts) (not `middleware.ts`). It runs on every
request to gate auth and stamp a per-request CSP nonce.

### 4.3 Data — Drizzle ORM over libSQL

[Drizzle](https://orm.drizzle.team) is a thin, typed SQL builder. Schema is
declared in TypeScript ([`src/db/schema.ts`](src/db/schema.ts)); queries read
like SQL but are fully typed; migrations are generated as plain `.sql` files you
can read and audit.

> **Decision — Drizzle vs. Prisma vs. raw SQL.** Prisma is more batteries-included
> but historically shipped a Rust query engine binary (a heavier install, a
> harder fit for "runs on a laptop" and for serverless cold starts) and hides SQL
> behind a generated client. Raw SQL is maximally transparent but throws away
> compile-time safety on a codebase where a wrong column means a wrong balance.
> Drizzle threads the needle: no native binary, SQL you can see, types you can
> trust. The migration story is plain SQL we review by eye — important when a
> migration like `0013_user_scoping` rewrites ownership across nine tables.

> **Decision — libSQL/SQLite vs. Postgres.** A finance app for one person (or a
> family) does not need a multi-tenant Postgres cluster. SQLite is the most
> deployed database on earth, runs in-process with zero operational overhead, and
> *is a file you can back up by copying it*. The masterstroke is
> [libSQL](https://turso.tech): the same Drizzle schema and the same
> `@libsql/client` driver talk to either a local file *or* a hosted Turso replica
> — switching is one `DATABASE_URL` change ([`src/db/client.ts`](src/db/client.ts)
> normalizes the URL). We get the laptop story and the cloud story from one data
> layer. The trade-off — SQLite's single-writer model — is a non-issue at this
> app's concurrency, and WAL mode (set as a PRAGMA on local files) keeps reads
> non-blocking.

### 4.4 Authentication — split by mode

- **Local mode** uses a hand-rolled PIN + session system. There is no heavyweight
  auth library because the people are a household on one machine and there is
  no third party (see [§7.4](#74-multi-user-isolation-that-fails-closed) for
  several people on one install). A 4-digit PIN feeds
  `scrypt`; sessions are random tokens stored *hashed* in the DB. (Why not the
  original in-memory `Map`? See [§7.2](#72-sessions).)
- **Hosted mode** uses [Auth.js v5](https://authjs.dev) (`next-auth@5`) with a
  **JWT strategy and no database adapter** — see
  [`src/lib/auth/oauth-config.ts`](src/lib/auth/oauth-config.ts).

> **Decision — Auth.js JWT vs. Auth.js DB adapter.** The DB adapter does a session
> lookup on every request. JWT sessions verify a signed token with `AUTH_SECRET`
> and need zero DB round-trips for the common path — exactly right for serverless,
> where each cold request pays for its own connections. Our own `users` table
> stays the identity source of truth; the JWT carries only the internal `userId`,
> and everything else is read from the DB when actually needed. Sessions are
> capped at 24h with a 6h sliding refresh — shorter than the Auth.js 30-day
> default because a stolen session here reads bank data, and that's the posture a
> bank itself would take.

### 4.5 The LLM layer — Vercel AI SDK + a provider seam

The [Vercel AI SDK](https://sdk.vercel.ai) (`ai` v7) gives one `streamText` /
`generateText` interface across providers; structured answers use `generateText`
with an `Output.object` schema (the gateway's `generateStructured`), never the
deprecated `generateObject` or hand-sliced JSON. Concrete adapters —
`@ai-sdk/anthropic`, `@ai-sdk/openai`, `@ai-sdk/google`, and
`ollama-ai-provider-v2` — are selected behind a single resolver in
[`src/lib/llm/provider.ts`](src/lib/llm/provider.ts), and every call goes
through [`src/lib/llm/gateway.ts`](src/lib/llm/gateway.ts) (consent, quotas,
per-provider settings).

The Anthropic presets are the current Claude models, `claude-opus-5-5` first
(also the `ANTHROPIC_MODEL` default). These models think before answering and
that thinking counts toward `max_tokens`, so on Anthropic the gateway adds
`ANTHROPIC_THINKING_HEADROOM` to every output cap and asks the extraction
purposes (categorize, CSV mapping, travels) for `reasoning: "none"`; the
provider maps that per model. The provider also drops `temperature`, which
these models reject, and uses native structured output rather than forced
tool use.

Ollama's `/api/chat` reads sampling settings only from its `options` object,
while `ollama-ai-provider-v2` sends `temperature` and the output cap as
top-level fields that Ollama ignores. The gateway therefore passes them as
`options.temperature` and `options.num_predict`, together with `num_ctx` and
`seed` when a call sets them. (Until the Investments work, the temperature that
chat, categorization and travels ask for never reached a local model.) For the
`invest-analysis` purpose it also wraps the provider's `fetch` to add
`truncate: false, shift: false`, so an over-long prompt fails instead of losing
its system rules, and refuses a prompt estimated above 80% of `num_ctx` before
sending it (`LlmPromptTooLong`).

> **Decision — an SDK abstraction vs. calling each vendor's REST API directly.**
> Four providers with four request/response shapes, four streaming protocols, and
> four auth schemes would be four times the surface to maintain and test. The AI
> SDK normalizes all of that, and crucially normalizes *streaming* into a protocol
> the React `useChat` hook consumes natively. The provider is chosen by merging a
> per-user DB preference with an env fallback, so a user can switch models in
> Settings with no redeploy — and hosted mode silently rewrites an "ollama"
> preference to Gemini because a serverless function can't reach a localhost
> daemon. That one resolver is where "local-first or cloud" stops being a
> deployment concern and becomes a runtime detail.

### 4.6 UI — Tailwind v4, the Tides design system, Radix, Lucide

- **Tides**, our own design system: dark first with a full light theme, liquid
  glass surfaces, and an ambient gradient ("tide") per hub that crossfades when
  you move between hubs. Raw values live in
  [`src/styles/tides/tokens.css`](src/styles/tides/tokens.css); `theme.css`
  exposes them to **Tailwind CSS v4** with `@theme inline`, so the code uses
  `text-ink-2`, `bg-glass-1`, `text-gain`, `rounded-card` rather than arbitrary
  values. Two tests keep it that way: `src/test/design-tokens.test.ts` fails
  on old patterns (arbitrary colours or sizes, hex colours outside the few files
  that can't read CSS), and `src/test/tides-contrast.test.ts` checks WCAG AA for
  text and gain/loss colours on every glass level and tide, in both themes.
- Gains and losses are never colour alone: `Delta` adds ▲/▼ and screen-reader
  text. Amounts go through `Money` (`src/components/money`), which applies the
  display currency and the privacy blur. A pre-paint script sets the privacy,
  motion and transparency attributes on `<html>`, so even server-rendered
  amounts are blurred from the first paint.
- **Components** are copied in (`src/components/ui`) and built on **Radix UI**
  primitives where behaviour is hard (dialog, sheet, focus traps). The rest are
  native HTML: `<details>` group cards, the `popover` attribute, styled inputs.
- **Charts** are hand-rolled SVG with no charting library. Pure geometry
  (scales, LTTB, squarify, Sankey, waterfall) lives in `src/lib/charts` with
  unit tests. Shapes in `src/components/charts` have no hooks, so they render
  on the server and inside client trees alike. Only scrubbing (`HeroChart`)
  runs as a client island. Every chart has a text description and a data table
  for screen readers, plus a "not enough data" state.
- **Motion** is CSS only. Reduced motion and reduced transparency (the OS
  setting or a profile toggle) turn off movement and blur. At most three blurred
  layers are on screen; cards never blur.
- **Lucide** icons; Inter, self-hosted through `next/font/local`.

> **Decision — copied-in components vs. a packaged component library (MUI, Chakra).**
> A packaged library is faster to start but owns your markup and fights you on
> theming and bundle size. shadcn/ui's "copy the source into your repo" model
> means the components *are* our code — we restyle freely, drop what we don't use,
> and there's no version-lock between the library's design opinions and ours. For
> a product whose entire identity is a specific visual system, owning the
> components was the right call.

### 4.7 Supporting cast

| Concern              | Library                          | Why this one                                                              |
| -------------------- | -------------------------------- | ------------------------------------------------------------------------- |
| i18n                 | `next-intl` v4                   | ICU plurals, cookie-driven locale, first-class App Router/RSC support     |
| Theming              | `next-themes`                    | SSR-safe dark mode with no flash-of-wrong-theme (nonce-bound boot script) |
| Client state         | `zustand` v5                     | Tiny pub-sub store for privacy-blur + display currency; no provider tree  |
| Schema validation    | `zod`                            | One validator for env, server-action inputs, and API bodies              |
| Spreadsheets         | SheetJS (`xlsx`, CDN 0.20.x)     | Server-side .xls/.xlsx import without shipping a parser to the client     |
| Lint + format        | **Biome**                        | One fast Rust tool replacing ESLint + Prettier; near-zero config drift    |
| Tests                | **Vitest** (node environment)    | Vite-native speed; data-layer tests on a real in-memory SQLite            |
| Secret scanning      | **gitleaks**                     | Pre-commit hook + CI; a finance repo must never leak a key                |

---

## 5. Request lifecycle

Three representative flows show how the pieces compose.

### 5.1 Loading a page (read)

1. The browser requests `/` (the dashboard).
2. [`src/proxy.ts`](src/proxy.ts) runs first: it checks for a session cookie
   (PIN-mode `fc_session` or an Auth.js cookie). No session and not a public path
   → redirect to `/lock`. It also mints a per-request CSP nonce and puts it on
   the **request** it forwards — as `x-nonce` (the root layout reads it through
   `headers()` for the theme script) and inside a `Content-Security-Policy`
   request header (Next reads the nonce from there to stamp its own scripts) —
   and writes the matching `Content-Security-Policy` response header. Headers
   set only on the response would reach the browser but not the render.
3. The dashboard page is an **async server component**. It calls
   `getCurrentSession()`, then fires its data queries *in parallel*
   (`Promise.all`) — month summaries, account tiles, top categories, insights.
   Each query is scoped by `userId`. `getCurrentSession()` and `getUser()` are
   wrapped in React's `cache()`, so the page, the shell and every helper share
   one session lookup and one user row per render; the session's
   `last_activity_at` is rewritten only when more than a minute old, so most
   renders do no write at all. Queries are shaped for one round trip each:
   the six months of the flow chart (and the two month KPIs, which are its
   last two points) come from one `GROUP BY month` query, the coach's
   per-month categories likewise, and per-user lookups have indexes
   (migration `0030`). The shell (sidebar, topbar, the bell's first list of
   insights) is rendered once by the `(app)` route-group layout rather than by
   each page; it persists across client navigation, so the topbar heading is
   derived from the pathname on the client. The bell's insights and the
   dashboard's come from one request-memoized call.
4. The server renders HTML and streams it. The client receives a painted page;
   only the genuinely interactive bits (the privacy toggle, charts that need
   hover) hydrate as client components.

No JSON API was involved, no data-fetching code shipped to the browser, and the
sensitive SQL never left the server.

### 5.2 Editing a transaction (write)

1. A client component calls a **server action** (e.g. `setTransactionCategory`)
   imported from [`src/lib/transactions/actions.ts`](src/lib/transactions/actions.ts).
2. Next.js handles the RPC and its built-in CSRF check.
3. The action re-derives the session (never trusts a client-supplied user id),
   calls `assertWritable()` to reject read-only guests, validates input with
   `zod`, writes scoped by `userId`, and calls `revalidatePath()` so the next
   render reflects the change.

The client never names a user. Ownership is always re-established server-side
from the session — the cornerstone of the multi-user isolation model.

### 5.3 Asking the coach a question (stream)

This is the one path that *must* be a route handler, because it streams tokens.
See [`src/app/api/advisor/chat/route.ts`](src/app/api/advisor/chat/route.ts):

1. **CSRF** — `guardCsrf(req)` rejects cross-origin POSTs (a malicious page must
   not be able to spend your LLM budget).
2. **Auth** — no session → 401; a read-only guest → 403.
3. **Consent gate** — `resolveModelForUser(userId, "chat")` checks consent first:
   if the resolved provider is a cloud one and the user hasn't consented to that
   provider and model, return 403; the UI shows a modal and retries. A refused
   turn uses up no quota.
4. **Rate limit** — the same call then takes one of the user's 20 turns a minute,
   or returns 429. Both checks run before the message is read or saved, the
   context is built or a model is called, which caps per-user spend.
5. **Context** — `buildAdvisorContext()` assembles a small, **redacted** JSON
   snapshot (rounded aggregates, redacted merchant names — never rows). See
   [§8.2](#82-the-coachs-context). It is built *while*
   the turn is persisted (step 6), not after it.
6. **Persist-then-stream** — the user's message is saved *before* the model call,
   in one batch with the conversation and its title (so a crash mid-stream
   doesn't lose it); `streamText` streams the reply; the assistant message is
   persisted in `onEnd`.
7. **Bounded, cache-friendly calls** — the system prompt holds nothing
   per-request (the snapshot is dated by day), so consecutive turns share a
   prefix a provider's prompt cache can serve; history is the last 20 messages;
   replies are capped at 1,500 tokens; and the request's abort signal stops the
   generation when the client goes away.
8. **Charts in replies** — when the model supports tool calls
   (`supportsTools()`), the call gets one tool, `show_chart`, and a cap on steps.
   The tool takes the user id from the route, never from the model. It builds
   each chart from the user's own rows (`buildChatChart`). The model gets back
   only metadata (kind, period, item count), so the redaction rules still hold.
   At most two charts per turn. The stored message keeps a
   `[[fc-chart:{spec}]]` marker, never the figures; on reload the chart is
   rebuilt from current data and captioned "as of today". History sent to the
   model replaces markers with "(chart shown: …)". Models without tools reply
   in text, as before.

---

## 6. The data layer

### 6.1 Schema shape

[`src/db/schema.ts`](src/db/schema.ts) is the canonical description of the domain.
The table families:

- **Identity & auth** — `users` (holds *both* PIN-mode and OAuth-mode users, the
  unused columns simply NULL), `sessions`, `provider_credentials`.
- **Banking** — `institutions`, `requisitions` (a bank *connection*, tagged with
  its `provider` — `gocardless` / `truelayer` / `demo` / `manual`), `accounts`
  (typed by `kind` + an `is_manual` flag, so cash, investments, property and
  loans count toward net worth; bank and cash accounts carry a `purpose` —
  spending, emergency or savings, NULL reading as spending — and loans an
  optional `debt_rate_bps` and `debt_min_payment_cents`), `transactions` (a nullable `transfer_group_id`
  links the two legs of an internal transfer), `import_batches`, and
  `balance_history` (daily net-worth snapshots).
- **Taxonomy & money rules** — `categories` (shared, system-seeded),
  `category_rules` (built-in rules have `user_id IS NULL`; a user's learned rules
  carry their id), `budgets` (per-user).
- **Derived intelligence** — `recurring_subscriptions`, `insight_dismissals`
  (the `insights` table is legacy and no longer written), `investor_profiles`,
  `goals`, plus the Travels caches (`travel_city_labels`,
  `city_countries`).
- **AI** — `advisor_conversations`, `advisor_messages`.
- **Ops** — `audit_log`.

A few modeling decisions are worth calling out because each encodes a principle:

> **Decision — one `users` table for two auth modes.** Rather than separate
> `local_users` and `oauth_users`, a single table carries nullable `pin_hash` /
> `pin_salt` *and* nullable `email`. The auth code chooses the path from
> `AUTH_MODE`, never from "which columns happen to be set." This keeps every
> foreign key (`transactions.userId → users.id`) uniform across modes.

> **Decision — denormalized `userId` on `transactions`.** `transactions` could
> reach its owner by joining through `accounts`. Instead the owner is copied onto
> every transaction row. The reason is that *almost every query filters by user*,
> and a single indexed `WHERE user_id = ?` beats a join on the hottest table in
> the app. The cost — keeping the copy correct on insert — is paid in exactly one
> place (the ingest path). This is a classic, deliberate denormalization: trade a
> tiny write-time invariant for a pervasive read-time win.

> **Decision — `budgets` split out of `categories`.** The category taxonomy is
> *shared* across all users (everyone's "Groceries" is the same row); a budget is
> *private*. Storing a budget on the shared category row is therefore a category
> error (pun intended). Migration `0013` moved budgets to a per-user table and
> left `categories.budget_monthly_cents` as a `@deprecated` column purely so the
> backfill had something to read from.

### 6.2 Encryption as a column type

Secrets that must round-trip but must never sit in plaintext (bank requisition
IDs, account IDs, stored API keys) use a custom Drizzle column type:

```ts
export const encryptedText = customType<{ data: string; driverData: string }>({
  dataType: () => "text",
  toDriver: (v) => v,    // app encrypts before insert
  fromDriver: (v) => v,  // app decrypts after select
});
```

The column stores opaque base64 ciphertext. Encryption/decryption happens in the
application layer with the session's key, so the database file alone — without
the key — yields nothing. (See [§7.1](#71-encryption-at-rest).)

### 6.3 Migrations: a custom runner

Migrations are generated by `drizzle-kit` but **applied by a hand-written runner**
([`src/db/migrator.ts`](src/db/migrator.ts)), driven by
[`scripts/migrate.ts`](scripts/migrate.ts) (`pnpm db:migrate`, and the Vercel
build) and by the test fixture — so every test run exercises the same runner
production uses.

> **Decision — a custom migrator vs. `drizzle-orm/libsql/migrator`.** The built-in
> migrator emitted Postgres-flavored DDL for its bookkeeping table and batched
> multi-statement requests that Turso's strict HTTP parser rejects. Rather than
> fight the abstraction, the runner reads the same `_journal.json`, splits each
> file on drizzle's own `--> statement-breakpoint` marker, and records the *same*
> SHA-256 hash drizzle uses — so a DB previously migrated by the official tool
> stays compatible. When a dependency's abstraction doesn't fit, owning the 100
> lines underneath it is often cheaper than working around it forever.

**Each migration is atomic.** Its statements and its `__drizzle_migrations` row
go in one `client.batch(…, "write")` — a single transaction on local SQLite and
on Turso alike. A crash or a failing statement leaves no half-applied
migration; the next run starts it again from the top. (Before this, statements
ran one at a time, so a multi-statement migration could stop half-way and then
fail forever on "duplicate column".) New migrations are still written to be
additive and re-entrant (`IF NOT EXISTS`, `OR IGNORE`) as a second line of
defense.

### 6.4 Transaction semantics

Rules every write path follows:

- **T1 — one logical write, one batch.** A write that spans several statements
  is a single `db.batch([...])`: atomic, and one round trip on both local
  SQLite and Turso. Statements in a batch run in order on one connection, so a
  later one can use `last_insert_rowid()` or a subquery over an earlier one's
  effect instead of a read in between.
- **T2 — no network inside a transaction.** No LLM or bank call ever holds a
  lock. An interactive `db.transaction()` is used only when a statement needs a
  value an earlier one returned and SQL cannot express it.
- **T3 — derive, then replace.** Derived data (recurring, transfers,
  recategorization) is computed from a read, then applied in one batch whose
  statements re-check what the read assumed (owner, "not a manual pick"), so a
  user decision made in between wins and a lost race converges on the next run.
- **T4 — constraints decide uniqueness** where an index exists. Where one
  cannot be added safely (`category_rules` — existing databases may hold
  duplicates), the batch puts its UPDATE first: drizzle batches are deferred
  transactions, so the first write takes the lock and the following
  `INSERT … WHERE NOT EXISTS` runs under it.
- **T5 — every connection waits.** libSQL keeps a pool and a transaction
  borrows its own connection, so a per-connection `PRAGMA` reaches only one of
  them. The busy timeout is set through `createClient({ timeout })`, which
  applies it to every pooled connection; foreign keys are on by default on
  each; WAL is a property of the file and is set once.

| Operation | Atomic unit |
|---|---|
| Migration (statements + bookkeeping row) | one batch |
| Ingest chunk / finalize | one `INSERT` / one batch |
| Re-link adoption, PIN change | one batch each |
| Undo an import (balances, rows, batch record), reset all | one batch each |
| Recurring reconcile, transfer tagging, recategorization | one batch each |
| Learned-rule upsert | one batch (update, then insert-if-absent) |
| Chat turn start (conversation, user message, title) | one batch |
| Delete all data (local mode) | one batch |

The backup endpoint reads through the same rules: `VACUUM INTO` a temp file
next to the database writes a consistent copy as of one read transaction,
including commits still in the WAL that a plain copy of the main file misses.

---

## 7. Security architecture

Security here is layered so that no single failure is catastrophic. The full
threat model lives in [docs/security.md](docs/security.md); this is the
architectural shape of it.

### 7.1 Encryption at rest

[`src/lib/crypto.ts`](src/lib/crypto.ts) is small, pure, and unit-tested.

- **Cipher:** AES-256-GCM (authenticated — tampering is detected on decrypt).
- **Versioned, context-bound values:** columns are written by `encryptField` as
  `v2:` + base64(iv ∥ tag ∥ ciphertext), with `fc:field:v2:<table.column>` as
  associated data. The version names a cipher suite, so a future algorithm is a
  new suite plus a lazy re-encryption, not a redesign. Legacy untagged values
  are still read, and are rewritten for a user after their next unlock
  ([`src/lib/auth/reencrypt.ts`](src/lib/auth/reencrypt.ts)) — there is no
  offline bulk migration, because a PIN user's data key needs the PIN.
- **APP_SECRET subkeys:** new uses of `APP_SECRET` take a purpose-specific
  HKDF-SHA256 subkey ([`src/lib/auth/app-keys.ts`](src/lib/auth/app-keys.ts)):
  the PIN pepper and the backup key. `APP_SECRET_PREVIOUS` supports a rotation:
  readers fall back to it and move what they open to the current secret.
- **PIN verifier:** `v2:` + HMAC-SHA256(pepper, scrypt(PIN, salt)); legacy
  verifiers are upgraded on unlock.
- **Backups:** `.fcbk` envelope ([`src/lib/backup/envelope.ts`](src/lib/backup/envelope.ts)).
- **Post-quantum position:** all of the above is symmetric, so quantum
  computers weaken it only by Grover's square root (AES-256 → ~128-bit). The
  quantum-vulnerable part is TLS key exchange, owned by Node.js, Vercel and the
  providers; see [docs/pqc-readiness.md](docs/pqc-readiness.md).
- **KDF:** `scrypt` with `N = 2^16`, deliberately expensive to make brute force
  costly.
- **Envelope encryption** ([`src/lib/auth/keys.ts`](src/lib/auth/keys.ts)): each
  user's columns are encrypted with one random 32-byte data key (DEK). The DEK is
  stored only wrapped, in `users.wrapped_dek` (`v1:` + AES-256-GCM, associated
  data `fc:dek:v1:<userId>` so a wrapped key can't be moved to another user),
  under a key-encryption key (KEK):
  - PIN mode: `KEK = scrypt("kek::v1::" ∷ PIN ∷ APP_SECRET, perUserSalt)`. Both a
    thing the user *knows* (PIN) and a thing on the *server* (`APP_SECRET`, in
    `.env`, never in the DB) are required. Steal the database alone → you have
    ciphertext and nothing else.
  - OAuth mode and guests: `KEK = HKDF-SHA256(APP_SECRET, perUserSalt,
    "financial-coach::kek::oauth::v1")`. There's no user-held secret in a hosted
    flow, so the key rests on `APP_SECRET` + salt; `APP_SECRET` has ≥ 32
    characters of entropy, so a fast KDF loses nothing and no request pays for
    scrypt. This is the documented, weaker tradeoff of hosted mode: a full
    server compromise (DB **and** `APP_SECRET`) decrypts OAuth users' data. PIN
    mode remains strictly stronger.
  - Changing the PIN re-wraps the DEK; no ciphertext is rewritten and bank
    links keep working.
  - The owner resetting a member's forgotten PIN can't re-wrap: nobody holds
    the old DEK. The member gets a new one, and what was encrypted under the
    old one is replaced
    ([`src/lib/auth/reset-pin.ts`](src/lib/auth/reset-pin.ts)): stored provider
    keys and pending link questions are deleted, bank connections are marked
    revoked (sync skips them; the consent at the provider runs out on its own
    date), every provider reference is written again under the new key (`DETACHED_REF` where the old value is lost), and the account-number
    index, keyed by the old DEK, is cleared. Transactions and history stay; the
    next bank link asks which new account continues which old one.
  - Users from before envelope encryption (`wrapped_dek IS NULL`) keep their
    derived key (`scrypt(PIN ∷ APP_SECRET, salt)` / `scrypt("oauth" ∷
    APP_SECRET, salt)`) as their DEK; it is wrapped on their next unlock or
    OAuth request. Once a key is stored, an unwrap failure is an error — there
    is no fallback to the derived key.

> **Decision — encrypt columns, not the whole file.** Whole-database encryption
> (e.g. SQLCipher) protects everything but needs the key resident for *all*
> access, including non-sensitive reads, and complicates the "it's just a file"
> backup story. Column-level encryption keeps amounts/dates/merchants queryable
> as plaintext (they're sensitive-but-not-secret) while the genuinely secret
> material — tokens, keys, external account IDs — is opaque without the user's
> key. The threat we optimize against is *file exfiltration*, and column
> encryption defeats it for the things that matter most.

### 7.2 Sessions

Persisted in the `sessions` table ([`src/lib/auth/session.ts`](src/lib/auth/session.ts)):

- The cookie holds a 256-bit random token; the DB stores only its **SHA-256
  hash**, so DB theft doesn't yield a usable cookie.
- The session's data key (the user's DEK) is **wrapped** with an `APP_SECRET`-derived key
  before storage — unwrapping needs `APP_SECRET`, and the token hash is part of
  the associated data, so a wrapped key can't be moved to another session row.
  Rotate `APP_SECRET` and all sessions die (fail-safe).
- 15-minute inactivity timeout; stale rows are deleted on access.
- **One person per page, many people per browser.** A local install can hold
  several people, and every tab shares the one session cookie. So a page acts
  only for the person it was rendered for: the shell marks them
  (`data-fc-person`), every same-origin request of the page names them in an
  `x-fc-person` header ([`src/lib/auth/person-guard.ts`](src/lib/auth/person-guard.ts)
  wraps `window.fetch`, which server actions, router fetches and API calls all
  use), and the session lookup treats a request naming someone else as having
  no session (`getUnlockedSession`). The proxy refuses a write that names no
  one. A readable `fc_person` cookie says who is signed in now; a tab rendered
  for someone else reloads to `/lock` instead of sending a request, and on
  load, on show, and when another tab announces a switch.
- **Responses never clear or replace the session cookie** on a local install:
  lock, "switch person" and deleting a profile delete the session row and
  leave the cookie pointing at nothing, and a PIN change keeps the session it
  was made from. Any of those responses may arrive after someone else signed
  in from another tab, and must not sign them out or replace their session.
  Only a sign-in sets the cookie. Lock and "switch person" end the session
  only when it belongs to the page's person. Backups and staged restores hold
  no sessions (`dropSessions`), so restoring one can't reopen a session that
  was ended since.

> **Decision — DB-backed sessions vs. the original in-memory `Map`.** Early on,
> sessions lived in a process-local `Map`. It worked in production (one stable
> process) but in dev, Next.js HMR re-evaluates modules and wiped the map,
> producing the infamous "enter the correct PIN, get bounced back to /lock" loop.
> Moving sessions to the DB fixed the dev bug *and* survives restarts, with the
> token-hash + key-wrapping design ensuring the move added no plaintext to disk.
> The lesson: state that must outlive a module's lifetime doesn't belong in a
> module.

### 7.3 Defense in depth: CSP, CSRF, headers

- **Content-Security-Policy** ([`src/proxy.ts`](src/proxy.ts)) — a strict,
  per-request **nonce + `'strict-dynamic'`** policy. Next.js emits inline
  bootstrap scripts on every page; a static `script-src 'self'` would blank the
  page, and `'unsafe-inline'` would neuter the policy. The nonce is the official
  way to keep the policy strict without breaking hydration. `connect-src` is
  `'self'` (plus the Ollama port *only in local mode*), closing the data-exfil
  vector that an XSS would otherwise have.
- **CSRF** ([`src/lib/security/csrf.ts`](src/lib/security/csrf.ts)) — Server
  Actions get CSRF protection from the framework, but plain `/api/*` handlers are
  cookie-authenticated and would otherwise be forgeable. `guardCsrf` pins
  `Origin` / `Referer` / `Sec-Fetch-Site` to same-origin for every state-changing
  route — important for `/api/backup/restore` (can wipe data) and
  `/api/advisor/chat` (costs money).
- **Static headers** ([`next.config.ts`](next.config.ts)) — `X-Frame-Options:
  DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, a
  locked-down `Permissions-Policy`, COOP/CORP, and HSTS.

### 7.4 Multi-user isolation that fails closed

When the app went multi-user (migration `0013`), every user-owned table gained a
`user_id`. The column was added with `DEFAULT 0 NOT NULL` — and `0` is **not a
real user**. So any row not yet claimed by the
[`scripts/backfill-ownership.ts`](scripts/backfill-ownership.ts) pass is visible
to *nobody* rather than to everybody. Fail-closed, not fail-open. Every read and
write is scoped by the session's `userId`; the client never supplies it.

**Several people on a local install** reuse exactly this. Each person is a
`users` row with their own PIN, salts and data key; one has `role = 'owner'`
(a partial unique index allows one), the rest are members. The owner adds,
renames and removes people, resets a member's forgotten PIN, hands ownership
over, downloads and restores the backup and wipes the install; the role is read
from the database on every call
([`src/lib/auth/people-actions.ts`](src/lib/auth/people-actions.ts)). Writes
that depend on who is there (adding a person, handing over ownership) carry
their conditions in the statement itself, so a concurrent change makes them
refuse instead of breaking a rule. Ten tables got their `user_id` from an
`ALTER TABLE` and have no foreign key, so `deletePerson` empties them
explicitly and migration `0043` adds triggers that do the same.

The separation between people is enforced by the app, not by cryptography.
Only the `FIELD` columns are encrypted with a person's data key; amounts,
descriptions and everything else are plaintext in the file, so whoever can
read the database file (or the owner's backup, which holds everyone) can read
everyone's money. The owner can also reach a member's profile by resetting
their PIN, which the member notices: their own PIN stops working and their
bank connections are gone. That is the right trade for a household sharing a
computer, and the wrong one for people who don't trust each other: they should
each run their own install.

Only one person is signed in per browser at a time (one session cookie).
"Switch person" ends the session and does a full page load of `/lock`, so no
client state crosses over. An install that has had several people must never
run an older version of the app: older code assumes one person, unlocks only
the first and would show or wipe everyone's data.

### 7.5 Rate limiting & PII redaction

- **PIN unlock** is guarded by an exponential-backoff limiter
  ([`src/lib/security/rate-limit.ts`](src/lib/security/rate-limit.ts)) — free
  retries for human typos, escalating lockouts for bots, on top of scrypt's
  inherent ~100ms cost. Each person has a bucket, and the install has one more
  with a looser schedule that no success clears (its failures expire after a
  quiet quarter of an hour), so trying every person doesn't multiply anyone's
  guesses.
- **Redaction** ([`src/lib/redact.ts`](src/lib/redact.ts)) strips IBANs, card
  numbers, emails, phones, DNI/NIE, postal codes, and long digit runs from *any*
  text bound for an LLM — local or cloud. It is intentionally over-eager: a false
  positive (over-redaction) is harmless; a false negative leaks PII.

---

## 8. The AI subsystem

### 8.1 Provider resolution

[`src/lib/llm/provider.ts`](src/lib/llm/provider.ts) resolves the effective
`(provider, model)` by merging the user's stored preference with the env default,
gated by whether the corresponding API key is actually present. The hosted-mode
rule — "treat an `ollama` preference as unset, fall through to Gemini" — lives
here, in one function. The rest of the app calls `getLanguageModel(prefs)` and
gets back a ready `LanguageModel`.

### 8.2 The coach's context

[`src/lib/advisor/context.ts`](src/lib/advisor/context.ts) builds everything the
coach knows about the user beyond the conversation itself — and it is small by
design. Other AI features don't use it: categorizing, import format detection,
Travels, invoice reading and Investments each send their own data, some of it
transaction text ([the full list](docs/security.md#what-a-model-receives)).

- **No transaction rows ever leave this function.** Only aggregates: monthly
  income/expense/net, top categories, top merchants (redacted), budgets,
  subscriptions, goals, the forecast summary, and an optional investor profile.
- Amounts are rounded to whole units (euros, not cents) to blunt
  balance-fingerprinting.
- Merchant names pass through `redactPII` even though they rarely contain digits
  — defense in depth.
- The window is **anchored to the user's most recent month with data**, not the
  current calendar month, so a user who imported historical data months ago still
  gets a meaningful snapshot instead of all zeros.

The whole snapshot is kept under ~2 KB so it fits in every turn's prompt; it's
rebuilt fresh per request rather than cached, because the user's data may have
changed between turns.

### 8.3 Guardrails in the system prompt

[`src/lib/advisor/prompt.ts`](src/lib/advisor/prompt.ts) encodes the "honest
software" principle as hard rules the model is instructed to follow: answer in
the user's language, use *only* the snapshot's numbers (never invent), and — the
hard limit — **never recommend specific financial instruments** (tickers, named
funds, specific cryptos or brokers). The coach may explain general principles and
tailor *framing* to the user's profile, but regulated advice is off the table. A
financial app that hands out stock picks is a liability; one that teaches
principles and grounds them in your real numbers is a feature.

The Investments tool is the deliberate, fenced exception: its recommendations
come from rules and an optimizer in code, with a model only giving an opinion
the optimizer weighs and explaining the result, and they live in their own tab with their own disclaimer
([§11.3](#113-investments-recommendations-rules-first)). The chat keeps the
hard limit.

---

## 9. Bank aggregation

### 9.1 The provider contract

A "provider" is any source of accounts + transactions. The discriminator is
`requisitions.provider`; downstream tables (`institutions`, `accounts`,
`transactions`) are provider-agnostic and just hang off a requisition. The
contract is the ingestion pipeline's input ([§9.2](#92-sync-and-dedup)):
a provider fetches and normalizes rows, and `ingestTransactions` does the rest.
Three providers implement it:

- **GoCardless Bank Account Data** (PSD2/Nordigen) — the primary, broad-coverage
  Open Banking provider. Read-only AIS scopes only.
- **TrueLayer** — an alternate Open Banking provider with better Live coverage for
  some banks (Santander ES, Revolut, Monzo). Its client credentials are stored
  AES-256-GCM in the user's DB, not in env.
- **Demo** — a deterministic local seeder ([`src/lib/providers/demo/seed.ts`](src/lib/providers/demo/seed.ts))
  producing a plausible institution, account, and ~3 months of transactions.
  Lets anyone explore the entire app with zero API keys.

> **Decision — abstract the provider, not the bank.** We don't try to model every
> bank; we model the *aggregator*. Each provider's quirks (OAuth dance, token
> lifetimes, transaction normalization) are contained in its own
> `src/lib/<provider>/` folder with a `client`, `credentials`, `normalize`, and
> `sync` module. The normalize step is where vendor JSON becomes our uniform
> `NewTransaction` shape; everything past it is identical regardless of source.
> Adding a fourth provider is "implement the four modules," not "touch the whole
> app."

### 9.2 Sync and dedup

Sync pulls **booked** transactions (pending ones can change or vanish) from
`last_synced_at − 10 days` (90 days on the first sync), normalizes them, and hands
them to the ingest pipeline ([`src/lib/ingest/pipeline.ts`](src/lib/ingest/pipeline.ts)),
the only code that inserts transactions, for every source. A transaction is
identified by `(account_id, external_id)`; rows are categorized by rules and
keywords before insert, and re-running a sync inserts nothing.

**Re-linking a bank.** Consents expire and the user links the bank again. Neither
provider promises the same account id under a new consent, so
[`src/lib/accounts/link.ts`](src/lib/accounts/link.ts) decides, per account:
the same provider account id, or the same account number (a per-user blind
index, `accounts.iban_hash`) matching exactly one existing account at that bank,
continues the existing account — its history, budgets and sync cursor kept;
when nothing proves it either way, the user is asked ("same as X" or "new
account") before anything is linked or synced; otherwise it is a new account. A
continued account's overlap with the old consent is matched by booking date and
amount, since transaction ids can change with the consent too.

### 9.3 CSV / XLSX import as a first-class provider

Imported statements ([`src/lib/import/`](src/lib/import)) flow into the *same*
tables under a synthetic "Imported" institution/requisition/account, so the
dashboard, transaction list, and categorizer treat them identically to
bank-synced data. XLSX is parsed server-side (SheetJS) so no parser ships to the
browser; an AI-assisted column mapper handles unfamiliar bank export formats; and
every import is grouped under an `import_batches` row so a bad upload can be
deleted as a unit.

The user can instead choose the account everything goes into, for a file or a
manual entry ([`src/lib/accounts/targets.ts`](src/lib/accounts/targets.ts)). Its
balance is its own, not the sum of its rows, so the batch records what the
import did to it (`balance_mode`) and deleting the batch reverses that. While a
later file's own balance is in force, deleting an earlier import leaves it there
and moves the earlier import's effect into the later one's undo; "later" is the
order the effects landed in (`balance_applied_seq`), not the batch id. A
bank-linked account keeps the bank's balance, and its rows are matched by booking
day and amount in both directions, so neither the file nor the next sync adds
what the other already did. A row the bank also sends takes the bank's id and
leaves its batch, so deleting the file keeps it. A file or a manual entry never
moves a bank account's `last_synced_at`: only a bank fetch does.

A mapping the LLM inferred is remembered per user in `import_mappings`, keyed by
a hash of the file's header row (metadata lines above it vary between exports;
the header row does not). The next export from that bank is parsed with the
stored mapping and no model call. Forcing AI detection bypasses the memo and
replaces it — the way to fix a mapping that was wrong.

---

## 10. The categorization pipeline

Categorizing a transaction is a cost/accuracy ladder
([`src/lib/categorize/index.ts`](src/lib/categorize/index.ts)). For each pending
row, in order:

1. **Deterministic rules** (`category_rules`) — fast, free, exact.
2. **Well-known-merchant keywords** — a curated heuristic for the long tail of
   common merchants. Free.
3. **LLM fallback** — only for what the first two miss, with PII redacted, and
   flagged `needsReview` when the model's confidence is below 0.7.

Ingest runs steps 1–2 in memory, so rows land categorized. The background run
(`categorizePendingBatch`) applies the rule and keyword matches as one batch,
then groups the rest **by merchant** and asks the model about up to 25
merchants in one structured call. Each answer is applied as one batch: every
row of each merchant, plus — for an answer at confidence ≥ 0.85 — a rule with
`created_by = 'ai'` (priority 50: below the user's own rules, above the
built-in ones), so that merchant is never sent to the model again. A
low-confidence answer stays flagged for the user rather than being re-asked:
the same question gets the same answer.

Each row records **how** it was categorized in `category_source` (`rule`,
`keyword`, `llm`, `user`). That replaced reading provenance from sentinel
confidences (100 = user, 95 = keyword, 1 = rule); migration `0032` backfilled it
from them — an old LLM answer that happened to round to exactly 95 or 1 is
indistinguishable from a keyword or rule match, which is why the column exists.

> **Decision — cheapest reliable signal first.** Hitting an LLM for "MERCADONA →
> Groceries" would be slow, costly, and *less* reliable than a rule. So the LLM is
> the last resort, not the first reach, and it is asked about each merchant
> once: per merchant, not per row, and then never again once a confident answer
> became a rule. A user's pick (`category_source = 'user'`) is never overwritten
> by an automatic pass. The batch path is cursor-based so the background loop
> always terminates, and **the first failed model call ends the LLM step**: the
> run reports `unavailable` and continues with rules and keywords only, so an
> unreachable provider costs one call, not one per row.

> **Decision — learn from corrections, scoped per user.** A manual re-categorize
> doesn't just fix one row. The user can promote it to a reusable rule
> ([`categorize/rules-actions.ts`](src/lib/categorize/rules-actions.ts)) keyed on
> the cleaned merchant. Learned rules live in the *same* `category_rules` table
> with a non-null `user_id` and a lower priority number, so `loadRules(userId)`
> merges them ahead of the shared defaults — the next import of that merchant is
> categorized for free, no LLM and no repeat correction. The taxonomy stays
> shared; only the rule that maps to it is private. Creating a rule re-runs
> `recorrectCategories` so existing rows snap to it too.

---

## 11. Derived intelligence

Five features turn raw transactions into insight. They share one governing
decision.

> **Decision — transparent heuristics over machine learning.** With only a few
> months of one person's banking data, the variance is far too high for a learned
> model to add real signal — and, more importantly, the user has to *trust* the
> number. So every derived feature is arithmetic you can explain in a sentence and
> verify by hand. This is the [§1](#1-first-principles) "honest software" principle
> applied to data science: a forecast you can audit beats a black box you can't.

- **Recurring subscriptions** ([`recurring/detect.ts`](src/lib/recurring/detect.ts))
  — groups transactions by normalized merchant, snaps inter-charge gaps to known
  cadences (weekly … yearly), and accepts a group only when amount variance is
  low. Inflows (payroll) use a tighter variance bar than outflows. Sign convention
  in the stored row lets the forecast bucket each as income vs. spending. Each
  series has a `series_key` (direction + normalized merchant), unique per user:
  a re-run updates the same row (same id), the user's pause/resume
  (`user_status`) always wins over detection, and a series no longer found is
  removed only if the user never set a status on it.
  `getUpcomingRenewals` projects each active sub's next charge (`lastSeenAt +
  frequencyDays`, rolled forward to the future) for a renewal calendar, and a
  `recurring_increase` insight rule flags a charge that jumped ≥15% above its
  average — the silent price hike.
- **Internal transfers** ([`transfers/detect.ts`](src/lib/transfers/detect.ts)) —
  pairs an outflow on one of your accounts with an equal, opposite, near-in-time
  inflow on another, tags both legs with a shared `transfer_group_id`, and the
  money-math queries exclude tagged rows. Moving €500 from checking to savings is
  no longer counted as both €500 income *and* €500 expense — it's correctly
  neither, while still flowing through to balances and net worth. A manual
  "this isn't a transfer" / confirm decision (`transfer_manual`) always wins over
  re-detection.
- **Net-worth history** ([`accounts/history.ts`](src/lib/accounts/history.ts)) —
  `snapshotBalances` writes one balance row per account per UTC day (after a sync
  or a manual edit); `getNetWorthSeries` sums each day's snapshots — liabilities
  stored negative, so the result is already net of debt — to draw a real
  net-worth-over-time line instead of a reconstruction. Manual accounts
  ([`accounts/manual.ts`](src/lib/accounts/manual.ts)) hang off a synthetic
  "Manual" connection, reusing the import path's pattern so every existing join
  keeps working. [`accounts/balances.ts`](src/lib/accounts/balances.ts) sums
  bank and cash money by purpose in the home currency at stored FX rates.
- **Debts** ([`debts/payoff.ts`](src/lib/debts/payoff.ts), pure) — a debt at
  6%/year or more, or with no rate, is *expensive*. The plan pays every minimum,
  then puts the rest on the highest rate first (avalanche), month by month,
  and reports months to zero, total interest and a thinned balance curve; it
  gives up after 50 years or a year without progress. The suggested monthly
  amount is half the median monthly surplus, never below the minimums
  (`users.debt_plan_monthly_cents` holds the user's own amount).
  [`debts/data.ts`](src/lib/debts/data.ts) loads the loans in the home
  currency and builds the plan the Banks page and the dashboard show.
- **Predictions** ([`predictions/forecast.ts`](src/lib/predictions/forecast.ts)) —
  layers *fixed income* + *fixed outflows* + *habitual outflows* (stable monthly
  totals at frequent merchants) + a **median** of variable residuals. Median, not
  mean, so one moving-week or holiday doesn't poison future months. Each layer is
  separately explainable in the UI.
- **Insights** ([`insights/engine.ts`](src/lib/insights/engine.ts)) — rules
  computed **on read**, never stored: overspend, low balance, needs-review,
  on-track, goal-near, price increase. Each insight has a key naming what it is
  about (`overspend:<categoryId>:<YYYY-MM>`, `recurring_increase:<id>:<cents>`, …);
  dismissing stores the key in `insight_dismissals` and hides it for 30 days, so
  a new month or a new price is a new insight. Dashboard, bell and email digest
  all read computed − dismissed. No LLM; text lives in `messages/*.json` and is
  rendered in the user's locale on the server.
- **Opportunities** ([`opportunities/opportunities.ts`](src/lib/opportunities/opportunities.ts))
  — five generators (subscription overlap, top overspend, goal projection,
  savings runway, emergency-fund gap), each producing a concrete euro impact from
  the user's own numbers, each returning `null` when the data is too thin to be
  honest. Paired with an enum-only investor questionnaire that personalizes the
  coach's *framing* (never its recommendations).
- **Travels** ([`travels/detect.ts`](src/lib/travels/detect.ts)) — a genuinely
  novel feature: it detects trips by clustering foreign-currency (and out-of-home
  region) payments in time, then labels each trip's city. Trips themselves are
  **recomputed on every load** — never stored — because they're a pure function of
  the transactions. The *only* things persisted are the expensive-to-derive bits:
  an LLM-or-user city label per trip (`travel_city_labels`) and a city→country
  cache (`city_countries`) so the model is asked about a place name at most once.

> **Decision — persist the derivation's expensive inputs, not its output.** For
> Travels, the trip list is cheap to recompute and would only go stale if cached.
> What's expensive is asking an LLM "what country is 'Roma'?" So we cache *that*
> answer (including "tried, not a real place") and recompute the trips freely. Know
> which part of a computation is actually costly before you reach for a cache.

### 11.1 Scheduled refresh & the email digest

Most derivation runs lazily on page load or after a sync, which means it only
happens while someone has the app open. In hosted mode a pair of cron endpoints
([`api/cron/sync`](src/app/api/cron/sync/route.ts),
[`api/cron/digest`](src/app/api/cron/digest/route.ts), wired from `vercel.json`)
keep things fresh in the background. Both are gated by a `CRON_SECRET` bearer
token — Vercel Cron sends it automatically — and return `503` when no secret is
configured, so the surface is closed by default.

- `cron/sync` runs the no-key-needed recompute for every non-guest user
  ([`cron/jobs.ts`](src/lib/cron/jobs.ts)): re-detect recurring subscriptions
  and transfers, snapshot balances (insights need nothing: they are computed on
  read). Each user is isolated in its own try/catch so one
  failure never aborts the batch. (Pulling *new* bank transactions headlessly is
  deliberately out of scope — it's provider-specific and touches the sensitive
  key-handling path; an in-app sync still does that.)
- `cron/digest` emails opted-in users their active insights
  ([`digest/deliver.ts`](src/lib/digest/deliver.ts)).

> **Decision — the email digest is the one outbound channel, so it's doubly
> gated.** Email is the only feature that sends user-derived content off the box
> (the Investments tool sends ticker symbols for market data, never amounts; see
> [§11.2](#112-investments-a-ledger-not-positions)).
> It fires only when *both* a per-user `digest_email_opt_in` (off by default) and
> a `RESEND_API_KEY` are present, and it sends the same insights the dashboard
> shows, rendered in the user's language, so no extra data is shaped for it. Delivery uses Resend's HTTPS API via `fetch` —
> no SDK dependency added. Web push (which needs VAPID signing and a heavier
> library) is intentionally deferred.

### 11.2 Investments: a ledger, not positions

`/investments` is the first entry in the sidebar's **Tools** group. It is on in
local mode and off in hosted mode unless `INVEST_ENABLED=on`
([`investments/config.ts`](src/lib/investments/config.ts)); every server action
checks that, refuses guests, and validates its input with zod.

> **Decision — the transaction ledger is the source of truth.** Buys, sells,
> dividends, fees and broker transfers are rows in `invest_transactions`.
> Holdings are never stored: [`lots.ts`](src/lib/investments/lots.ts) rebuilds
> FIFO lots on every read, matched per (security ISIN, ownership) across all
> brokers, which is Spain's rule for homogeneous securities (Art. 37.2 LIRPF).
> Realized gains are computed, not saved, so editing a buy from 2021 re-prices
> every later sell. A transfer moves lots between brokers with their original
> dates and cost and realizes nothing. Any write that would leave a sell with
> more units than were held at the time is refused, so the lot engine never
> guesses.

**Representation rule.**
- **Units** are integers in `units_e8` (10⁻⁸ of a unit), so partial sells sum
  exactly and never leave a "zombie" lot of float residue.
- **Money** is integer cents in the home currency, with a `currency` column
  beside it.
- **Prices and FX rates** are `real`: observations, not balances. Prices are in
  the quote currency's major unit, with `price_scale` applied on ingest (GBX
  pence become GBP).
- **Weights** are basis points.
- **Days** are exchange-local `YYYY-MM-DD`.

**Prices.** [EODHD](src/lib/investments/providers/eodhd.ts) is the market data
provider, behind the `MarketDataProvider` interface; without an
`EODHD_API_KEY` the tool runs in manual-price mode.
- **Valuation** uses the raw daily close, which is on the as-executed basis, so
  a buy from before a split stays at the price actually paid.
- **Split-adjusted and total-return series** are computed in code from raw
  closes, splits and unadjusted dividends
  ([`adjust.ts`](src/lib/investments/adjust.ts)), so they can't go stale. The
  provider's adjusted close is ignored.
- **Typed prices.** A manual closing price never overwrites a provider bar.
- **Entry price.** A buy recorded without a price
  ([`entry-price.ts`](src/lib/investments/entry-price.ts)) snaps an
  out-of-hours instant to the next session's open, as a market order would
  have filled. It uses an intraday bar when the plan has one, otherwise the
  daily open or close. The dialog previews the result before anything is
  saved.

**FX.** [`fx.ts`](src/lib/investments/fx.ts) stores the ECB's daily reference
rates in `invest_fx_rates`. Crosses go through EUR, a lookup takes the latest
rate on or before the day, and a rate more than a week older than its day is
flagged in the UI. Value = units × price × rate. The gain splits into a price
effect (`units × (p₁ − p₀) × fx₀`) and a currency effect (`units × p₁ ×
(fx₁ − fx₀)`). The annual return is an XIRR over the ledger's cash flows.

**Two kinds of table.**
- **A shared market cache** with no user: securities, listings, price bars,
  corporate actions, FX rates and news. A wipe keeps it for the seeded
  instruments, like the city cache, and deletes the instruments a person added.
- **Per-user tables**: settings, brokers, transactions, and, for the
  recommendation and monitoring work that follows, analyses, recommendations,
  alerts and the journal.

All of them arrived in migration 0034.

**Outbound requests** go through [`providers/http.ts`](src/lib/investments/providers/http.ts):
- a fixed host allowlist, https only;
- manual redirects, each re-checked against the allowlist (at most 3);
- a 5 MB response cap and a timeout;
- the API key redacted from every error and log line;
- a generic User-Agent.

Symbols must match `CODE.EXCHANGE` before they are URL-encoded into a request.

### 11.3 Investments: recommendations, rules first

The Recommendations tab shows three tiers, each a set of sleeves that sum to
10,000 bps with a band around every target
([`tiers.ts`](src/lib/investments/tiers.ts)): Conservative 39/61, Moderate
60/40 and Aggressive 78/22 equity/rest, three of MyInvestor's rungs. The
investor profile picks the highlighted tier, capped by horizon and age; a
preference in settings overrides it.

> **Decision — a plan always exists without a model.**
> [`baseline.ts`](src/lib/investments/baseline.ts) fills each core sleeve with
> one fund by fixed rules: buyable (UCITS, EU-listed, not leveraged) with the
> sleeve's exposure, then a fund already held, an accumulating class (Spain),
> a home-currency listing, the lowest TER and the largest fund. The satellite
> stays at zero. An optimizer
> ([`analysis/quant.ts`](src/lib/investments/analysis/quant.ts)) then departs
> from that plan, inside the tier's bands and caps, where the data gives a
> reason. A model, when one is configured, never sets a weight: its opinion on
> the candidates is one weak view among those the optimizer weighs, and it
> explains the finished plan. It cites facts and headlines by id, and code
> resolves both.

**Money and orders.** [`sizing.ts`](src/lib/investments/sizing.ts) turns the
ledger and the accounts into an amount: liquid balance in the home currency,
minus an emergency fund (3 to 6 months of spending, from the profile and how
variable income is), a month's buffer and goals due within two years, times
the share the user deploys. Money the user marked as the emergency fund stays
out even past the target, and the monthly contribution comes from the surplus
left after the debt plan's payment. Guards stop it while there is expensive
debt (checked first: it needs no history), when history is too short, the
horizon is under three years or the emergency fund isn't there. The analysis
prompt gets the same picture in a rounded `FINANCES` line.
[`orders.ts`](src/lib/investments/orders.ts) plans orders for the whole
portfolio (target value = holdings + new money): new money closes the gaps,
underweight lines first, in whole units by default, and the change stays as
cash. Sells appear only when a band breaks, six months of contributions
couldn't fix it and the user allows them, capped at 10% of the holdings per
run. [`projection.ts`](src/lib/investments/projection.ts) projects the
mix from cautious per-sleeve assumptions ([`cma.ts`](src/lib/investments/cma.ts)),
never trailing returns: closed-form percentiles for a lump sum, a seeded Monte
Carlo with contributions.

**The analysis** ([`analysis/run.ts`](src/lib/investments/analysis/run.ts))
runs after the response (`after()`), one row per run in `invest_analyses`;
the tab polls its status.
1. Refresh prices for the universe, FX and the VIX, macro series and the curated
   stocks' filings, then compute home-currency statistics and beta for every
   candidate.
2. When a model will be used, refresh headlines
   ([`news.ts`](src/lib/investments/news.ts)): Google News searches on fixed
   topics and on the curated stocks the factor ranking puts first, so no query
   depends on what anyone holds.
3. Per tier, without a model: the baseline, up to 32 candidates and, with
   enough price history, the optimizer's plan. It starts from the baseline and
   moves only where factor scores or bond yields say so. Without that history
   the baseline stands.
4. The model's stages
   ([`analysis/stages.ts`](src/lib/investments/analysis/stages.ts)):
   - **Brief** and **research** (cloud models only), once per run and on public
     data only: a reading of the market, and a rating of tilts and satellites
     in batches of eight. Each question is normally asked three times and the
     middle rating counts. The optimizer then runs again with the ratings as
     one more weak view.
   - **Explain**, per tier: claims about the finished plan, citing facts by id.
     Code checks them and may ask for one repair.
   - **Critic** (cloud models only), per tier: an independent call checks every
     claim. A rejected one is rewritten once, checked again, and dropped if it
     still fails.

   No stage is asked for a weight. If the model is refused or stops answering,
   the plans code made stand.
5. [`stability.ts`](src/lib/investments/analysis/stability.ts) keeps the
   current plan unless an instrument can't be recommended any more, a sleeve or
   a tilt moved at least 3 points, or a plan of a higher kind arrives (rules,
   then optimizer, then model-reviewed). A large move must also be worth its
   fees and tax. A plan of a lower kind replaces a higher one only when an
   instrument became invalid, so an outage can't undo a reviewed
   recommendation.
6. One `db.batch`: superseded rows, new `invest_recommendations`, journal
   entries (`analysis_run`, `reconfirmed`) and the analysis with its prompt and
   input hashes, model and digest.

**The read model** ([`recommendations.ts`](src/lib/investments/recommendations.ts))
shows each tier's current plan, the rows of its latest analysis, whatever
their status, or a live baseline preview before any run. Orders and
projections are recomputed on every read from today's prices and money; the
order stored with a recommendation records what was advised. A buy recorded
from a recommendation links to it in the ledger and marks it accepted (only
the owner's own, for the same security); a dismissal keeps the row and counts
its weight as cash. Both go to the journal, which the advisor's memory reads
later.

### 11.4 Investments: monitoring and alerts

**Triggers** ([`review/triggers.ts`](src/lib/investments/review/triggers.ts))
are pure measurements on the home-currency series: a fall from the average
entry or from the peak since the first buy (thresholds per tier), two closes
under the 200-day average after weeks above it, a confirmed death cross, the
month's volatility at 1.8× the year's, a 3σ one-day fall that the next bar
keeps, and two risk headlines (English or Spanish keywords) within a day.
A spike the next bar takes back is a bad tick; a jump the size of a split
ratio is flagged as missing data and holds every other signal back.

> **Sleeve policy (D5).** Core holdings (broad equity, bonds, cash) never get
> an exit signal: a fall is shown in context, with how it compares to the
> fund's own history, and drift past the 5/25 bands becomes a rebalancing
> alert. Only satellites, real assets and foreign cash get sell calls.

**Base rates** ([`base-rates.ts`](src/lib/investments/base-rates.ts)) replay
each trigger over five years of the holding's history and report what
followed: the number of earlier episodes and the median return 3, 6 and 12
months later. The count always travels with the medians.

**The review** ([`review/run.ts`](src/lib/investments/review/run.ts)) loads a
snapshot ([`review/signals.ts`](src/lib/investments/review/signals.ts)),
writes the rules alerts (context, drift, take profit, stale data, dividends
to record), and sends holdings with exit signals to the model in batches of
ten (`invest-review`: 12 operations an hour, one repair each). The model
answers hold, consider_close or close per holding, citing stat keys and
headline ids that code resolves; a hold goes to the journal and stands for a
week unless a new or more severe signal appears. With no model, a severe
signal still gets a `rules` alert with the facts.

**Alerts** ([`alerts.ts`](src/lib/investments/alerts.ts)) are keyed by the
condition (`exit:<securityId>`, `drift:<tier>`, `dividend:<listing>:<exDate>`),
one per user and key. A dismissed alert comes back only when it escalates; a
cleared or acted-on one keeps its row with the key released, so nothing is
deleted and every step is in the journal. A sell or dividend recorded from
an alert links to it and marks it acted on. Warnings and worse appear in the
bell (`invest_alert:<id>`), as does `invest_paused` when the shared price or
history job, or the user's review, has failed three times in a row. The
email digest leaves both out.

**The scheduler** ([`scheduler/`](src/lib/investments/scheduler)) starts from
[`src/instrumentation.ts`](src/instrumentation.ts) on the Node.js runtime
only: not during `next build`, on Vercel, in tests, with the feature off or
with `INVEST_SCHEDULER=off`, and not on a database without the invest tables
(it logs "run pnpm db:migrate" once). A `globalThis` singleton survives hot
reloads, every job runs under a lease in `invest_jobs` (one conditional
upsert, so two servers on one file never run the same job), the timer is
unref'd, and a tick runs at most four jobs so a catch-up after days offline
is spread out. Failures back off 1, 2, 4… minutes, up to six hours.

| Job | When |
|---|---|
| `prices` | Every `INVEST_PRICE_REFRESH_MIN` minutes while a held listing's exchange is open, and once after the close |
| `history` | Every six hours: bars, splits, dividends and FX for what is held |
| `news` | Every two hours, when anyone holds a stock: the curated stocks' feeds, the same list for everyone |
| `review:<user>` | Every `INVEST_REVIEW_HOURS`, and at once when a refresh finds an unreviewed severe signal |
| `analysis:<user>` | `INVEST_ANALYSIS_HOURS` after the user's last analysis (never the first one) |
| `backup` | Weekly `VACUUM INTO data/backups/financial-coach-YYYY-MM-DD.db`, owner-only, newest eight kept ([`backup/snapshot.ts`](src/lib/backup/snapshot.ts), shared with `/api/backup`) |

The `news` job also prunes headlines past the 90-day retention when it has
nothing to fetch, so the table shrinks even after the last stock is sold.

### 11.5 Investments: memory, track record and the rest

**Memory** is the journal read back. [`memory.ts`](src/lib/investments/memory.ts)
loads the last 180 days (at most 400 rows) and
[`memory-digest.ts`](src/lib/investments/memory-digest.ts) turns them into
events: plan changed or kept, recommendation accepted or dismissed, bought,
sold, alert acted on or dismissed, a review's hold, and proposals. The prompt
gets at most twelve lines per tier, newest first, each built from enums, a
day and a symbol, so a note the user typed never reaches the model. Rule 10
asks it not to bring back a dismissed instrument without a reason in
`continuity`; `pnpm eval:invest` measures how well a model obeys. The Memory
card shows the same events, with runs of reconfirmations collapsed.

> **Decision — the track record is out of sample.**
> [`track-record.ts`](src/lib/investments/track-record.ts) replays every
> plan a tier has had from the trading day *after* its analysis, so a plan
> can't earn the move that produced it. Each plan is held at its mix,
> rebalanced daily, with its cash sleeve earning nothing; the next plan takes
> over on its own start day. The benchmark is the rules-based plan stored
> with each analysis (`baseline_json`), replayed the same way, so the excess
> is what the model's refinements added. What the user actually holds is a
> time-weighted return on the position values, with buys and sells as flows
> at the end of their day. All three are home-currency total returns, from
> the stored bars ([`track-record-data.ts`](src/lib/investments/track-record-data.ts)).

**AI proposals** ([`proposals.ts`](src/lib/investments/proposals.ts)). The
answer schema has a required `proposals` list (strict structured-output
modes need required fields). After an analysis, up to three new symbols go
through the symbol pipeline: the `CODE.EXCHANGE` regex, then a provider
search that must return that exact symbol. Indices, currencies and leveraged
products are dropped. A survivor is stored as a `candidate` listing with
`metadata_source = ai`, which `buyability` blocks until confirmed. Confirming
takes the ISIN (checksum checked; a known ISIN moves the listing to that
security) and, for funds, a UCITS tick, then activates the listing. Rejecting
marks it invalid. Either way the listing stays in the universe, so the model
can't propose it again.

**Market events** ([`review/market.ts`](src/lib/investments/review/market.ts))
run inside the review. A VIX close above 30 (from the last closed weekday or
the one before it; an older one counts as unknown), or the tier's core equity
benchmark down 10% over a month, adds a `market:<tier>` alert of kind
`rebalance`: each sleeve against its band and the groups new money should
fill first, largest gap first. It is context, at info severity, so it stays
out of the bell: a broken band is already the drift alert's warning. It never
changes instruments. A `market_event` journal entry is written
at most once a day.

**Currency exposure** ([`exposure.ts`](src/lib/investments/exposure.ts)) is
look-through, so it ignores the quote currency where it can:
1. the security's own `ccy_exposure_json`;
2. the hedge currency;
3. approximate index weights per exposure key, dated `LOOK_THROUGH_AS_OF`;
4. the stock's country;
5. the quote currency, shown as a guess.

**Tax** ([`tax/es.ts`](src/lib/investments/tax/es.ts), pure, and
[`tax/index.ts`](src/lib/investments/tax/index.ts)) is an estimate for Spain
only, and only with a EUR home currency.
- Each year's savings base: realized gains and losses and dividends.
- The two-month rule: a loss is deferred when the same security is bought
  within two months before or after the sale, or twelve months when it isn't
  on an EU-regulated market. The deferral is proportional to the units
  bought back, and it is released when those units are sold.
- Net losses offset up to 25% of dividends. The rest carries forward four
  years.
- The year's own tax scale, or the nearest known one, marked as assumed.

**The advisor chat** gets an `investments` block in its snapshot
([`advisor-snapshot.ts`](src/lib/investments/advisor-snapshot.ts)):
- the tier;
- the invested value in whole units;
- up to twelve holdings, by symbol, name, sleeve, weight and gain;
- the tier's current plan;
- up to five open alerts;
- the foreign-currency share.

There are no brokers, notes or account names. The chat's rule against naming
instruments stays. Its one exception is that it may discuss the instruments
in that block. For anything else it points to `/investments`.

**Settings** (the Investments page's Settings dialog) store:
- the jurisdiction;
- the background analysis and review switches;
- per-sleeve return and volatility overrides, as `cma_json` with an `asOf`
  never older than the defaults';
- inflation.

Brokers and sizing overrides keep their own dialogs.

---

## 12. Frontend architecture

### 12.1 The server/client boundary

The default is a **server component**. A component becomes a client component
(`"use client"`) only when it needs interactivity, browser APIs, or hooks. This
keeps the JS bundle small and the sensitive logic server-side.

> **Hard-won lesson — what can cross the boundary.** Props passed from a server
> component to a client component must be *serializable*. Two production crashes
> early on came from violating this: passing a Lucide icon *component* (a
> `forwardRef` object) and passing a translation *function* as a prop. The fixes —
> pass a pre-rendered `ReactNode` instead of a component, and have client
> components call `useTranslations()` themselves — are now patterns. React elements
> are plain data and serialize fine; functions and component classes do not. If
> you take one practical thing from this section, let it be that.

### 12.2 State management

Most state is server state (the DB) reflected through RSC. The little genuinely
*client* state — the privacy blur and the display-currency toggle — lives in
`zustand` stores ([`src/lib/privacy`](src/lib/privacy),
[`src/lib/currency`](src/lib/currency)), persisted to `localStorage`. No context
provider tree, no prop-drilling; a component subscribes to exactly the slice it
needs. The few client-fetched bits call server actions directly.

### 12.3 i18n, theming, PWA

- **i18n** — `next-intl` with full ES/EN parity (enforced socially via the PR
  checklist), ICU plurals, and a cookie-driven locale resolved in
  [`src/lib/i18n`](src/lib/i18n). Spanish is the default locale. Server
  components translate on the server; the client provider receives only the
  namespaces client components read ([`client-messages.ts`](src/lib/i18n/client-messages.ts),
  about half the catalog), and a test fails when a client component uses one
  that is not listed.
- **Theming** — `next-themes` (dark by default; light and system too) with the
  anti-FOUC boot script bound to the CSP nonce, so the strict policy doesn't
  flash the wrong theme.
- **PWA** — a manifest and service worker make it installable on iOS/Android.
  The worker precaches only static, data-free files (`fc-static-v3`); app
  pages and `/api` are never cached, and a test runs the worker in a sandbox
  to prove it. Icons are rendered from the mark's single geometry
  (`src/components/brand/mark-geometry.ts`) by `scripts/brand/render-icons.tsx`.

### 12.4 Navigation: five hubs

[`src/components/shell/hubs.ts`](src/components/shell/hubs.ts) is the one
source for navigation: Home, Money, Plan, Invest and Coach, each with its
sections (Invest is hidden when the tool is off). The rail (desktop), the
floating tab bar (phones), the pill tabs, the page headings and ⌘K all read
it, and a test checks that every section is a real page in both languages.
URLs never changed: the hubs group existing pages. Settings, bank connections,
theme, language, currency, the tour and Lock sit in the profile sheet behind
the avatar.

- **⌘K** (`src/components/command`, `src/lib/command`) jumps to sections, runs
  actions and searches the user's transactions, holdings, accounts, goals and
  categories through a zod-validated server action. Queries are never stored,
  and a term sent to the transactions screen travels in memory, not the URL.
- **Stories and the monthly recap** (`src/components/stories`,
  `src/lib/recap`) turn insights into full-screen cards with a mini chart each.
  The cards and their charts are rendered on the server. The client gets that
  markup plus, for the "See all" list, each insight's title, sentence and link
  (`listedInsight`): the raw `metrics` behind the charts stay on the server.
  The sentences themselves can name amounts, so they are blurred in privacy
  mode.

---

## 13. Quality & delivery

The testing strategy is a pyramid weighted toward the layers where bugs *hurt*:

- **Unit tests (Vitest)** concentrate on the load-bearing pure logic: crypto,
  redaction, categorization rules/heuristics, recurring detection, travel location
  parsing, CSV parsing, the advisor context/prompt, currency math. These are
  fast, deterministic, and where a regression would corrupt data or leak PII.
- Tests run in Vitest's node environment (no DOM): server code, the proxy
  (on real `NextRequest` objects) and the service worker's policy.
- **End-to-end** flows are checked in a browser against a production build on a
  scratch database. The one automated browser suite is the **visual review**
  below (Playwright, [`e2e/visual`](e2e/visual/README.md)).
- A shared in-memory DB fixture ([`src/test/db-fixture.ts`](src/test/db-fixture.ts))
  lets data-layer tests run against a real (ephemeral) SQLite instance.

**CI** ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs lint →
typecheck → test → `pnpm audit` → build on every push and PR, plus a dedicated
**gitleaks** job. **CodeQL** and **Dependabot** cover code scanning and dependency
updates. A pre-commit hook ([`.githooks/pre-commit`](.githooks/pre-commit)) runs
gitleaks, lint and typecheck in hardened, network-less containers
([`compose.hooks.yaml`](compose.hooks.yaml)) so a secret never reaches a commit.

**Visual review.** For every PR that can change how pages look, the `visual`
job photographs each page on the PR's base and on the branch (desktop and
phone, on one copy of the fictional showcase seed) and writes the pairs that
differ, with a pixel diff, into the PR's description. The images live on the
`ci-screenshots` branch, removed when the PR closes. A changed page never fails
the job; it shows the reviewer what changed. How it works and how to add a page:
[`e2e/visual/README.md`](e2e/visual/README.md).
The lockfile is committed; supply-chain risk is treated as a first-class threat ([§7](#7-security-architecture)).

> **Decision — Biome over ESLint + Prettier.** Two tools (lint + format) with
> overlapping concerns, plugin sprawl, and config that drifts between machines,
> versus one fast Rust binary that does both with near-zero config. For a project
> that values calm and consistency, the consolidation is worth more than the
> marginal rule coverage a maximalist ESLint setup would add.

---

## 14. Cross-cutting lessons

If you're reading this to learn how to make these calls yourself, here is the
distilled reasoning that recurs throughout the codebase:

1. **Name your principles, then let them decide.** The four principles in
   [§1](#1-first-principles) resolve the *vast* majority of "which way should this
   go?" questions without a meeting. Architecture is mostly the disciplined,
   repeated application of a few priorities.

2. **Put variability behind one seam.** Two auth modes, four LLM providers, three
   bank providers — each is a sprawling source of difference collapsed to a single
   resolution point (`getCurrentSession`, `getLanguageModel`, the provider
   contract). The rest of the app stays simple because the *complexity is
   localized*, not eliminated.

3. **Choose the cheapest reliable mechanism, escalate only when it fails.**
   Rules before keywords before LLM; deterministic heuristics before ML; a file
   before a cluster. Reaching for the powerful tool first is the most common
   over-engineering mistake.

4. **Make failure modes fail safe.** Un-backfilled rows are invisible, not
   universal. A rotated secret kills sessions, not data integrity. An offline LLM
   leaves rows pending, not corrupted. Decide what happens when each layer breaks
   *before* it breaks.

5. **Minimize what crosses every boundary.** Bytes to the network (only
   what a feature needs, identifiers masked), data to the client (serializable, non-sensitive), scope on
   every query (always the session's user). The boundary is where security and
   correctness are won or lost.

6. **Own the 100 lines when the abstraction doesn't fit.** The custom migrator
   and the custom session store both replaced a library that *almost* worked.
   Knowing when to drop down a level — and when not to — is a senior skill.

7. **Optimize for trust, because trust is the product.** Honest forecasts,
   no invented numbers, no regulated advice, explicit consent, local-first
   defaults. In a finance app, a single breach of trust costs more than any
   feature can earn back.

---

## 15. Where things live

```
src/
├── proxy.ts                  # Next 16 middleware: auth gate + per-request CSP nonce
├── app/                      # App Router: pages (RSC), layouts, API route handlers
│   ├── api/                  #   streaming chat, auth, backup, export, exchange-rate, health, cron/*
│   ├── (app)/                #   signed-in pages under the Tides shell (layout.tsx), plus
│   │                         #   loading.tsx and error.tsx, grouped into five hubs:
│   │                         #   Home (/), Money (transactions, banks, subscriptions,
│   │                         #   travels, import), Plan (categories, goals, predictions,
│   │                         #   opportunities), Invest (investments), Coach (advisor);
│   │                         #   settings sit outside the hubs
│   ├── lock/  onboarding/    #   the two pages outside the shell
│   └── layout.tsx            #   root: theme + intl providers, PWA register
├── components/               # UI. ui/ = Tides primitives (Radix where it helps); the rest per feature
│   ├── ui/  money/  charts/  shell/  home/  stories/  command/  brand/
│   └── advisor/  travels/  transactions/  accounts/  pin/ …
├── db/
│   ├── schema.ts             # the canonical domain model
│   ├── client.ts             # libSQL connection (file or Turso), URL normalization
│   ├── migrations/           # generated .sql + meta/_journal.json
│   └── seed-*.ts             # default categories & rules
├── lib/                      # all business logic — server-only, framework-agnostic
│   ├── auth/                 #   PIN, sessions, OAuth config, guest mode
│   ├── crypto.ts redact.ts   #   encryption + PII stripping (pure, tested)
│   ├── env.ts                #   zod-validated, fail-fast env
│   ├── llm/                  #   provider resolver (the AI seam)
│   ├── advisor/              #   context builder, system prompt, conversations, digest
│   ├── gocardless/ truelayer/ providers/demo/   # bank providers (client/credentials/normalize/sync)
│   ├── import/               #   CSV/XLSX ingest + AI column mapper + batches
│   ├── categorize/           #   rules → keywords → LLM ladder + learned per-user rules
│   ├── transfers/            #   internal-transfer pairing + exclusion
│   ├── recurring/ predictions/ insights/ opportunities/ travels/   # derived intelligence
│   ├── dashboard/ transactions/ categories/ goals/ accounts/       # read/write helpers per feature
│   │                         #     (accounts/ = manual accounts + balance-history snapshots)
│   ├── cron/ digest/         #   scheduled recompute jobs + opt-in email digest (hosted)
│   ├── investments/          #   the Investments tool: providers/ (EODHD, RSS, allowlisted fetch),
│   │                         #     universe + symbols, market store, fx, ledger + lots,
│   │                         #     entry price, portfolio read models, server actions;
│   │                         #     tiers, sizing, orders, baseline, stats, projections, news,
│   │                         #     analysis/ (candidates, prompt, validate, stability, run)
│   │                         #     and the recommendations read model; review/ (triggers,
│   │                         #     signals, market, prompt, validate, run), base rates, alerts,
│   │                         #     scheduler/ (guards, lease, jobs, tick loop); memory + digest,
│   │                         #     track record, proposals, currency exposure, tax/ (Spain),
│   │                         #     and the advisor chat's snapshot
│   ├── backup/               #   VACUUM INTO snapshots (download route + weekly backups)
│   ├── security/             #   csrf, rate-limit
│   ├── charts/               #   pure chart geometry: scales, LTTB, squarify, sankey, waterfall
│   ├── command/ recap/ networth/   # ⌘K search, monthly recap, unified net worth
│   ├── i18n/ currency/ privacy/ format/ settings/                  # cross-cutting
│   └── ...
├── styles/tides/             # design tokens, Tailwind theme, glass, motion, tour
├── messages/                 # en.json / es.json (next-intl)
└── test/                     # vitest setup + in-memory DB fixture

scripts/                      # migrate, seed-dev, seed-showcase, backfill-ownership, launchers,
                              # brand/render-icons, build-world-map
docs/                         # security, bank-setup, llm-providers, phase logs
```

---

*This document describes the system as built. When you change the system,
change this document — an architecture doc that lies is worse than none. For the
running threat model see [docs/security.md](docs/security.md); for setup see
[SETUP.md](SETUP.md); for the contribution workflow see
[CONTRIBUTING.md](CONTRIBUTING.md).*
