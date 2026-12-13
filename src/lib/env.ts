import "server-only";
import { z } from "zod";

const EnvSchema = z.object({
  APP_SECRET: z
    .string()
    .min(32, "APP_SECRET must be at least 32 chars (use `openssl rand -hex 32`)"),
  /**
   * Only while rotating APP_SECRET: the old value. Keys, PIN verifiers and
   * backups that only open with it are moved to the new APP_SECRET as users
   * unlock. Remove it once the rotation is done (docs/pqc-readiness.md).
   */
  APP_SECRET_PREVIOUS: z
    .string()
    .min(32, "APP_SECRET_PREVIOUS must be at least 32 chars")
    .optional(),
  /**
   * Which authentication mode the app runs in.
   *  - "local"  (default): single-user PIN flow, local-first. No Auth.js.
   *  - "oauth": multi-user, Google + Microsoft sign-in via Auth.js. PIN
   *    onboarding/unlock pages are bypassed; users are created on first
   *    successful OAuth sign-in.
   */
  AUTH_MODE: z.enum(["local", "oauth"]).default("local"),
  /**
   * Required when AUTH_MODE=oauth. Auth.js uses this to sign the JWT session
   * cookie. Same `openssl rand -hex 32` trick as APP_SECRET — but a different
   * value (rotating APP_SECRET invalidates encrypted-at-rest data; rotating
   * AUTH_SECRET only invalidates active sessions).
   */
  AUTH_SECRET: z.string().min(32).optional(),
  /** Required when AUTH_MODE=oauth. Google Cloud OAuth client. */
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  /** Required when AUTH_MODE=oauth. Microsoft Entra (Azure AD) OAuth client. */
  MICROSOFT_CLIENT_ID: z.string().optional(),
  MICROSOFT_CLIENT_SECRET: z.string().optional(),
  /** Optional when AUTH_MODE=oauth. GitHub OAuth app. */
  GITHUB_CLIENT_ID: z.string().optional(),
  GITHUB_CLIENT_SECRET: z.string().optional(),
  /**
   * Entra tenant: "common" (default) accepts any Microsoft personal/work
   * account; a tenant GUID restricts sign-in to that org only. For
   * friends/family use, "common" is what you want.
   */
  MICROSOFT_TENANT_ID: z.string().default("common"),
  GOCARDLESS_SECRET_ID: z.string().optional(),
  GOCARDLESS_SECRET_KEY: z.string().optional(),
  TRUELAYER_CLIENT_ID: z.string().optional(),
  TRUELAYER_CLIENT_SECRET: z.string().optional(),
  TRUELAYER_ENVIRONMENT: z.enum(["sandbox", "live"]).default("sandbox"),
  LLM_PROVIDER: z.enum(["ollama", "anthropic", "openai", "google"]).default("ollama"),
  OLLAMA_BASE_URL: z.string().url().default("http://127.0.0.1:11434"),
  OLLAMA_MODEL: z.string().default("qwen2.5:14b-instruct-q4_K_M"),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_MODEL: z.string().default("claude-opus-5-5"),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_MODEL: z.string().default("gpt-4o"),
  GOOGLE_GENERATIVE_AI_API_KEY: z.string().optional(),
  GOOGLE_MODEL: z.string().default("gemini-3.6-flash"),
  /**
   * Shared secret for the scheduled `/api/cron/*` endpoints (hosted mode). When
   * set, Vercel Cron sends it as `Authorization: Bearer <CRON_SECRET>` and the
   * handlers reject any request that doesn't match. Leave unset locally — the
   * cron routes simply return 503 (disabled).
   */
  CRON_SECRET: z.string().optional(),
  /**
   * Email digest delivery (optional, hosted mode). When `RESEND_API_KEY` is set
   * the digest cron emails opted-in users via Resend's HTTPS API (no SDK). Leave
   * unset to disable email entirely — the rest of the app is unaffected.
   */
  RESEND_API_KEY: z.string().optional(),
  RESEND_FROM: z.string().default("Financial Coach <onboarding@resend.dev>"),
  /**
   * Investments tool (/investments). Unset: on in local mode, off with
   * AUTH_MODE=oauth (hosted), where it must be turned on explicitly.
   */
  INVEST_ENABLED: z.enum(["on", "off"]).optional(),
  /**
   * EODHD (eodhd.com) API token for prices, dividends and splits. Without it,
   * Investments runs on prices you type in. Sent only to eodhd.com.
   */
  EODHD_API_KEY: z.string().optional(),
  /**
   * FRED (fred.stlouisfed.org) API key, free: US yields, breakeven inflation
   * and credit spreads for the Investments analysis. Sent only to
   * api.stlouisfed.org; without it those lines are left out.
   */
  FRED_API_KEY: z.string().optional(),
  /**
   * User-Agent for SEC EDGAR (US company fundamentals). The SEC asks for a
   * name and a contact email ("Jane Doe jane@example.com"); without it, no
   * fundamentals are fetched. Sent only to sec.gov.
   */
  SEC_USER_AGENT: z.string().max(200).optional(),
  /**
   * Extra headline feeds for the Investments analysis: comma-separated https
   * RSS URLs, read as general market news. Their hosts are allowed for news
   * requests only.
   */
  INVEST_NEWS_FEEDS: z.string().optional(),
  /**
   * Context window (tokens) for the Investments analysis on Ollama. Prompts
   * over 80% of it are refused rather than silently truncated.
   */
  INVEST_LLM_NUM_CTX: z.coerce.number().int().min(2048).max(262_144).default(16_384),
  /**
   * The Investments monitor that runs inside the server process (`pnpm dev` /
   * `pnpm start`): prices, history, company news, reviews, the nightly
   * analysis and the weekly database backup. "off" stops it; the app then
   * refreshes only when /investments is open.
   */
  INVEST_SCHEDULER: z.enum(["on", "off"]).default("on"),
  /** Minutes between delayed-quote refreshes while a held listing's exchange is open. */
  INVEST_PRICE_REFRESH_MIN: z.coerce.number().int().min(5).max(240).default(15),
  /** Hours between reviews of what you hold (sooner when a severe signal fires). */
  INVEST_REVIEW_HOURS: z.coerce.number().int().min(1).max(168).default(6),
  /**
   * Hours between automatic analyses (none before the first). They run at 23:30
   * Madrid time, so this is rounded to whole nights: 24 is every night, 168 once a week.
   */
  INVEST_ANALYSIS_HOURS: z.coerce.number().int().min(24).max(2_160).default(24),
  HOST: z.string().default("127.0.0.1"),
  PORT: z.coerce.number().default(3000),
  DEFAULT_LOCALE: z.enum(["es", "en"]).default("es"),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
});

export type Env = z.infer<typeof EnvSchema>;

/** Hosts whose plain-http traffic never leaves this machine (or its Docker VM). */
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "host.docker.internal"]);

/** True when the Ollama URL sends prompts unencrypted to another machine. */
export function insecureOllama(url: string): boolean {
  const u = new URL(url);
  return u.protocol === "http:" && !LOCAL_HOSTS.has(u.hostname);
}

let cached: Env | null = null;

export function env(): Env {
  if (cached) return cached;
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration:\n${issues}\n\nSee .env.example`);
  }
  const config = parsed.data;

  // OAuth-mode coherence check: fail fast at boot rather than at first sign-in.
  if (config.AUTH_MODE === "oauth") {
    const missing: string[] = [];
    if (!config.AUTH_SECRET) missing.push("AUTH_SECRET");
    if (!config.GOOGLE_CLIENT_ID && !config.MICROSOFT_CLIENT_ID && !config.GITHUB_CLIENT_ID) {
      missing.push("at least one of GOOGLE_CLIENT_ID / MICROSOFT_CLIENT_ID / GITHUB_CLIENT_ID");
    }
    if (config.GOOGLE_CLIENT_ID && !config.GOOGLE_CLIENT_SECRET) {
      missing.push("GOOGLE_CLIENT_SECRET");
    }
    if (config.MICROSOFT_CLIENT_ID && !config.MICROSOFT_CLIENT_SECRET) {
      missing.push("MICROSOFT_CLIENT_SECRET");
    }
    if (config.GITHUB_CLIENT_ID && !config.GITHUB_CLIENT_SECRET) {
      missing.push("GITHUB_CLIENT_SECRET");
    }
    if (missing.length > 0) {
      throw new Error(`AUTH_MODE=oauth requires:\n${missing.map((m) => `  - ${m}`).join("\n")}\n`);
    }
  }

  if (config.APP_SECRET_PREVIOUS && config.APP_SECRET_PREVIOUS === config.APP_SECRET) {
    throw new Error("APP_SECRET_PREVIOUS must differ from APP_SECRET (it is the old value).");
  }

  // Cache only a configuration that passed every check above, so a caller
  // that catches the first error still gets it again on the next call.
  cached = config;

  // Key separation: Auth.js derives its session keys from AUTH_SECRET; the
  // at-rest keys come from APP_SECRET. One leaked value must not give both.
  if (cached.AUTH_SECRET && cached.AUTH_SECRET === cached.APP_SECRET) {
    console.warn(
      "\n⚠️  WARNING: AUTH_SECRET equals APP_SECRET. Use two independent values\n" +
        "   (openssl rand -hex 32 for each); rotate AUTH_SECRET, which only signs\n" +
        "   everyone out. Never change APP_SECRET without the rotation runbook.\n",
    );
  }

  if (insecureOllama(cached.OLLAMA_BASE_URL)) {
    console.warn(
      "\n⚠️  WARNING: OLLAMA_BASE_URL uses plain http to another machine. Prompts\n" +
        "   (redacted, but still about your finances) cross the network unencrypted.\n" +
        "   Put Ollama behind https, or keep it on this machine.\n",
    );
  }

  if (cached.HOST === "0.0.0.0") {
    console.warn(
      "\n⚠️  WARNING: HOST=0.0.0.0 exposes the app on your local network.\n" +
        "   This app is designed to run on 127.0.0.1 only. Anyone on your\n" +
        "   network can reach your financial data.\n",
    );
  }

  return cached;
}
