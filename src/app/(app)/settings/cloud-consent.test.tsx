import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import en from "@/messages/en.json";
import es from "@/messages/es.json";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/advisor/actions", () => ({
  grantCloudLlmConsentAction: async () => ({ ok: true }),
  revokeCloudLlmConsentAction: async () => ({ ok: true }),
}));

const { CloudConsent } = await import("./cloud-consent");

const labels = {
  heading: "Cloud AI permission",
  status: "STATUS",
  allow: "Allow…",
  revoke: "Revoke",
  errorChanged: "changed",
  errorGuest: "guest",
  errorRequest: "request",
  dialogTitle: en.settings.llmConsentDialogTitle,
  dialogBody: en.settings.llmConsentDialogBody,
  dialogAccept: en.advisor.consentAccept,
  dialogCancel: en.advisor.consentCancel,
};
const target = { provider: "anthropic", model: "claude-opus-5-5" };

function render(kind: "local" | "allowed" | "needed", readOnly = false) {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <CloudConsent kind={kind} {...target} readOnly={readOnly} labels={labels} />
    </NextIntlClientProvider>,
  );
}

const buttons = (html: string) =>
  [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => ({
    text: m[1],
    disabled: /\sdisabled=""/.test(m[0]),
  }));

describe("CloudConsent", () => {
  it("offers to allow a cloud model that is not allowed yet", () => {
    const html = render("needed");
    expect(html).toContain('data-consent="needed"');
    expect(html).toContain("STATUS");
    expect(buttons(html)).toEqual([{ text: "Allow…", disabled: false }]);
  });

  it("offers to revoke an allowed one", () => {
    expect(buttons(render("allowed"))).toEqual([{ text: "Revoke", disabled: false }]);
  });

  it("only says that a local model needs no permission", () => {
    const html = render("local");
    expect(html).toContain("STATUS");
    expect(buttons(html)).toEqual([]);
  });

  it("lets a guest look but not change it", () => {
    expect(buttons(render("needed", true))).toEqual([{ text: "Allow…", disabled: true }]);
    expect(buttons(render("allowed", true))).toEqual([{ text: "Revoke", disabled: true }]);
  });
});

describe("texts that send people to this control", () => {
  // The section is Settings → AI provider (`settings.llm`), in both languages.
  it.each([
    ["en", en],
    ["es", es],
  ] as const)("name the section it is in (%s)", (_lang, m) => {
    const where = m.settings.llm;
    expect(m.import.cloudConsentRequiredError).toContain(where);
    expect(m.transactions.catSkippedConsent).toContain(where);
    expect(m.advisor.consentBody).toContain(where);
    expect(m.investments.ui.recs.analysis.consent.body).toContain(where);
    expect(m.travels.consentNote).toContain(where);
  });

  // Merchant names are sent with identifiers masked, not anonymized.
  it.each([
    ["en", en, /anonym/i],
    ["es", es, /anónim/i],
  ] as const)("no consent text promises anonymized merchant names (%s)", (_lang, m, claim) => {
    expect(m.settings.llmConsentDialogBody).not.toMatch(claim);
    expect(m.advisor.consentBody).not.toMatch(claim);
  });

  // Accepting in the Coach allows every other feature too, and its messages and
  // goal names go unmasked. The full list is behind Settings' "Allow…" button.
  it.each([
    [
      "en",
      en,
      [
        "Your messages and the names of your goals, as you wrote them, with nothing masked",
        "every cloud AI feature in the app",
        "merchant, description and amount of each transaction",
      ],
      /only aggregated|no individual transactions/i,
    ],
    [
      "es",
      es,
      [
        "Tus mensajes y los nombres de tus objetivos, tal como los escribiste, sin ocultar nada",
        "todas las funciones de IA en la nube de la app",
        "el comercio, la descripción y el importe de cada movimiento",
      ],
      /solo se envían resúmenes|sin movimientos individuales/i,
    ],
  ] as const)(
    "the Coach's disclosure says what it sends and what else the grant covers (%s)",
    (_lang, m, parts, oldClaim) => {
      const body = m.advisor.consentBody;
      for (const part of parts) expect(body).toContain(part);
      expect(body).toContain(m.settings.llmConsentAllow);
      expect(body).not.toMatch(oldClaim);
    },
  );

  // One grant lets every feature send, so allowing it from Settings must say
  // what each one sends, the invoice image included.
  it.each([
    [
      "en",
      en,
      [
        "Coach",
        "Categoriz",
        "Import",
        "Travels",
        "Invoice",
        "image or scanned PDF",
        "Investments",
        "25 requests",
      ],
    ],
    [
      "es",
      es,
      [
        "Coach",
        "Categorizar",
        "importar",
        "Viajes",
        "facturas",
        "imagen o el PDF escaneado",
        "Inversiones",
        "25 peticiones",
      ],
    ],
  ] as const)(
    "the Settings disclosure names every feature the grant covers (%s)",
    (_lang, m, parts) => {
      for (const part of parts) expect(m.settings.llmConsentDialogBody).toContain(part);
    },
  );
});
