# Financial Coach

> Your personal AI financial coach — local-first, private by default, open source.

## What this is

A web app that aggregates your bank transactions via PSD2 Open Banking, categorizes them with an LLM, detects recurring subscriptions and trips abroad, forecasts your cash flow, surfaces concrete money-saving opportunities, and gives you personalized, data-grounded financial advice.

**Prefer to see it?** The **[Atlas](atlas/README.md)** explains the whole project with diagrams and live components, in English and Spanish.

**Want to understand how it's built?** Read **[ARCHITECTURE.md](ARCHITECTURE.md)** — a detailed, decision-by-decision tour of the system (and a case study in architecting a privacy-first product).

**Two ways to run it:**

- **Local mode** (default) — single-user, PIN-gated, SQLite on disk. Your financial data never leaves your machine without your explicit consent.
- **Hosted mode** — multi-user, OAuth (Google / Microsoft / GitHub), libSQL (Turso) backend. Deploys to Vercel in minutes. Designed for sharing an instance with family or close friends.

Designed for Spanish banks first, English fully supported. Works as an installable PWA on iOS and Android.

**New here?** Start with **[SETUP.md](SETUP.md)** for a non-developer walkthrough.

**What it isn't**
- Not a bank. It reads your data, it never moves your money.
- Not investment advice. The coach chat won't tell you what to buy or sell, and the Investments tool's suggestions are automated information, not regulated advice (see the [disclaimer](#investments-disclaimer)).
- Not an ad-supported SaaS. No telemetry, no analytics, no third-party trackers.

## Features

- **The Tides design.** Dark first, with a full light theme, liquid glass and an ambient colour per hub that shifts as you move. Everything sits in five hubs (Home, Money, Plan, Invest, Coach): a floating tab bar on phones, a slim rail on desktop, and settings, theme, language and Lock behind your avatar. Every feature has a chart that goes with its numbers: scrub-able lines, liquid gauges for budgets and goals, a donut of where this month's money went, a world map of your trips. Gains are ▲ and losses ▼, never colour alone, and reduced motion and reduced transparency are respected.
- **⌘K.** Press ⌘K, Ctrl+K or `/` to jump to any page, run an action (theme, currency, privacy, lock) or find a transaction, holding, account, goal or category. Nothing you type is stored.
- **Stories and a monthly recap.** Insights open as full-screen cards with a small chart each, and last month gets a short recap: what you saved, top categories, pace, net worth and subscriptions.
- **PIN-gated, encrypted vault (local mode).** AES-256-GCM + scrypt. A random data key encrypts your data; your PIN + `APP_SECRET` together unlock it, so changing the PIN never touches the data. Sessions persist across dev restarts (libSQL-backed, SHA-256-hashed cookie tokens, data keys wrapped at rest).
- **OAuth sign-in (hosted mode).** Auth.js v5 with Google, Microsoft (Entra), and GitHub. Multi-user, one account per OAuth identity.
- **libSQL / Turso backend.** Same Drizzle schema runs against a local SQLite file or a hosted Turso replica — switch via `DATABASE_URL`.
- **Bank aggregation via GoCardless PSD2.** Spanish banks first-class; most of Europe supported. Read-only access — the app never requests payment scopes. **Demo mode** lets you explore the app with synthetic data — no API keys needed.
- **TrueLayer connector.** Alternate Open Banking provider with better Live coverage for some banks (Santander ES, BBVA, Revolut, Monzo). Credentials stored AES-256-GCM in your local DB.
- **CSV + XLSX import.** Drop a bank statement into the import flow — XLSX converted server-side via SheetJS, then parsed like any CSV. Account-aware deduping, initial-balance detection. Choose the account it goes into, or let the file's account number decide.
- **Transactions + categories.** Rule-based matcher runs first (fast, deterministic); LLM fallback categorizes the rest with a confidence score and a "needs review" queue. Full merchant editor, keyboard-driven category picker.
- **Home.** Net worth as a line you can scrub from one week to everything, what it's made of, this month's income, spending and pace against the month before, accounts grouped by what they're for, budgets, recent activity and what needs your attention. A Focus view keeps only the essentials.
- **Predictions.** A dedicated forecast page that projects next months' cash flow from transparent, explainable layers — fixed income, recurring outflows, habitual spend, and a median of the variable residual (median, not mean, so one holiday month doesn't poison the projection). No black-box ML; every number is auditable.
- **Travels.** Automatically detects trips — clusters of foreign-currency (or out-of-home-region) payments close in time — and labels each trip's city. Trips are recomputed on every load; only the hard-won city/country labels are cached (LLM-resolved once, then editable by you).
- **Opportunities.** Deterministic, data-grounded money-saving suggestions (subscription overlap, top overspend, goal projections, savings runway, emergency-fund gap), each with a concrete euro impact computed from your own numbers. An optional, enum-only investor questionnaire lets the coach tailor *framing* — never specific instrument picks.
- **Investments (Tools).** Record what you hold, bought today, years ago or at another broker, and see its current value and real gain or loss: fees, dividends with their withholding, broker transfers, and the gain split into price and currency effects. Holdings are FIFO lots per ISIN across brokers (Spain's rule for identical securities), computed on read from a transaction ledger, so editing an old buy updates every later sell. History groups realized gains by asset, month and year, with win rate, holding time and a money-weighted annual return (XIRR). Prices come from [EODHD](https://eodhd.com) with your own API key, or you type them; exchange rates come from the ECB. A monitor inside the server watches what you hold: falls from your entry or the peak, trend breaks, volatility spikes, one-day shocks and risk headlines. Satellite holdings, metals and currencies can get a sell call, explained with the numbers, what followed similar signals in the past, and the headlines behind it; core funds get context and rebalancing instead of a panic sell. Alerts show in the Alerts tab and the bell, never in the email digest. The same monitor keeps a weekly copy of the database in `data/backups/`. On by default in local mode, off in hosted mode unless `INVEST_ENABLED=on`. See the [disclaimer](#investments-disclaimer).
  - **Recommendations.** Three risk tiers on fixed equity/rest splits (Conservative 39/61, Moderate 60/40, Aggressive 78/22), with your investor profile picking the highlighted one. Each tier always has a rules-based plan of low-cost UCITS funds, accumulating classes where there's a choice; an optimizer adjusts it within the tier's bands where risk, trend and company data give a reason. Your configured AI model gives an opinion on the candidates, which counts as one weak signal, and explains the plan, where any sentence with a number must cite the app's data; code alone sets every weight, cap and number. The Ideas tab shows what that rests on: how the model read the market and the data and headlines behind each point, how many instruments had a current price, what the last run changed or why it didn't, and for each instrument its scores against similar ones, the model's opinion and its share of the plan's risk. How much to invest comes from your own money: liquid balance minus an emergency fund (or everything you've marked as your emergency fund, if more), a month's buffer and goals due within two years, with the monthly amount net of your debt payments. Expensive debt (6% a year or more, or no rate entered) pauses new investing until it's paid; cheaper debt only gets a notice. Orders are whole units by default, buys first, sells only if you allow them. Projections use cautious long-run assumptions (P10/P50/P90, nominal and in today's money), never recent returns. Every recommendation, and what you did with it, is kept.
  - **Memory and track record.** The advisor remembers what it recommended and what you did with it (bought, dismissed, held through an alert), shows that history per tier, and gives the model the recent decisions (as fixed phrases, never your notes) so the next plan builds on them: it is asked not to bring back what you dismissed without saying why. The track record measures each tier's plans out of sample, from the trading day after the analysis, against the tier's rules-based benchmark and against what you actually hold (time-weighted, in your home currency). It also splits the result into what the rules, the optimizer, the model's opinions and keeping the plan each added, and once at least 30 of the model's favourable opinions are old enough to judge, over six months or more, its weight shrinks with its record of beating similar instruments.
  - **Instruments the AI proposes.** The model may suggest up to three instruments outside the curated list per analysis. Each must exist at the data provider; it waits under Recommendations until you check its ISIN (and, for a fund, that it is UCITS) and confirm it. Until then it is never recommended, and a rejected one isn't proposed again.
  - **Market events.** When the VIX closes above 30 or your tier's core equity fund falls 10% in a month, the Alerts tab gets one rebalance check: where each sleeve stands against its band and where new money should go first. It never swaps instruments, and it doesn't ring the bell, since a broken band already has its own alert.
  - **Currency exposure and tax estimate.** The Portfolio tab shows which currencies your holdings really move with (a world ETF quoted in euros is mostly dollars), from approximate index weights. For Spain, History estimates each year's savings-base tax: gains and losses, the two-month rule (one year for securities not on an EU-regulated market) with the deferred loss released when the blocking units are sold, the 25% offset against dividends and the four-year carry-forward. Estimates only; your tax return is yours.
  - **Advisor settings.** Tax jurisdiction, background analyses and reviews, and your own long-run return and volatility assumptions per sleeve and inflation for the projections.
- **Spending heatmap.** Calendar-style view of daily spend and monthly savings, with red/green intensity normalized across the year.
- **Manual entry + import history.** Add one-off cash transactions by hand, to any of your accounts; every CSV/XLSX upload is grouped into a deletable batch with an AI-assisted column mapper for unfamiliar bank export formats.
- **Multi-currency display.** Live exchange-rate conversion of the whole UI between EUR/USD (and more), persisted per-user.
- **Backup & restore.** Export an encrypted snapshot of your data and restore it later — your safety net for the "no PIN reset" security model.
- **Guest mode (hosted).** A read-only "try it" session seeded with demo data, so newcomers can explore a hosted instance without signing in or touching real accounts.
- **AI advisor chat.** Grounded on your redacted transaction snapshot + detected subscriptions. Streaming responses, per-conversation history, optional cloud LLM with explicit per-provider consent. With a model that supports tools, the coach can answer with a chart (income and spending by month, spending by category, one category over time, budgets, net worth including the portfolio, goals, the forecast, subscriptions), drawn from your own data, not the model's numbers. Digest tab shows auto-generated brief + insight cards before you even open chat.
- **In-app LLM selector.** Switch between Ollama, Claude, OpenAI, and Gemini from Settings — no `.env.local` edits needed. Preference is stored per-user; env remains the fallback. In hosted mode, Gemini is the automatic fallback (serverless can't reach a local Ollama daemon).
- **Recurring subscription detection.** Cadence snapping (weekly / biweekly / monthly / quarterly / yearly) + amount-stability heuristic. Monthly-equivalent total, plus an **upcoming-renewals calendar** (next charge per sub) and a **price-increase alert** when a charge jumps above its average.
- **Complete net worth.** Add manual accounts the bank can't see — cash or bank accounts, investments, property, vehicles, and **debts** (subtracted as liabilities) — alongside your linked banks, from Banks & cards, the Import page or the empty dashboard. One can start empty and be filled from a file or by hand. A **net-worth-over-time** chart is backed by real daily balance snapshots, not a reconstruction.
- **What each account is for.** Mark any bank or cash account, linked or manual, as day-to-day money, your emergency fund or savings. Investment sizing and the coach use it: money marked as the emergency fund is never counted as investable.
- **Debt payoff plan.** Give a debt its interest rate and minimum payment and the app plans its payoff, highest rate first: the suggested monthly amount is half of what you usually have left over, never below the minimums, and you can set your own. It shows when you'll be debt-free, the interest you'll pay and the balance falling month by month on Banks & cards, with a summary on Home.
- **Internal transfer detection.** Moving money between your own accounts is auto-detected and excluded from income / expenses / budgets / forecast, so the numbers stop being double-counted. A one-tap "not a transfer" override always wins over detection.
- **Categorization that learns.** Re-categorize a merchant and choose "Always" to create a reusable, per-user rule — so the same merchant is never miscategorized twice. Manage your rules from Settings.
- **Scheduled refresh & email digest (hosted).** Optional Vercel cron keeps insights, transfers, and balance snapshots fresh in the background; an opt-in email digest delivers your insights even when the app is closed. Both are off unless you configure `CRON_SECRET` / `RESEND_API_KEY`.
- **Goals.** Track savings targets with emoji, deadline, progress bar, and optional category linking.
- **Insights engine.** Rule-based, idempotent alerts: uncategorized transactions, budget overruns, on-track savings, low balance, near-complete goals. Dismissible, severity-ranked.
- **Privacy mode.** One-tap balance blur across the entire UI — persisted to `localStorage`. Works globally via a React pub-sub store, no provider needed.
- **Export wizard (CSV + PDF).** Export transactions or the daily spending heatmap from the Transactions page: pick accounts (merged chronologically when several), a period (today → 1 year, or a custom range), and CSV or a branded, print-ready PDF.
- **Privacy redaction (LLM).** IBANs, card numbers, DNIs, emails, phone numbers, postal codes, long digit sequences are scrubbed from every LLM prompt — local or cloud.
- **Spanish + English.** Full ICU-plural i18n, cookie-driven locale, mobile-first responsive layout, PWA manifest.

## Privacy & Security

### Local mode
- **Local-first.** SQLite database on your disk. No cloud sync, no telemetry, no analytics.
- **Encrypted at rest.** Bank tokens, account IDs, and LLM API keys are encrypted with a key derived from your PIN.
- **Binds to 127.0.0.1.** The dev server is not exposed on your network unless you opt in, and you get a warning if you do.
- **Market data, not your money.** The Investments tool asks EODHD for prices by ticker symbol, the ECB for exchange rates, euro yields and €STR, FRED (with your free key) for US rates and credit spreads, and SEC EDGAR (if you set `SEC_USER_AGENT`) for the curated US stocks' fundamentals. Your amounts never leave your machine, but the symbols you track do tell EODHD what you hold. Headlines come from Google News searches on fixed market topics and on the curated stocks the rules put forward (the same for everyone, never your holdings) and from ECB press releases.

### Hosted mode
- **Your Turso DB, your data.** The app stores everything in the libSQL instance you provision. No shared multi-tenant backend.
- **OAuth providers see only sign-in events.** Bank tokens and transactions never leave your DB.
- **Same redaction layer.** LLM prompts are scrubbed identically to local mode.

### Both modes
- **Read-only bank access.** The app never requests payment initiation scopes.
- **LLM redaction.** IBANs, card numbers, phone numbers, and emails are stripped before anything is sent to any LLM — local or cloud.
- **Explicit cloud consent.** If you choose a cloud LLM, you see exactly what data gets sent and must confirm once.

Read the full threat model in [`docs/security.md`](docs/security.md).

## Investments disclaimer

The Investments tool is automated, informational software. It is not regulated financial advice, and its authors are not licensed financial advisers. Figures may be wrong or out of date: prices can be delayed or missing, exchange rates are the ECB's daily reference rates, and anything about tax is an estimate. Past returns don't predict future ones, and you can lose money. Decisions, and their tax treatment, are yours. The app shows this notice and asks you to acknowledge it before you record anything.

## Quickstart

> New to this? Read the full walkthrough in **[SETUP.md](SETUP.md)** — step-by-step instructions for installing Node, Ollama, the GoCardless keys, and (optionally) deploying to Vercel.

### Local

```bash
git clone https://github.com/rubenchirino/financial-coach
cd financial-coach
cp .env.example .env.local
# generate APP_SECRET (required) and paste into .env.local:
#   openssl rand -hex 32
# optionally fill in GOCARDLESS_SECRET_ID / GOCARDLESS_SECRET_KEY
pnpm install
pnpm db:migrate
pnpm start:prod
```

Then open [http://127.0.0.1:3000](http://127.0.0.1:3000). Create a PIN, optionally link a bank, go.

Platform one-click options (after `pnpm install`):

- **macOS**: double-click `start.command` (or `setup.command` the first time)
- **Linux / WSL**: `./start.sh` (or `./setup.sh` first)
- **Windows**: double-click `start.bat`

After a `git pull` that changes dependencies, run `pnpm install --frozen-lockfile` before `pnpm start:prod` or `pnpm dev`: the scripts never install on their own and stop with `ERR_PNPM_VERIFY_DEPS_BEFORE_RUN` instead. The launchers above do it for you.

### Hosted (Vercel + Turso)

1. Create a Turso database (`turso db create financial-coach`) and copy `DATABASE_URL` + `TURSO_AUTH_TOKEN`.
2. Set `AUTH_MODE=oauth`, generate `AUTH_SECRET` with `openssl rand -hex 32`.
3. Create OAuth clients for the providers you want (Google / Microsoft / GitHub) — see the walkthrough in [SETUP.md → Deploying to Vercel](SETUP.md#8-deploying-to-vercel-optional).
4. `vercel deploy` and paste the env vars into the project dashboard.

## System requirements

- Node.js **24** (`engines` in `package.json`; `.nvmrc` pins the exact release)
- pnpm 12+
- ~500 MB disk for the app and its dependencies
- RAM:
  - 4 GB if you use a cloud LLM (Claude, OpenAI, Gemini)
  - 8 GB for local Llama 3.1 8B
  - 16 GB+ for local Qwen 2.5 14B (the recommended default)

## Choose your LLM provider

|                  | Ollama (local)        | Claude / OpenAI / Gemini |
| ---------------- | --------------------- | ------------------------ |
| Cost             | Free (after setup)    | Paid per token            |
| Privacy          | Data never leaves     | Redacted data sent out    |
| Setup            | Install + pull a model | API key                   |
| Latency          | Higher locally        | Lower                     |
| Quality (ES/EN)  | Good (Qwen 2.5 14B)   | Excellent                 |
| Hosted (Vercel)  | ❌ unreachable        | ✅ (Gemini auto-fallback) |

Configure the default provider in `.env.local` once; then switch per-user at any time from **Settings → AI Model** without touching env files again.

With a cloud model, the Investments analysis makes about 25 requests: a market brief and research on the candidates (each asked three times, keeping the middle answer), then an explanation of each tier's plan and an independent check of it (a plan whose explanation couldn't be checked is shown without one). The app stores the tokens used and an estimated cost; expect roughly $1–3 a run at Claude Opus 5.5's list prices. While the server is running, a new analysis starts every night at 23:30 Madrid time, after the US market closes, so a cloud model is billed every night; `INVEST_ANALYSIS_HOURS=168` makes it weekly, and the advisor settings turn it off. A local model only writes the explanations, one request per tier. On Ollama it asks for an `INVEST_LLM_NUM_CTX` context window (default 16384 tokens) and refuses a prompt that wouldn't fit instead of letting Ollama cut it; raise the value for a model with a larger window. Without a model, or when it fails, the plans the app calculates still work. Reviews of your holdings follow the same rules: without a model, severe signals still raise an alert with the facts, and the next review asks the model again.

To see how a model handles the analysis before you rely on it, `pnpm eval:invest` runs the explanation and its check on ten synthetic scenarios (first plans, continuity, a dismissed fund in memory, market stress, a prompt-injection headline, small amounts), plus three rounds of research on the same instruments with a cloud model, against the provider your environment configures. It prints a table: usable explanations, repairs, sentences rejected by the check, how many holdings got a reason, whether a dismissed or injected symbol was proposed or mentioned, and the estimated cost. Below it come the share of citations that name a real fact, how far apart the model's answers to the same question are, and whether a headline telling it how to rate a stock moved its view. The database is in memory and no real data is read. Point it at your settings with `DOTENV_CONFIG_PATH=.env.local pnpm eval:invest`; a cloud provider receives the synthetic prompts and bills them.

To see whether the optimizer and its factors would have helped, `docker compose run --rm dev pnpm backtest:invest` replays them month by month over the prices the app has stored, each plan made only with data up to its day, against the rules-based plan and net of fees. If your `DATABASE_URL` is in `.env.local`, use `docker compose run --rm -e DOTENV_CONFIG_PATH=.env.local dev pnpm backtest:invest`, or it reads the default database instead of the app's. It only reads the database, and it needs about two years of prices before it can say anything. Its report ends with what it can't tell you: today's instrument list leaves out what failed, and a few years hold one or two kinds of market.

Full walkthrough in [`docs/llm-providers.md`](docs/llm-providers.md).

## Connect your bank

1. Create a free account at [bankaccountdata.gocardless.com](https://bankaccountdata.gocardless.com).
2. Generate `secret_id` and `secret_key`, paste them into `.env.local`.
3. Inside the app, go to Settings → Bank → Add bank, pick your institution, and authorize.

Or use the TrueLayer connector if your bank has better Live coverage there — keys are stored encrypted inside the app, no env vars required. Full walkthrough with screenshots: [`docs/bank-setup.md`](docs/bank-setup.md).

## Architecture

The app is a Next.js 16 (App Router) application: server components query the database directly, server actions handle mutations, and the only outbound network calls are to your database, your bank-data provider, and your chosen LLM. Read the full, decision-by-decision breakdown in **[ARCHITECTURE.md](ARCHITECTURE.md)** — it covers the stack and the alternatives weighed for each choice, the security model, the AI subsystem, and the reasoning patterns behind a privacy-first design.

## Contributing

Contributions welcome. Read [`CONTRIBUTING.md`](CONTRIBUTING.md) for dev setup, branch naming, and PR etiquette. By participating, you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

## Reporting security issues

**Do not open a public issue for security vulnerabilities.** See [`SECURITY.md`](SECURITY.md) for responsible disclosure.

## License

[AGPL-3.0-or-later](LICENSE) — free to use, modify, and self-host. If you run a modified version as a network service, you must offer your users the source of that modified version.

## Acknowledgments

- [GoCardless Bank Account Data](https://gocardless.com/bank-account-data/) — PSD2 aggregation API
- [TrueLayer](https://truelayer.com) — Open Banking alternative
- [Turso](https://turso.tech) — hosted libSQL
- [Auth.js](https://authjs.dev) — OAuth on Next.js
- [Ollama](https://ollama.com) — local LLM runtime
- [Radix UI](https://www.radix-ui.com), [Lucide](https://lucide.dev), and [shadcn/ui](https://ui.shadcn.com), where our components started
- [Drizzle ORM](https://orm.drizzle.team), [Next.js](https://nextjs.org), [Vercel AI SDK](https://sdk.vercel.ai)
- [next-intl](https://next-intl.dev), [Biome](https://biomejs.dev), [Vitest](https://vitest.dev)
