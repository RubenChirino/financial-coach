import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";

/**
 * `next dev` refuses its dev resources to any host but localhost, and the page
 * then never hydrates: the PIN pad ignores clicks and typing. Every host the
 * dev container publishes the app on must be in `allowedDevOrigins`.
 */
describe("next.config", () => {
  it("allows every host the dev container publishes on", () => {
    const compose = readFileSync(path.resolve(__dirname, "../../compose.yaml"), "utf8");
    const hosts = [...compose.matchAll(/^\s*-\s*"([^":]+):\d+:\d+"\s*$/gm)].map((m) => m[1]);
    expect(hosts).toContain("127.0.0.1");
    for (const host of hosts) expect(nextConfig.allowedDevOrigins).toContain(host);
  });
});
