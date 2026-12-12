import { NextIntlClientProvider, useTranslations } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PageMessages } from "./page-messages";

function Consumer() {
  const page = useTranslations("goals");
  const shared = useTranslations("app");
  return (
    <p>
      {page("title")}|{shared("name")}
    </p>
  );
}

describe("PageMessages", () => {
  it("gives a page's components its own messages and the shared ones", () => {
    const html = renderToStaticMarkup(
      <NextIntlClientProvider locale="en" messages={{ app: { name: "Coach" } }} timeZone="UTC">
        <PageMessages messages={{ goals: { title: "Goals" } } as never}>
          <Consumer />
        </PageMessages>
      </NextIntlClientProvider>,
    );
    expect(html).toContain("Goals|Coach");
  });
});
