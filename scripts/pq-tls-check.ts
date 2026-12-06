/**
 * Which outbound hosts use post-quantum TLS key exchange?
 *
 *   docker compose run --rm dev pnpm tsx scripts/pq-tls-check.ts [extra-host ...]
 *
 * Two TLS 1.3 handshakes per host; nothing is sent after them and no
 * credentials are used:
 *
 *  1. A default handshake, as the app's own connections make it. Node offers
 *     X25519MLKEM768 (RFC 10024) first, next to classical groups, and the
 *     group the host picks is what the app gets. This one decides.
 *  2. A handshake offering ONLY X25519MLKEM768: its success shows the host
 *     accepts the hybrid; its failure alone proves nothing (a timeout is not
 *     a refusal).
 *
 * PQ: the default handshake picked the hybrid. NO: it picked a classical
 * group. ??: no usable answer (unreachable, or a key exchange Node doesn't
 * describe). The rules are `pqVerdict` in src/lib/security/pq-tls.ts. Add the
 * Turso host or your own deployment as extra arguments.
 */
import tls from "node:tls";
import {
  describeKeyExchange,
  type Handshake,
  PQ_TLS_GROUP,
  type PqVerdict,
  pqVerdict,
  runtimeSupportsPqTls,
} from "../src/lib/security/pq-tls";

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

function handshake(host: string, pqOnly: boolean): Promise<Handshake> {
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
      const kx = describeKeyExchange(socket.getEphemeralKeyInfo());
      const detail = `${socket.getProtocol()} ${socket.getCipher()?.name ?? ""}`.trim();
      socket.destroy();
      resolve({ ok: true, detail, kx });
    });
    socket.once("timeout", () => fail("timeout"));
    socket.once("error", (err: NodeJS.ErrnoException) => fail(err.code ?? err.message));
  });
}

async function check(host: string): Promise<{ host: string; verdict: PqVerdict; detail: string }> {
  const [hybridOnly, usual] = await Promise.all([handshake(host, true), handshake(host, false)]);
  return { host, ...pqVerdict(hybridOnly, usual) };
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
  const count = (v: PqVerdict) => results.filter((r) => r.verdict === v).length;
  console.info(
    `\n${count("PQ")} use ${PQ_TLS_GROUP} by default, ${count("NO")} use a classical group, ${count("??")} unknown.`,
  );
}

void main();
