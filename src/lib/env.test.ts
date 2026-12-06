import { describe, expect, it } from "vitest";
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
