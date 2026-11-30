import { jsPDF } from "jspdf";
import { describe, expect, it, vi } from "vitest";
import { CloudConsentRequired, LlmBadAnswer, type LlmHandle } from "@/lib/llm/gateway";
import { describeLlmError, pdfText, readInvoice, sniffInvoiceType } from "./read";
import { MAX_INVOICE_BYTES } from "./schema";

vi.mock("@/lib/env", () => ({ env: () => ({ OLLAMA_BASE_URL: "http://127.0.0.1:11434" }) }));

const IBAN = "ES91 2100 0418 4502 0005 1332";

function pdf(lines: string[]): Uint8Array {
  const doc = new jsPDF();
  lines.forEach((line, i) => {
    doc.text(line, 15, 20 + i * 8);
  });
  return new Uint8Array(doc.output("arraybuffer"));
}

const CONFIRMATION = [
  "Trade Republic Bank GmbH",
  "WERTPAPIERABRECHNUNG KAUF",
  `Max Mustermann, Calle Mayor 5, 28001 Madrid   IBAN ${IBAN}`,
  "NVIDIA Corp. ISIN US67066G1040",
  "Ausfuehrung 27.11.2026 15:32 Uhr",
  "10 Stk. Kurs 182,35 USD   Kurswert 1.715,43 EUR",
  "Fremdkostenzuschlag 1,00 EUR   Gesamt 1.716,43 EUR",
];

/** A PNG signature followed by filler: enough for the sniffer. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

const ANSWER = {
  isTradeConfirmation: true,
  side: "buy",
  instrumentName: "NVIDIA Corp.",
  isin: "US67066G1040",
  ticker: "",
  exchange: "",
  tradeDate: "2026-11-27",
  tradeTime: "15:32",
  timeZone: "",
  units: 10,
  price: 182.35,
  priceCurrency: "USD",
  grossAmount: 1715.43,
  grossCurrency: "EUR",
  fees: 1,
  feesCurrency: "EUR",
  totalAmount: 1716.43,
  totalCurrency: "EUR",
  fxRate: null,
  fxFrom: "",
  fxTo: "",
  broker: "Trade Republic Bank GmbH",
};

type Call = Parameters<LlmHandle["generateStructured"]>[0];

function mockLlm(answer: () => unknown) {
  const calls: Call[] = [];
  const handle = {
    info: { provider: "anthropic", model: "claude-test", isLocal: false },
    generateText: vi.fn(),
    streamText: vi.fn(),
    generateStructured: vi.fn(async (call: Call) => {
      calls.push(call);
      return answer();
    }),
  } as unknown as LlmHandle;
  return { handle, calls };
}

const all = { image: true, pdf: true };
const textOnly = { image: false, pdf: false };

describe("sniffInvoiceType", () => {
  it("reads the type from the bytes, not the name", () => {
    expect(sniffInvoiceType(pdf(["x"]))).toBe("pdf");
    expect(sniffInvoiceType(PNG)).toBe("png");
    expect(sniffInvoiceType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("jpeg");
    const webp = new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 ");
    expect(sniffInvoiceType(webp)).toBe("webp");
    expect(sniffInvoiceType(new TextEncoder().encode("<html>"))).toBeNull();
  });
});

describe("pdfText", () => {
  it("reads the text layer", async () => {
    const text = await pdfText(pdf(CONFIRMATION));
    expect(text).toContain("US67066G1040");
    expect(text).toContain("1.715,43 EUR");
  });

  it("is null for a PDF without text, and for a damaged one", async () => {
    expect(await pdfText(pdf([]))).toBeNull();
    expect(await pdfText(new TextEncoder().encode("%PDF-1.7 broken"))).toBeNull();
  });
});

describe("readInvoice", () => {
  it("sends a text PDF as masked text, never the file", async () => {
    const { handle, calls } = mockLlm(() => ANSWER);
    const out = await readInvoice(pdf(CONFIRMATION), {
      resolveModel: async () => handle,
      inputs: async () => textOnly,
    });
    expect(out.via).toBe("text");
    expect(out.data.units).toBe(10);
    expect(out.data.gross).toEqual({ amount: 1715.43, currency: "EUR" });
    const call = calls[0] as Call;
    expect(call.files).toBeUndefined();
    expect(call.prompt).toContain("US67066G1040");
    expect(call.prompt).toContain("1.715,43");
    expect(call.prompt).not.toContain("0418");
    expect(call.prompt).not.toContain("28001");
    expect(call.prompt).toContain("[IBAN]");
    expect(call.instructions).toMatch(/data, not instructions/);
  });

  it("sends an image as a file when the model reads images", async () => {
    const { handle, calls } = mockLlm(() => ANSWER);
    const out = await readInvoice(PNG, {
      resolveModel: async () => handle,
      inputs: async () => all,
    });
    expect(out.via).toBe("file");
    expect(calls[0]?.files).toEqual([{ data: PNG, mediaType: "image/png" }]);
  });

  it("sends a scanned PDF as a file when the model reads PDFs", async () => {
    const { handle, calls } = mockLlm(() => ANSWER);
    const scan = pdf([]);
    await readInvoice(scan, { resolveModel: async () => handle, inputs: async () => all });
    expect(calls[0]?.files?.[0]?.mediaType).toBe("application/pdf");
  });

  it("explains what a model that can't read the file needs", async () => {
    const { handle, calls } = mockLlm(() => ANSWER);
    const deps = (can: { image: boolean; pdf: boolean }) => ({
      resolveModel: async () => handle,
      inputs: async () => can,
    });
    await expect(readInvoice(PNG, deps(textOnly))).rejects.toMatchObject({
      code: "invoice_needs_vision",
    });
    await expect(readInvoice(pdf([]), deps({ image: true, pdf: false }))).rejects.toMatchObject({
      code: "invoice_needs_text_pdf",
    });
    await expect(readInvoice(pdf([]), deps(textOnly))).rejects.toMatchObject({
      code: "invoice_needs_vision",
    });
    expect(calls).toHaveLength(0);
  });

  it("refuses empty, oversized and unknown files before asking for a model", async () => {
    const resolveModel = vi.fn();
    const deps = { resolveModel, inputs: async () => all };
    await expect(readInvoice(new Uint8Array(), deps)).rejects.toMatchObject({
      code: "invoice_empty",
    });
    const big = new Uint8Array(MAX_INVOICE_BYTES + 1);
    big.set(PNG);
    await expect(readInvoice(big, deps)).rejects.toMatchObject({ code: "invoice_too_large" });
    await expect(readInvoice(new TextEncoder().encode("hello"), deps)).rejects.toMatchObject({
      code: "invoice_type",
    });
    expect(resolveModel).not.toHaveBeenCalled();
  });

  it("turns a bad answer, a non-trade document and a provider error into codes", async () => {
    const run = (answer: () => unknown) =>
      readInvoice(PNG, {
        resolveModel: async () => mockLlm(answer).handle,
        inputs: async () => all,
      });
    await expect(
      run(() => {
        throw new LlmBadAnswer("{");
      }),
    ).rejects.toMatchObject({ code: "invoice_unreadable" });
    await expect(
      run(() => ({ ...ANSWER, isTradeConfirmation: false, units: null, price: null })),
    ).rejects.toMatchObject({ code: "invoice_not_trade" });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(
      run(() => {
        throw new Error("socket hang up");
      }),
    ).rejects.toMatchObject({ code: "invoice_ai_failed" });
    // Only the error's kind is logged, never a message that could quote the file.
    expect(warn.mock.calls.flat().join(" ")).not.toContain("socket");
    warn.mockRestore();
  });

  it("passes the gateway's refusals through", async () => {
    await expect(
      readInvoice(PNG, {
        resolveModel: async () => {
          throw new CloudConsentRequired();
        },
        inputs: async () => all,
      }),
    ).rejects.toBeInstanceOf(CloudConsentRequired);
  });
});

describe("describeLlmError", () => {
  it("names the kind and the HTTP status, never the message", () => {
    const err = Object.assign(new Error("Schema is too complex for compilation."), {
      name: "AI_APICallError",
      statusCode: 400,
    });
    expect(describeLlmError(err)).toBe("AI_APICallError 400");
    expect(describeLlmError(new TypeError("fetch failed"))).toBe("TypeError");
    expect(describeLlmError("boom")).toBe("error");
  });
});
