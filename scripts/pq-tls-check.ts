/**
 * Which outbound hosts support post-quantum TLS key exchange?
 *
 *   docker compose run --rm dev pnpm tsx scripts/pq-tls-check.ts [extra-host ...]
 *
 * Two TLS 1.3 handshakes per host; nothing is sent after them and no
 * credentials are used:
 *
 *  1. Offering ONLY the hybrid X25519MLKEM768 group (RFC 10024). A completed
 *     handshake proves the host accepts that group. A refused one, while the
 *     second handshake works, means it does not.
 *  2. A default handshake, as the app's own connections make it. It shows
 *     which group the host actually picks when classical groups are offered
 *     too: Node names classical groups (X25519, secp384r1) and reports
 *     nothing for the hybrid one.
 *
 * A host that fails both handshakes (timeout, DNS, network) is reported as
 * unknown, not as classical. Add the Turso host or your own deployment as
 * extra arguments.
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

type Outcome = { ok: true; detail: string; group: string } | { ok: false; detail: string };

function handshake(host: string, pqOnly: boolean): Promise<Outcome> {
  return new Promise((resolve) => {
    const socket = tls.connect({
      host,
      port: 443,
      servername: host,
      minVersion: "TLSv1.3",
      timeout: 10_000,
      ...(pqOnly ? { ecdhCurve: PQ_TLS_GROUP } : {}),
    });
    const fail = (detail: string) => {
      socket.destroy();
      resolve({ ok: false, detail });
    };
    socket.once("secureConnect", () => {
      const info = socket.getEphemeralKeyInfo() as { name?: string } | null;
      const detail = `${socket.getProtocol()} ${socket.getCipher()?.name ?? ""}`.trim();
      socket.destroy();
      // Node only describes classical (EC)DH groups; an empty result here
      // means a group it can't describe, which with OpenSSL 3.5 is the hybrid.
      resolve({ ok: true, detail, group: info?.name ?? "hybrid (not classical ECDH)" });
    });
    socket.once("timeout", () => fail("timeout"));
    socket.once("error", (err: NodeJS.ErrnoException) => fail(err.code ?? err.message));
  });
}

type Verdict = "PQ" | "NO" | "??";

async function check(host: string): Promise<{ host: string; verdict: Verdict; detail: string }> {
  const [pq, plain] = await Promise.all([handshake(host, true), handshake(host, false)]);
  const usual = plain.ok ? `default picks ${plain.group}` : `default failed: ${plain.detail}`;
  if (pq.ok) return { host, verdict: "PQ", detail: `${pq.detail}; ${usual}` };
  // Hybrid-only refused. Only a working default handshake shows that the host
  // is reachable and rejects the group, rather than being down or blocked.
  if (plain.ok) return { host, verdict: "NO", detail: `hybrid refused (${pq.detail}); ${usual}` };
  return { host, verdict: "??", detail: `unreachable: ${pq.detail}` };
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
  const results = await Promise.all(hosts.map(check));
  for (const r of results) {
    const label = HOSTS[r.host] ?? "extra";
    console.info(`${r.verdict.padEnd(4)} ${r.host.padEnd(36)} ${label.padEnd(30)} ${r.detail}`);
  }
  const count = (v: Verdict) => results.filter((r) => r.verdict === v).length;
  console.info(
    `\n${count("PQ")} accept ${PQ_TLS_GROUP}, ${count("NO")} refuse it, ${count("??")} unknown (unreachable).`,
  );
}

void main();
