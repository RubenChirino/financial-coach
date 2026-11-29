import { describe, expect, it } from "vitest";
import { redact, redactDocument } from "./redact";

describe("redact", () => {
  it("strips Spanish IBANs", () => {
    expect(redact("My IBAN is ES91 2100 0418 4502 0005 1332")).toContain("[IBAN]");
    expect(redact("ES9121000418450200051332")).toContain("[IBAN]");
  });

  it("strips card numbers", () => {
    expect(redact("4111 1111 1111 1111 expires soon")).toContain("[CARD]");
    expect(redact("5500-0000-0000-0004")).toContain("[CARD]");
  });

  it("strips emails", () => {
    expect(redact("contact user@example.com now")).toContain("[EMAIL]");
  });

  it("strips Spanish DNI / NIE", () => {
    expect(redact("DNI 12345678Z")).toContain("[ID]");
    expect(redact("NIE X1234567L")).toContain("[ID]");
  });

  it("strips postal codes", () => {
    expect(redact("Madrid 28001")).toContain("[POSTAL]");
  });

  it("strips phone numbers", () => {
    expect(redact("call +34 612 345 678")).toContain("[PHONE]");
  });

  it("preserves non-PII text", () => {
    expect(redact("Mercadona 23.45")).toBe("Mercadona 23.45");
  });

  it("handles empty input", () => {
    expect(redact("")).toBe("");
  });
});

describe("redact with maxLength", () => {
  it("cuts after redacting, so a cut never leaves part of an identifier unmatched", () => {
    // Cutting first would leave "ES76 0049 ", which no pattern matches.
    expect(redact("ES76 0049 1500 0512 3456 7892", 10)).toBe("[IBAN]");
  });

  it("re-redacts after the cut, which can turn a non-match into a match", () => {
    // "12345678ZA" is not a DNI; its 9-character prefix is.
    expect(redact("12345678ZA tail")).toBe("12345678ZA tail");
    expect(redact("12345678ZA tail", 9)).toBe("[ID]");
  });
});

describe("redactDocument", () => {
  const doc = [
    "NVIDIA Corp. ISIN US67066G1040 WKN 918422",
    "Kurswert 12500.00 EUR, 1.715,43 EUR, 10000,50 USD",
    "Max Mustermann, Calle Mayor 5, 28001 Madrid",
    "IBAN ES91 2100 0418 4502 0005 1332 · Karte 4111 1111 1111 1111",
    "max@example.com · +34 612 345 678 · DNI 12345678Z · Order 20261128153210",
  ].join("\n");

  it("masks the same personal identifiers as redact", () => {
    const out = redactDocument(doc);
    for (const pii of ["0418", "4111", "max@", "612 345", "12345678Z", "20261128153210", "28001"]) {
      expect(out).not.toContain(pii);
    }
    expect(out).toContain("[IBAN]");
    expect(out).toContain("[POSTAL] Madrid");
  });

  it("keeps the ISIN and the amounts the document is read for", () => {
    const out = redactDocument(doc);
    expect(out).toContain("ISIN US67066G1040 WKN 918422\n");
    expect(out).toContain("12500.00 EUR");
    expect(out).toContain("10000,50 USD");
    expect(redact(doc)).not.toContain("US67066G1040");
  });

  it("only keeps a real ISIN: with a bad check digit it is treated like redact treats it", () => {
    const text = "ISIN US67066G1041 NVIDIA CORP";
    expect(redactDocument(text)).toBe(redact(text));
    expect(redactDocument(text)).not.toContain("US67066G1041");
  });

  it("re-masks after cutting to maxLength", () => {
    expect(redactDocument("ES76 0049 1500 0512 3456 7892", 10)).toBe("[IBAN]");
  });
});
