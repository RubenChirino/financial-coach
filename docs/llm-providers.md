# LLM providers

The app talks to four LLM providers through one common interface (the
[Vercel AI SDK](https://sdk.vercel.ai)). Pick one; you can switch any time —
from `.env.local`, or in-app from **Settings → AI Model** without touching env
files. The resolver lives in
[`src/lib/llm/provider.ts`](../src/lib/llm/provider.ts).

| Provider   | Where it runs | Cost | Privacy | Setup effort | Hosted (Vercel) |
|------------|---------------|------|---------|--------------|-----------------|
| Ollama     | Your machine  | Free | Data never leaves your machine | Install + pull a model | ❌ unreachable from serverless |
| Anthropic  | Cloud         | $    | Totals and some masked transaction text sent | API key | ✅ |
| OpenAI     | Cloud         | $    | Totals and some masked transaction text sent | API key | ✅ |
| Google     | Cloud         | $ (free tier) | Totals and some masked transaction text sent | API key | ✅ (auto-fallback) |

**Redaction applies to every provider equally**, even Ollama running on
`localhost`. In text from your bank or a file, IBANs, card numbers, emails, phone
numbers, national IDs, postal codes and long digit runs are masked before it is
sent ([`src/lib/redact.ts`](../src/lib/redact.ts)). People's names are not.

**What is sent depends on the feature.** The coach sees rounded aggregates
(monthly totals, top categories, top merchants), never transaction rows
([`src/lib/advisor/context.ts`](../src/lib/advisor/context.ts)). Categorizing
sends the name, description and amount of a transaction from each merchant the
app doesn't recognise, and import format detection sends up to 25 lines of the
file. An invoice that is an image or a scan goes as it is, with nothing masked.
The full list is in
[security.md](security.md#what-a-model-receives).

## Choosing a provider and model

There are two layers:

1. **Env default** — `LLM_PROVIDER` plus the per-provider `*_MODEL` in
   `.env.local`. This is the fallback used when a user has no stored preference.
2. **Per-user preference** — set in **Settings → AI Model**. Stored in the DB and
   takes precedence over the env default, *as long as that provider's API key is
   configured in the environment*. So you keep the keys in `.env.local` once, and
   switch provider/model freely from the UI.

The selector offers these presets per provider (any model string the provider
supports also works):

- **Ollama:** `qwen2.5:14b-instruct-q4_K_M` (default), `llama3.1:8b`,
  `llama3.2:3b`, `mistral:7b`, `gemma3:12b`
- **Anthropic:** `claude-opus-5-5` (default), `claude-sonnet-5-5`,
  `claude-haiku-5-5` (cheapest), `claude-fable-5-2` (most capable, about twice
  the price of Opus)
- **OpenAI:** `gpt-4o`, `gpt-4o-mini`, `gpt-4-turbo`, `gpt-3.5-turbo`
- **Google:** `gemini-3.6-flash` (default), `gemini-3.5-flash`,
  `gemini-3.5-flash-lite`, `gemini-2.5-flash`

## Ollama (default, recommended for privacy)

```bash
# Install (macOS)
brew install ollama
ollama serve                               # leave this running

# In another shell: pull a model
ollama pull qwen2.5:14b-instruct-q4_K_M    # 16 GB+ RAM — best quality, good Spanish
# or, on a smaller machine:
ollama pull llama3.1:8b-instruct-q4_K_M    # 8 GB RAM — still solid
```

In `.env.local`:

```bash
LLM_PROVIDER=ollama
OLLAMA_BASE_URL=http://127.0.0.1:11434
OLLAMA_MODEL=qwen2.5:14b-instruct-q4_K_M
```

## Anthropic (Claude)

Get a key at [console.anthropic.com](https://console.anthropic.com).

```bash
LLM_PROVIDER=anthropic
ANTHROPIC_API_KEY=sk-ant-...
ANTHROPIC_MODEL=claude-opus-5-5
```

These models think before they answer, and that thinking is billed as output.
The app turns it off (or to the lowest effort, where a model can't turn it
off) for categorization, CSV mapping and travel labels, and leaves the model's
default for the advisor chat.

## OpenAI

Get a key at [platform.openai.com](https://platform.openai.com).

```bash
LLM_PROVIDER=openai
OPENAI_API_KEY=sk-...
OPENAI_MODEL=gpt-4o
```

## Google (Gemini)

Get a key at [aistudio.google.com/apikey](https://aistudio.google.com/apikey).
There's a generous free tier.

```bash
LLM_PROVIDER=google
GOOGLE_GENERATIVE_AI_API_KEY=...
GOOGLE_MODEL=gemini-3.6-flash
```

## Hosted mode (Vercel) — automatic Gemini fallback

A serverless function can't reach a local Ollama daemon. When `AUTH_MODE=oauth`,
the resolver treats any `ollama` preference (env *or* per-user) as unset and
falls through to the env-configured cloud provider — defaulting to **Gemini**,
whose free tier and HTTP-only API suit serverless. Set
`GOOGLE_GENERATIVE_AI_API_KEY` + `GOOGLE_MODEL` for a hosted deploy. New OAuth
users are provisioned with Gemini and implicit cloud consent (they're already on
a cloud service — same trust boundary).

## Cloud-provider consent (local mode)

In local mode nothing goes to a *cloud* model until you allow it, either when a
feature asks or in **Settings → AI provider**, whose dialog lists what each
feature sends. One permission covers every AI feature in the app, whichever
dialog you gave it in: the coach's dialog describes only what the coach sends.
It is for that provider and model only, so choosing another asks again, and you
can revoke it in Settings. The consent timestamp is stored in the local
database. Ollama needs no consent.

## What the coach will and won't do

The system prompt ([`src/lib/advisor/prompt.ts`](../src/lib/advisor/prompt.ts))
enforces "honest software" guardrails on every turn:

- Answers in the user's language; uses **only** the snapshot's numbers (never
  invents figures).
- **Hard limit:** never recommends specific instruments (tickers, named
  funds/ETFs, specific cryptocurrencies, brokers). That is regulated advice.
- It *can* explain general principles (compound interest, diversification,
  emergency funds, priority order of debt → emergency fund → goals → investing)
  and tailor the *framing* to the user's investor profile when present.
- Weighs the whole money picture before any investing talk: what each account
  is for, the debts and the app's own sizing. With expensive debt (6%/year or
  more, or no rate) it recommends paying it first and points to the payoff
  plan; it quotes the sizing's amounts instead of computing its own. Asked for
  a plan, it can describe cautious, moderate and aggressive options as broad
  splits by asset type, never named funds.
