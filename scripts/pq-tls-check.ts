/**
 * Which outbound hosts negotiate post-quantum TLS key exchange?
 *
 *   docker compose run --rm dev pnpm tsx scripts/pq-tls-check.ts [extra-host ...]
 *
 * For each host it opens a TLS 1.3 connection that offers ONLY the hybrid
 * X25519MLKEM768 group (RFC 10024). A completed handshake proves the server
 * supports it, and so that the app's default connections (which offer it
 * first) are post-quantum to that host. A failed handshake means classical
 * key exchange only. Nothing is sent after the handshake; no credentials are
 * used. Add the Turso host or your own deployment as extra arguments.
 */
import tls from "node:tls";
import { PQ_TLS_GROUP, runtimeSupportsPqTls } from "../src/lib/security/pq-tls";

const HOSTS: Record<string, string> = {
  "api.anthropic.com": "Anthropic (LLM)",
  "api.openai.com": "OpenAI (LLM)",
  "generativelanguage.googleapis.com": "Google Gemini (LLM)",
  "bankaccountdata.gocardless.com": "GoCardless Bank Account Data",
  "auth.truelayer.com": "TrueLayer auth (live)",
  "api.truelayer.com": "TrueLayer API (live)",
  "auth.truelayer-sandbox.com": "TrueLayer auth (sandbox)",
  "api.resend.com": "Resend (email digest)",
  "eodhd.com": "EODHD (market data)",
  "data-api.ecb.europa.eu": "ECB data API",
  "www.ecb.europa.eu": "ECB rates / RSS",
  "news.google.com": "Google News RSS",
  "accounts.google.com": "Google OAuth",
  "oauth2.googleapis.com": "Google OAuth token",
  "login.microsoftonline.com": "Microsoft Entra OAuth",
  "github.com": "GitHub OAuth",
  "api.github.com": "GitHub API",
};

function probe(host: string): Promise<{ ok: boolean; detail: string }> {
  return new Promise((resolve) => {
    const socket = tls.connect({
      host,
      port: 443,
      servername: host,
      ecdhCurve: PQ_TLS_GROUP,
      minVersion: "TLSv1.3",
      timeout: 10_000,
    });
    const done = (ok: boolean, detail: string) => {
      socket.destroy();
      resolve({ ok, detail });
    };
    socket.once("secureConnect", () =>
      done(true, `${socket.getProtocol()} ${socket.getCipher()?.name ?? ""}`.trim()),
    );
    socket.once("timeout", () => done(false, "timeout"));
    socket.once("error", (err: NodeJS.ErrnoException) => done(false, err.code ?? err.message));
  });
}

async function main(): Promise<void> {
  console.info(`Node ${process.version}, OpenSSL ${process.versions.openssl}`);
  if (!runtimeSupportsPqTls()) {
    console.info(`This runtime can't offer ${PQ_TLS_GROUP}; results would be meaningless.`);
    process.exitCode = 1;
    return;
  }
  const extra = process.argv.slice(2).map((h) => h.replace(/^\w+:\/\//, "").replace(/[/:].*$/, ""));
  const hosts = [...Object.keys(HOSTS), ...extra];
  const results = await Promise.all(hosts.map(async (h) => ({ host: h, ...(await probe(h)) })));
  for (const r of results) {
    const label = HOSTS[r.host] ?? "extra";
    console.info(`${r.ok ? "PQ  " : "NO  "} ${r.host.padEnd(36)} ${label.padEnd(30)} ${r.detail}`);
  }
  const pq = results.filter((r) => r.ok).length;
  console.info(`\n${pq}/${results.length} hosts negotiate ${PQ_TLS_GROUP}.`);
}

void main();
