"use server";

import { llmRefusalCode, resolveModelForUser } from "@/lib/llm/gateway";
import { type ActionResult, failure, requireUser } from "../action-helpers";
import { type InstrumentOption, searchInstruments } from "../instruments";
import { instrumentQueries, pickInstrumentMatch } from "./prefill";
import { InvoiceError, readInvoice } from "./read";
import type { InvoiceData } from "./schema";

/** What the dialog gets back from an uploaded invoice. Nothing is saved. */
export interface InvoiceResult {
  data: InvoiceData;
  via: "text" | "file";
  /** The instrument the invoice is for, when a search found it for sure. */
  match: InstrumentOption | null;
  /** What to search for in the picker when there is no certain match. */
  query: string | null;
}

/** Searches tried per invoice: the ISIN, then the ticker. */
const MAX_SEARCHES = 2;

async function findInstrument(
  data: InvoiceData,
): Promise<{ match: InstrumentOption | null; query: string | null }> {
  const queries = instrumentQueries(data.instrument);
  for (const q of queries.slice(0, MAX_SEARCHES)) {
    try {
      const { options } = await searchInstruments(q);
      const match = pickInstrumentMatch(options, data.instrument, data.price?.currency ?? null);
      if (match) return { match, query: match.symbol };
    } catch {
      // Best effort: the person can still search by hand.
      break;
    }
  }
  return { match: null, query: queries[0] ?? null };
}

/**
 * Read an uploaded broker invoice or trade confirmation (PDF or image) and
 * return what it says, for the buy and sell dialog to prefill. The file is
 * read in memory and dropped: it is never stored, and never logged.
 *
 * Form fields: `file`, and `lookup=1` to also look up the instrument (when the
 * dialog doesn't have one yet).
 */
export async function readInvoiceAction(form: FormData): Promise<ActionResult<InvoiceResult>> {
  try {
    const userId = await requireUser();
    const file = form.get("file");
    if (!(file instanceof File)) throw new InvoiceError("invoice_empty");
    const bytes = new Uint8Array(await file.arrayBuffer());
    const reading = await readInvoice(bytes, {
      resolveModel: () => resolveModelForUser(userId, "invest-invoice"),
    });
    const found =
      form.get("lookup") === "1"
        ? await findInstrument(reading.data)
        : { match: null, query: null };
    return { ok: true, data: { ...reading, ...found } };
  } catch (err) {
    if (err instanceof InvoiceError) return { ok: false, error: err.code };
    const refusal = llmRefusalCode(err);
    if (refusal) return { ok: false, error: refusal };
    return failure(err);
  }
}
