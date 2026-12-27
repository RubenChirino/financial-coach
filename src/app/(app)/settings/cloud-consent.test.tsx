import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import en from "@/messages/en.json";
import es from "@/messages/es.json";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/advisor/actions", () => ({
  grantCloudLlmConsentAction: async () => ({ ok: true }),
  revokeCloudLlmConsentAction: async () => ({ ok: true }),
}));
// There is no DOM here and a closed dialog renders nothing, so its content is
// written in place, inside <dialog>.
vi.mock("@/components/ui/dialog", async (original) => ({
  ...(await original<typeof import("@/components/ui/dialog")>()),
  DialogContent: ({ children }: { children: ReactNode }) => <dialog>{children}</dialog>,
}));

const { CloudConsent } = await import("./cloud-consent");

const labels = {
  heading: "Cloud AI permission",
  status: "STATUS",
  allow: "Allow…",
  details: "See what is sent",
  detailsTitle: "DETAILS TITLE",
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

const allButtons = (html: string) =>
  [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => ({
    text: m[1],
    disabled: /\sdisabled=""/.test(m[0]),
  }));
const DIALOG = /<dialog>.*?<\/dialog>/gs;
/** The buttons on the page itself, without the dialog's. */
const buttons = (html: string) => allButtons(html.replace(DIALOG, ""));
const dialogOf = (html: string) => (html.match(DIALOG) ?? []).join("");

describe("CloudConsent", () => {
  it("offers to allow a cloud model that is not allowed yet", () => {
    const html = render("needed");
    expect(html).toContain('data-consent="needed"');
    expect(html).toContain("STATUS");
    expect(buttons(html)).toEqual([{ text: "Allow…", disabled: false }]);
  });

  it("offers to revoke an allowed one, or to read what it sends", () => {
    const html = render("allowed");
    expect(buttons(html)).toEqual([
      { text: "See what is sent", disabled: false },
      { text: "Revoke", disabled: false },
    ]);
    expect(html).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*>See what is sent</);
  });

  it("shows the same list before and after allowing it", () => {
    const list = (html: string) => /<p[^>]*whitespace-pre-line[^>]*>(.*?)<\/p>/s.exec(html)?.[1];
    const before = list(dialogOf(render("needed")));
    expect(before).toContain("Coach");
    expect(before).toContain("anthropic (claude-opus-5-5)");
    expect(before).not.toContain("{provider}");
    expect(list(dialogOf(render("allowed")))).toBe(before);
  });

  it("only grants from the dialog that asks for it", () => {
    expect(allButtons(dialogOf(render("needed"))).map((b) => b.text)).toEqual([
      labels.dialogCancel,
      labels.dialogAccept,
    ]);
    const allowed = dialogOf(render("allowed"));
    expect(allowed).toContain("DETAILS TITLE");
    expect(allButtons(allowed).map((b) => b.text)).toEqual([en.common.a11y.close]);
  });

  it("only says that a local model needs no permission", () => {
    const html = render("local");
    expect(html).toContain("STATUS");
    expect(allButtons(html)).toEqual([]);
  });

  it("lets a guest look but not change it", () => {
    expect(buttons(render("needed", true))).toEqual([{ text: "Allow…", disabled: true }]);
    expect(buttons(render("allowed", true))).toEqual([
      { text: "See what is sent", disabled: false },
      { text: "Revoke", disabled: true },
    ]);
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

  // `buildAdvisorContext` and `chatHistory`: messages and goal names are not redacted.
  it.each([
    [
      "en",
      en,
      [
        "your messages and the names of your goals, as you wrote them, with nothing masked",
        "balances",
        "goals",
        "debts",
        "subscriptions",
        "investments",
        "investor profile answers",
      ],
    ],
    [
      "es",
      es,
      [
        "tus mensajes y los nombres de tus objetivos, tal como los escribiste, sin ocultar nada",
        "saldos",
        "objetivos",
        "deudas",
        "suscripciones",
        "inversiones",
        "perfil de inversor",
      ],
    ],
  ] as const)("its Coach line lists all the coach sends (%s)", (_lang, m, parts) => {
    const line = m.settings.llmConsentDialogBody.split("\n").find((l) => l.startsWith("• Coach:"));
    for (const part of parts) expect(line).toContain(part);
  });
});

describe("what the chat says about itself", () => {
  // Shown whichever model is chosen, so neither may promise what only a local one gives.
  it.each([
    ["en", en, "cloud model", /encrypt|only see|aggregated/i],
    ["es", es, "modelo en la nube", /cifrad|solo veo|agregad/i],
  ] as const)("is true for a cloud model too (%s)", (_lang, m, cloud, oldClaim) => {
    expect(m.advisor.chat.whoReceives).toContain(cloud);
    expect(m.advisor.chat.whoReceives).not.toMatch(oldClaim);
    expect(m.advisor.empty).not.toMatch(oldClaim);
  });
});
