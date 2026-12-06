import { afterEach, describe, expect, it, vi } from "vitest";
import { insecureOllama } from "./env";

describe("Ollama transport", () => {
  it("accepts https anywhere and http only on this machine", () => {
    expect(insecureOllama("http://127.0.0.1:11434")).toBe(false);
    expect(insecureOllama("http://localhost:11434")).toBe(false);
    expect(insecureOllama("http://[::1]:11434")).toBe(false);
    expect(insecureOllama("http://host.docker.internal:11434")).toBe(false);
    expect(insecureOllama("https://ollama.example.com")).toBe(false);
    expect(insecureOllama("http://192.168.1.20:11434")).toBe(true);
    expect(insecureOllama("http://ollama.example.com")).toBe(true);
  });
});

describe("env() caching", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("keeps rejecting an invalid configuration after the first error is caught", async () => {
    const secret = "a".repeat(64);
    vi.stubEnv("APP_SECRET", secret);
    vi.stubEnv("APP_SECRET_PREVIOUS", secret);
    vi.resetModules();
    const { env } = await import("./env");
    expect(() => env()).toThrow(/APP_SECRET_PREVIOUS must differ/);
    expect(() => env()).toThrow(/APP_SECRET_PREVIOUS must differ/);
  });
});
