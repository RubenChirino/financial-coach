"use server";

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { revalidatePath } from "next/cache";
import { findTransactionTarget, type TransactionTarget } from "@/lib/accounts/targets";
import { isRemovedPerson } from "@/lib/auth/removed";
import { getCurrentSession } from "@/lib/auth/session";
import { AccountChanged, ImportUndone } from "@/lib/ingest/pipeline";
import { llmRefusalCode, resolveModelForUser } from "@/lib/llm/gateway";
import { type CsvMappingSpec, parseCsvWithAi, parseCsvWithSpec } from "./ai-mapper";
import { type ParseCsvResult, parseCsv } from "./csv";
import { type ExcelToCsvResult, excelToCsv } from "./excel";
import { ensureImportedAccount, ensureManualAccount, importParsedRows } from "./ingest";
import { MAX_IMPORT_BYTES } from "./limits";
import { findRememberedMapping, rememberMapping } from "./mappings";
import { extractAccountMetadata } from "./metadata";

export interface AiDetectionInfo {
  used: boolean;
  provider?: string;
  model?: string;
  spec?: CsvMappingSpec;
  /** Set when AI was tried and threw (e.g. local Ollama daemon down). */
  error?: string;
  /** The mapping was remembered from an earlier import of this format: no model call. */
  remembered?: boolean;
}

export interface ImportActionOk {
  ok: true;
  data: {
    parsed: number;
    inserted: number;
    duplicates: number;
    /** Rows collapsed against another row in the same file. */
    intraBatchDuplicates: number;
    /** Rows whose hash already existed in the DB. */
    existingDuplicates: number;
    ruleMatched: number;
    rowErrors: { lineNumber: number; message: string }[];
    ai: AiDetectionInfo;
    /** First parsed row — surfaced so the user can verify column mapping. */
    sampleRow?: {
      date: string;
      amountCents: number;
      currency: string;
      merchant: string | null;
      description: string;
    };
  };
}
export interface ImportActionErr {
  ok: false;
  error: string;
  /** Populated when the strict path failed and AI fallback also couldn't help. */
  ai?: AiDetectionInfo;
}
export type ImportActionResult = ImportActionOk | ImportActionErr;

/**
 * Hard cap on uploaded CSV size. 2MB is ~20k transactions at 100 bytes/row —
 * dwarfs any realistic personal bank export (a decade of two accounts ≈ 7k
 * rows). Higher limits would let a bad paste wedge the server action.
 */
const MAX_CSV_BYTES = MAX_IMPORT_BYTES;

/** Where the user wants a file's transactions, instead of letting the importer pick. */
export interface ImportTarget {
  accountId: number;
  /**
   * Whether the import moves the account's balance: to the figure in the file
   * when it has one, else by its rows. False when the balance the user typed
   * already includes them. Ignored for an account whose bank sets the balance.
   */
  updateBalance: boolean;
}

interface RunImportOptions {
  /** "auto" (default) tries strict first then AI; "ai" forces AI; "strict" forces strict. */
  mode?: "auto" | "ai" | "strict";
  /** Original filename if the user picked a file (rather than pasting). */
  filename?: string;
  /** Bypass dedup checks. Each row gets a unique id so the UNIQUE constraint passes. */
  forceReimport?: boolean;
  /** The account the user chose; left out, the importer finds it (`accountsWithoutIban`). */
  target?: ImportTarget | null;
  /**
   * Let a read-only guest through. The ONLY caller that may set this is
   * `importSampleDataAction`, which imports a fixed, repo-bundled CSV of
   * fictional transactions into the guest's own throwaway row. Never set it
   * on a path that carries user-supplied text — that would hand guests a
   * general write primitive.
   */
  allowGuest?: boolean;
}

type ParseOutcome =
  | { kind: "parsed"; parsed: ParseCsvResult; ai: AiDetectionInfo }
  | { kind: "error"; error: string; ai?: AiDetectionInfo };

/**
 * Resolve the file → parsed rows. Encapsulates the strict-then-AI dance so
 * `runImport` stays a flat orchestration step.
 */
async function resolveParse(
  text: string,
  mode: "auto" | "ai" | "strict",
  userId: number,
  /** The chosen account's: what a row that names no currency is in. */
  accountCurrency?: string,
): Promise<ParseOutcome> {
  if (mode !== "ai") {
    const strict = parseCsv(text, accountCurrency);
    if (!strict.headerError) return { kind: "parsed", parsed: strict, ai: { used: false } };
    if (mode === "strict") return { kind: "error", error: `header:${strict.headerError}` };
  }

  // A format this user imported before: the remembered mapping, no model call.
  // Not when the user forced AI detection — that is how a wrong mapping is
  // replaced (the fresh answer overwrites the remembered one).
  const remembered = mode === "auto" ? await findRememberedMapping(userId, text) : null;
  if (remembered) {
    const again = parseCsvWithSpec(text, remembered.spec);
    if (!again.headerError && again.rows.length > 0) {
      return {
        kind: "parsed",
        parsed: { rows: again.rows, errors: again.errors, headerError: null },
        ai: {
          used: true,
          remembered: true,
          provider: remembered.provider,
          model: remembered.model,
          spec: again.spec,
        },
      };
    }
  }

  try {
    // Consent and the per-user quota are enforced by the gateway.
    const llm = await resolveModelForUser(userId, "csv-mapping");
    const aiResult = await parseCsvWithAi(llm, text);
    const ai: AiDetectionInfo = {
      used: true,
      provider: aiResult.provider,
      model: aiResult.model,
      spec: aiResult.spec,
    };
    if (aiResult.headerError) {
      return { kind: "error", error: `header:${aiResult.headerError}`, ai };
    }
    // A mapping that read rows is worth remembering for this bank's next export.
    if (aiResult.rows.length > 0) {
      await rememberMapping(userId, text, {
        spec: aiResult.spec,
        provider: aiResult.provider,
        model: aiResult.model,
      }).catch((err) => console.warn("could not remember the CSV mapping", err));
    }
    return {
      kind: "parsed",
      parsed: { rows: aiResult.rows, errors: aiResult.errors, headerError: null },
      ai,
    };
  } catch (err) {
    const refusal = llmRefusalCode(err);
    if (refusal) return { kind: "error", error: refusal };
    console.error("AI CSV import failed", err);
    const message = err instanceof Error ? err.message : "unknown";
    return { kind: "error", error: "aiUnavailable", ai: { used: true, error: message } };
  }
}

/**
 * Where a file without an IBAN goes: each currency's rows to the account a
 * manual entry in it would use, whatever order the rows are in, so the same
 * file always finds its rows again and none lands in (or relabels) an account
 * kept in another currency. The header's balance is its own currency's.
 */
async function accountsWithoutIban(
  session: { userId: number; encryptionKey: Buffer },
  rows: readonly { currency: string }[],
  meta: { currency: string | null; balanceCents: number | null },
) {
  const inFile = [...new Set(rows.map((r) => r.currency.toUpperCase()))];
  const header = meta.currency?.toUpperCase() ?? inFile[0] ?? "EUR";
  // The header's currency without rows needs an account only to hold its balance.
  const main = inFile.includes(header) || meta.balanceCents !== null ? header : inFile[0];
  const accountByCurrency = new Map<string, number>();
  const accountOf = async (currency: string) => {
    const account = await ensureManualAccount({ ...session, currency });
    accountByCurrency.set(currency, account.accountRowId);
    return account;
  };
  const mainCurrency = main ?? header;
  const { accountRowId, currency } = await accountOf(mainCurrency);
  for (const c of inFile) if (c !== mainCurrency) await accountOf(c);
  return {
    accountRowId,
    accountByCurrency,
    // The balance of a legacy account in another currency, which holds this one
    // too, is not this one's: the pipeline then leaves these rows out of it.
    accountBalanceCents: currency === header ? meta.balanceCents : null,
  };
}

/** The account the file itself points to, when the user chose none. */
async function automaticTarget(
  session: { userId: number; encryptionKey: Buffer },
  text: string,
  rows: readonly { currency: string }[],
) {
  // Pull IBAN / current balance / currency from the file's header block —
  // banks like Santander put them above the transaction rows. Falls back to
  // null fields for files that don't expose any of this.
  const meta = extractAccountMetadata(text);
  if (!meta.iban) return accountsWithoutIban(session, rows, meta);
  const account = await ensureImportedAccount({
    userId: session.userId,
    encryptionKey: session.encryptionKey,
    iban: meta.iban,
    currency: meta.currency,
  });
  return {
    ...account,
    currency: meta.currency ?? rows[0]?.currency,
    accountBalanceCents: meta.balanceCents,
  };
}

/**
 * Everything into the account the user chose. Its rows must be in its
 * currency, since a balance adds up one currency only.
 * A row that doesn't say its currency (no currency column, or a blank cell in
 * it) is in the one the file's header names, or else the account's, rather
 * than a default the parser or the AI filled in.
 */
function intoChosenAccount(
  account: TransactionTarget,
  text: string,
  { parsed, ai }: { parsed: ParseCsvResult; ai: AiDetectionInfo },
  updateBalance = true,
) {
  // Only the lines above the column names: a "20 EUR" in a transaction's text
  // is not the account's balance. The standard format has none.
  const header = text.split(/\r?\n/).slice(0, ai.spec?.headerLineIndex ?? 0);
  const meta = extractAccountMetadata(header.join("\n"));
  const currency = meta.currency ?? account.currency;
  const rows = parsed.rows.map((r) => (r.currencyStated === false ? { ...r, currency } : r));
  if (rows.some((r) => r.currency.toUpperCase() !== account.currency)) {
    return "currencyMismatch" as const;
  }

  // What a card's statement calls its balance may be what is owed or what is
  // left, so a debt only ever moves by its rows.
  const stated =
    account.kind !== "loan" && meta.currency === account.currency ? meta.balanceCents : null;
  const balanceMode =
    account.bankKeepsBalance || !updateBalance
      ? ("keep" as const)
      : stated !== null
        ? ("set" as const)
        : ("add" as const);
  return {
    rows,
    opts: {
      accountRowId: account.id,
      accountBalanceCents: stated,
      chosen: { balanceMode, fromBank: account.bankName !== null, currency: account.currency },
    },
  };
}

function sizeError(text: string): string | null {
  if (text.length === 0) return "emptyFile";
  return text.length > MAX_CSV_BYTES ? "fileTooLarge" : null;
}

async function runImport(text: string, opts: RunImportOptions = {}): Promise<ImportActionResult> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, error: "unauthenticated" };
  if (session.isGuest && !opts.allowGuest) return { ok: false, error: "guestReadOnly" };
  const badSize = sizeError(text);
  if (badSize) return { ok: false, error: badSize };

  // Before parsing, which may spend a call to the AI.
  const account = opts.target
    ? await findTransactionTarget(session.userId, opts.target.accountId)
    : null;
  if (opts.target && !account) return { ok: false, error: "invalidAccount" };

  const outcome = await resolveParse(text, opts.mode ?? "auto", session.userId, account?.currency);
  if (outcome.kind === "error") {
    return { ok: false, error: outcome.error, ai: outcome.ai };
  }
  const { parsed, ai } = outcome;

  if (parsed.rows.length === 0 && parsed.errors.length > 0) {
    return { ok: false, error: "allRowsFailed", ai };
  }

  const chosen = account && intoChosenAccount(account, text, outcome, opts.target?.updateBalance);
  if (chosen === "currencyMismatch") return { ok: false, error: chosen };

  try {
    const target = chosen?.opts ?? (await automaticTarget(session, text, parsed.rows));
    const ingest = await importParsedRows(chosen?.rows ?? parsed.rows, {
      userId: session.userId,
      ...target,
      filename: opts.filename,
      forceReimport: opts.forceReimport,
    });

    revalidatePath("/");
    revalidatePath("/banks");
    revalidatePath("/transactions");
    revalidatePath("/import");

    return {
      ok: true,
      data: {
        parsed: parsed.rows.length,
        inserted: ingest.inserted,
        duplicates: ingest.duplicates,
        intraBatchDuplicates: ingest.intraBatchDuplicates,
        existingDuplicates: ingest.existingDuplicates,
        ruleMatched: ingest.ruleMatched,
        rowErrors: parsed.errors.map((e) => ({ lineNumber: e.lineNumber, message: e.message })),
        ai,
        sampleRow: ingest.sampleRow,
      },
    };
  } catch (err) {
    if (isRemovedPerson(err)) return { ok: false, error: "unauthenticated", ai };
    if (err instanceof AccountChanged) return { ok: false, error: "accountChanged", ai };
    if (err instanceof ImportUndone) return { ok: false, error: "importUndone", ai };
    console.error("CSV import failed", err);
    return { ok: false, error: err instanceof Error ? err.message : "unknown", ai };
  }
}

/**
 * User-pasted or uploaded CSV text. Server action — `text` comes straight from
 * the form. We cap the length defensively even though Next limits body size.
 *
 * `mode`:
 *  - "auto" (default) — try the strict canonical-format parser first, fall
 *    back to AI inference if the header doesn't match.
 *  - "ai" — skip the strict parser, ask the configured LLM to infer the
 *    format. Useful when the user knows their export is non-canonical.
 *  - "strict" — disable AI; reject anything that isn't already canonical.
 *
 * `target` — the account everything goes into. Without one, the importer picks
 * by the file's IBAN, or the shared imported account of each currency.
 */
export async function importCsvAction(
  text: string,
  mode: "auto" | "ai" | "strict" = "auto",
  filename?: string,
  forceReimport = false,
  target: ImportTarget | null = null,
): Promise<ImportActionResult> {
  return runImport(text, { mode, filename, forceReimport, target });
}

/**
 * Convert an uploaded Excel file (.xls, .xlsx) to CSV text on the server; see
 * `excelToCsv` for how cells are written. The file arrives as a `File` in
 * `FormData` — multipart, so a 2 MB file stays ~2 MB on the wire and fits
 * the server-action body limit, where base64 would add a third.
 */
export async function excelToCsvAction(form: FormData): Promise<ExcelToCsvResult> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, error: "unauthenticated" };

  const file = form.get("file");
  if (!(file instanceof File)) return { ok: false, error: "invalidEncoding" };
  if (file.size === 0) return { ok: false, error: "emptyFile" };
  if (file.size > MAX_CSV_BYTES) return { ok: false, error: "fileTooLarge" };
  return excelToCsv(new Uint8Array(await file.arrayBuffer()));
}

/**
 * Onboarding shortcut: read the bundled `docs/sample-transactions.csv` from
 * disk and import it. Read from the repo root so it survives being run from
 * any cwd. Marked as best-effort — if the file is missing in a packaged
 * build, callers fall back to the regular paste flow.
 */
export async function importSampleDataAction(): Promise<ImportActionResult> {
  const session = await getCurrentSession();
  if (!session) return { ok: false, error: "unauthenticated" };

  // Guests are allowed here, and only here. Guest mode exists so someone can
  // evaluate the app, and every page is empty until transactions exist — the
  // empty states even tell them to import, which they otherwise cannot do.
  //
  // The exception is deliberately narrow: this action takes no arguments and
  // reads a fixed CSV of fictional transactions from the repo, so nothing
  // attacker-supplied reaches the importer. Rows land on the guest's own
  // `userId`, guest accounts are purged after 24h, and guest creation is
  // rate-limited per IP. Every other write path stays closed to guests.

  const path = join(process.cwd(), "docs", "sample-transactions.csv");
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (err) {
    console.error("sample CSV read failed", path, err);
    return { ok: false, error: "sampleDataMissing" };
  }

  return runImport(text, { mode: "strict", allowGuest: true });
}
