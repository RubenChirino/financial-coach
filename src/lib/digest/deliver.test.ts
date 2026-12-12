import { describe, expect, it, vi } from "vitest";
import type { InsightView } from "@/lib/insights/engine";

vi.mock("server-only", () => ({}));
vi.mock("@/db/client", () => ({ db: {} }));

const { renderHtml } = await import("./deliver");

const row = (title: string, body: string): InsightView => ({
  key: "overspend:1",
  kind: "overspend",
  severity: "warning",
  title,
  body,
  actionLabel: "",
  actionHref: "/categories",
  metrics: {},
  currency: null,
});

describe("digest email", () => {
  it("greets in the user's language, with the Tides brand colour and a pill button", () => {
    const es = renderHtml("es", "Ana", [row("Ocio", "Vas por encima")]);
    expect(es).toContain("Hola Ana,");
    expect(es).toContain("Abrir Financial Coach");
    const en = renderHtml("en", null, [row("Leisure", "Over budget")]);
    expect(en).toContain("Hi,");
    expect(en).toContain("Open Financial Coach");
    for (const html of [es, en]) {
      expect(html).toContain("background:#07706a");
      expect(html).toContain("border-radius:999px");
      expect(html).not.toContain("#5389ff");
    }
  });

  it("escapes what comes from the user's data", () => {
    const html = renderHtml("en", "<Ana>", [row("<b>Shop</b>", "a & b")]);
    expect(html).not.toContain("<b>Shop</b>");
    expect(html).toContain("&lt;b&gt;Shop&lt;/b&gt;");
    expect(html).toContain("a &amp; b");
    expect(html).not.toContain("<Ana>");
  });
});
