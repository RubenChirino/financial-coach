import { describe, expect, it } from "vitest";
import { parseCsv } from "./csv";
import { rowErrorKey } from "./row-error";

describe("rowErrorKey", () => {
  it("names the problem the CSV parser found", () => {
    const csv = [
      "date,amount,currency,merchant,description",
      "05/01/2026,-1.00,EUR,Shop,x",
      "2026-01-05,abc,EUR,Shop,x",
      "2026-01-05,-1.00,EURO,Shop,x",
      "2026-01-05,-1.00",
      "2026-01-05,-1.00,EUR,,",
    ].join("\n");
    expect(parseCsv(csv).errors.map((e) => rowErrorKey(e.message))).toEqual([
      "rowErrorDate",
      "rowErrorAmount",
      "rowErrorCurrency",
      "rowErrorColumns",
      "rowErrorDescription",
    ]);
  });
});
