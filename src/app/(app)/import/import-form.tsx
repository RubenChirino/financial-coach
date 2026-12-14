"use client";

import {
  ArrowRight,
  CheckCircle2,
  FileText,
  Loader2,
  Sparkles,
  TriangleAlert,
  Upload,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { type DragEvent, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Switch } from "@/components/ui/switch";
import type { TransactionTarget } from "@/lib/accounts/targets";
import {
  type AiDetectionInfo,
  excelToCsvAction,
  type ImportActionOk,
  importCsvAction,
} from "@/lib/import/actions";
import { movesBalanceByDefault } from "@/lib/import/balance-choice";
import { MAX_IMPORT_BYTES } from "@/lib/import/limits";
import { rowErrorKey } from "@/lib/import/row-error";
import { cn } from "@/lib/utils";
import { pickedAccount, TargetAccountField } from "./target-account-field";

type Result = ImportActionOk["data"];
type Mode = "auto" | "ai" | "strict";
type Problem = { text: string; detail?: string };

const ACCEPT =
  ".csv,.xls,.xlsx,text/csv,text/plain,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** Error codes with a message of their own; the rest get the generic one. */
const ERROR_KEYS = {
  guestReadOnly: "guestNudge",
  emptyFile: "emptyError",
  fileTooLarge: "fileTooLargeError",
  aiUnavailable: "aiUnavailableError",
  cloudConsentRequired: "cloudConsentRequiredError",
  rateLimited: "rateLimitedError",
  allRowsFailed: "allRowsFailedError",
  invalidAccount: "invalidAccountError",
  currencyMismatch: "currencyMismatchError",
  accountChanged: "accountChangedError",
  importUndone: "importUndoneError",
} as const;

const HINTS = { auto: "modeAutoHint", ai: "modeAiHint", strict: "modeStrictHint" } as const;

/**
 * Import a CSV or Excel export: pick, drop or paste it, choose how its format
 * is read, then see what came in. Three modes:
 *  - "auto" (default): the standard format first, the AI when it doesn't match.
 *  - "ai": always the AI, for a file the user knows is unusual.
 *  - "strict": never the AI, for offline use or a file in the standard format.
 *
 * The transactions go into the account picked here, or to the one the importer
 * finds for them ("Automatic").
 */
export function ImportForm({
  accounts,
  initialAccountId,
}: {
  accounts: readonly TransactionTarget[];
  /** The account picked to start with, when the page was opened from one. */
  initialAccountId: number | null;
}) {
  const t = useTranslations("import");
  const router = useRouter();
  const [text, setText] = useState("");
  const [filename, setFilename] = useState<string>();
  const [editing, setEditing] = useState(false);
  const [mode, setMode] = useState<Mode>("auto");
  const [force, setForce] = useState(false);
  const [accountId, setAccountId] = useState(initialAccountId);
  // Null until the user says: `movesBalanceByDefault` decides by the account.
  const [balanceChoice, setBalanceChoice] = useState<boolean | null>(null);
  const account = pickedAccount(accounts, accountId);
  const updateBalance = balanceChoice ?? (account ? movesBalanceByDefault(account) : true);
  const [reading, startReading] = useTransition();
  const [importing, startImport] = useTransition();
  const [result, setResult] = useState<(Result & { accountId: number | null }) | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const busy = reading || importing;
  const loaded = text.trim() !== "";

  function explain(raw: string, ai?: AiDetectionInfo): Problem {
    const key = ERROR_KEYS[raw as keyof typeof ERROR_KEYS];
    if (key) return { text: t(key), detail: ai?.error };
    if (raw.startsWith("header:")) {
      const missing = /missing required column\(s\): ([^.]+)\./.exec(raw)?.[1];
      return {
        text: t("headerErrorPrefix"),
        detail: missing ? t("headerMissing", { columns: missing }) : raw.slice("header:".length),
      };
    }
    // The server's own words help find out why a write failed.
    return { text: t("genericError"), detail: raw || undefined };
  }

  function readFile(file: File | undefined) {
    if (!file || busy) return;
    setResult(null);
    // Before reading it: the server refuses it anyway, after a long wait.
    if (file.size > MAX_IMPORT_BYTES) {
      setProblem(explain("fileTooLarge"));
      return;
    }
    setProblem(null);
    startReading(async () => {
      try {
        let content: string;
        if (/\.(xls|xlsx)$/i.test(file.name)) {
          // Read on the server: SheetJS isn't shipped to every visitor.
          const form = new FormData();
          form.set("file", file);
          const res = await excelToCsvAction(form);
          if (!res.ok) {
            setProblem(explain(res.error));
            return;
          }
          content = res.csv;
        } else {
          content = await file.text();
        }
        if (!content.trim()) {
          setProblem({ text: t("emptyError") });
          return;
        }
        setText(content);
        setFilename(file.name);
      } catch (err) {
        console.error("could not read the file", err);
        setProblem({ text: t("genericError") });
      }
    });
  }

  function clear() {
    setText("");
    setFilename(undefined);
    setEditing(false);
  }

  function submit() {
    setResult(null);
    setProblem(null);
    startImport(async () => {
      try {
        const res = await importCsvAction(
          text.trim(),
          mode,
          filename,
          force,
          account ? { accountId: account.id, updateBalance } : null,
        );
        if (!res.ok) {
          setProblem(explain(res.error, res.ai));
          return;
        }
        setResult({ ...res.data, accountId: account?.id ?? null });
        setBalanceChoice(null);
        clear();
        router.refresh();
      } catch (err) {
        console.error("import failed", err);
        setProblem({ text: t("genericError") });
      }
    });
  }

  return (
    <div className="space-y-5">
      {loaded && !editing ? (
        <LoadedFile
          name={filename ?? t("historyPasted")}
          lines={text.trim().split(/\r?\n/).length}
          disabled={busy}
          onEdit={() => setEditing(true)}
          onClear={clear}
        />
      ) : editing ? (
        <PasteBox
          value={text}
          onChange={setText}
          // An emptied editor is no longer that file: its name goes with it.
          onBack={() => (text.trim() ? setEditing(false) : clear())}
          disabled={busy}
          loaded={loaded}
        />
      ) : (
        <Dropzone
          onFile={readFile}
          reading={reading}
          onPaste={() => {
            setFilename(undefined);
            setEditing(true);
          }}
        />
      )}

      <ImportTargetFields
        accounts={accounts}
        account={account}
        onSelect={(id) => {
          setAccountId(id);
          setBalanceChoice(null);
        }}
        updateBalance={updateBalance}
        onUpdateBalance={setBalanceChoice}
        disabled={busy}
      />

      <div className="flex flex-col items-start gap-2">
        <p aria-hidden className="text-subhead font-medium text-ink-2">
          {t("modeLabel")}
        </p>
        <SegmentedControl
          label={t("modeLabel")}
          value={mode}
          onChange={setMode}
          // The running import uses the mode it started with: the form can't say otherwise.
          disabled={importing}
          options={[
            { value: "auto", label: t("modeAuto") },
            { value: "ai", label: t("modeAi") },
            { value: "strict", label: t("modeStrict") },
          ]}
          className="max-w-full"
        />
        <p className="text-subhead text-ink-3" aria-live="polite">
          {t(HINTS[mode])}
        </p>
      </div>

      <SwitchRow
        id="import-duplicates"
        label={t("forceReimportLabel")}
        hint={t("forceReimportHint")}
        checked={force}
        onChange={setForce}
        disabled={busy}
      />

      <Button
        type="button"
        onClick={submit}
        disabled={busy || !loaded}
        className="w-full sm:w-auto"
      >
        {importing ? <Loader2 aria-hidden className="animate-spin" /> : <Upload aria-hidden />}
        {importing ? t("submitting") : t("submit")}
      </Button>

      {problem ? (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-card bg-loss-soft px-4 py-3 text-callout text-ink-1"
        >
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-loss" />
          <div className="min-w-0">
            <p>{problem.text}</p>
            {problem.detail ? (
              <p className="mt-1 text-subhead break-words text-ink-2">{problem.detail}</p>
            ) : null}
          </div>
        </div>
      ) : null}

      {result ? <ImportResult result={result} /> : null}
    </div>
  );
}

/** The account the file goes into, and whether its balance follows. */
function ImportTargetFields({
  accounts,
  account,
  onSelect,
  updateBalance,
  onUpdateBalance,
  disabled,
}: {
  accounts: readonly TransactionTarget[];
  /** The one picked; null for "Automatic". */
  account: TransactionTarget | null;
  onSelect: (id: number | null) => void;
  updateBalance: boolean;
  onUpdateBalance: (update: boolean) => void;
  disabled: boolean;
}) {
  const t = useTranslations("import");
  const hint = !account
    ? t("targetAutoHint")
    : account.bankKeepsBalance
      ? t("targetBankHint")
      : t("targetChosenHint", { currency: account.currency });
  return (
    <>
      <TargetAccountField
        id="import-account"
        accounts={accounts}
        selected={account}
        onSelect={onSelect}
        disabled={disabled}
        hint={hint}
      />
      {account && !account.bankKeepsBalance ? (
        <SwitchRow
          id="import-balance"
          label={t("updateBalanceLabel")}
          hint={t(
            !updateBalance
              ? "updateBalanceOffHint"
              : // A debt moves by its rows only (see `intoChosenAccount`).
                account.kind === "loan"
                ? "updateBalanceOnLoanHint"
                : "updateBalanceOnHint",
          )}
          checked={updateBalance}
          onChange={onUpdateBalance}
          disabled={disabled}
        />
      ) : null}
    </>
  );
}

function SwitchRow({
  id,
  label,
  hint,
  checked,
  onChange,
  disabled,
}: {
  id: string;
  label: string;
  hint: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled: boolean;
}) {
  return (
    <label htmlFor={id} className="flex cursor-pointer items-start gap-4">
      <span className="min-w-0 flex-1">
        <span className="block text-callout font-medium text-ink-1">{label}</span>
        <span className="mt-0.5 block text-subhead text-ink-3">{hint}</span>
      </span>
      <Switch
        id={id}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        disabled={disabled}
        aria-label={label}
      />
    </label>
  );
}

/** Drop a file here, or click anywhere on it to pick one. */
function Dropzone({
  onFile,
  onPaste,
  reading,
}: {
  onFile: (file: File | undefined) => void;
  onPaste: () => void;
  reading: boolean;
}) {
  const t = useTranslations("import");
  const [over, setOver] = useState(false);
  function drop(e: DragEvent) {
    e.preventDefault();
    setOver(false);
    onFile(e.dataTransfer.files[0]);
  }
  return (
    <div className="space-y-2 text-center">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: dropping is an extra; the same label picks the file by click or keyboard. */}
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        className={cn(
          "flex min-h-44 cursor-pointer flex-col items-center justify-center gap-1 rounded-card border border-dashed px-6 py-8 transition-colors duration-(--dur-1) has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand",
          over ? "border-brand bg-brand-soft" : "border-stroke-strong bg-nest hover:bg-glass-2",
        )}
      >
        <input
          type="file"
          accept={ACCEPT}
          disabled={reading}
          className="sr-only"
          onChange={(e) => {
            onFile(e.target.files?.[0]);
            // So picking the same file again still counts as a change.
            e.target.value = "";
          }}
        />
        <span className="mb-2 flex size-12 items-center justify-center rounded-full bg-glass-2 text-hub-accent">
          {reading ? (
            <Loader2 aria-hidden className="size-6 animate-spin" />
          ) : (
            <Upload aria-hidden className="size-6" />
          )}
        </span>
        <span className="text-headline text-ink-1">{reading ? t("reading") : t("orPickFile")}</span>
        <span className="text-subhead text-ink-2">{t("dropHint")}</span>
      </label>
      <Button type="button" variant="ghost" size="sm" onClick={onPaste} disabled={reading}>
        {t("pasteInstead")}
      </Button>
    </div>
  );
}

function LoadedFile({
  name,
  lines,
  disabled,
  onEdit,
  onClear,
}: {
  name: string;
  lines: number;
  disabled: boolean;
  onEdit: () => void;
  onClear: () => void;
}) {
  const t = useTranslations("import");
  return (
    <div className="flex items-center gap-3 rounded-card border border-stroke bg-nest px-4 py-3">
      <span className="flex size-11 shrink-0 items-center justify-center rounded-control bg-glass-2 text-hub-accent">
        <FileText aria-hidden className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-callout font-semibold text-ink-1">{name}</p>
        <p className="text-subhead text-ink-2">{t("lineCount", { count: lines })}</p>
      </div>
      <Button type="button" variant="ghost" size="sm" onClick={onEdit} disabled={disabled}>
        {t("editText")}
      </Button>
      <IconButton label={t("removeFile")} variant="plain" onClick={onClear} disabled={disabled}>
        <X aria-hidden />
      </IconButton>
    </div>
  );
}

function PasteBox({
  value,
  onChange,
  onBack,
  disabled,
  loaded,
}: {
  value: string;
  onChange: (text: string) => void;
  onBack: () => void;
  disabled: boolean;
  loaded: boolean;
}) {
  const t = useTranslations("import");
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor="csv-paste" className="text-subhead font-medium text-ink-2">
          {t("pasteLabel")}
        </label>
        <Button type="button" variant="ghost" size="sm" onClick={onBack} disabled={disabled}>
          {loaded ? t("doneEditing") : t("pickInstead")}
        </Button>
      </div>
      <textarea
        id="csv-paste"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t("pastePlaceholder")}
        rows={9}
        spellCheck={false}
        disabled={disabled}
        className="w-full rounded-control border border-stroke bg-nest px-3.5 py-3 font-mono text-subhead leading-relaxed text-ink-1 placeholder:text-ink-3 focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 disabled:opacity-50"
      />
    </div>
  );
}

function ImportResult({ result: r }: { result: Result & { accountId: number | null } }) {
  const t = useTranslations("import");
  return (
    <div
      role="status"
      className="space-y-4 rounded-card bg-gain-soft px-4 py-4 text-callout text-ink-1"
    >
      <div className="flex items-start gap-3">
        <CheckCircle2 aria-hidden className="mt-0.5 size-5 shrink-0 text-gain" />
        <div className="min-w-0">
          <p className="font-semibold">{t("successTitle")}</p>
          <p className="text-ink-2">
            {t("successBody", { count: r.inserted })}
            {r.duplicates > 0 ? ` ${t("duplicatesSuffix", { count: r.duplicates })}` : ""}
            {r.ruleMatched > 0 ? ` ${t("categorizedSuffix", { count: r.ruleMatched })}` : ""}
          </p>
        </div>
      </div>

      {/* Nothing came in: say why, and show how the first row was read. */}
      {r.inserted === 0 && r.duplicates > 0 ? (
        <div className="space-y-2 rounded-control bg-warn-soft px-3.5 py-3 text-subhead">
          <p className="font-semibold">{t("zeroInsertedHint")}</p>
          <ul className="m-0 list-disc space-y-0.5 pl-4 text-ink-2">
            <li>{t("duplicatesBreakdownIntra", { n: r.intraBatchDuplicates })}</li>
            <li>{t("duplicatesBreakdownExisting", { n: r.existingDuplicates })}</li>
          </ul>
          {r.sampleRow ? (
            <More summary={t("parsedSampleTitle")}>
              <p className="text-ink-2">{t("parsedSampleHint")}</p>
              <Code>{JSON.stringify(r.sampleRow, null, 2)}</Code>
            </More>
          ) : null}
        </div>
      ) : null}

      {r.ai.used && r.ai.spec ? (
        <div className="space-y-1 rounded-control bg-glass-1 px-3.5 py-3 text-subhead">
          <p className="flex items-center gap-1.5 font-semibold">
            <Sparkles aria-hidden className="size-4 text-brand" />
            {t("aiUsedTitle", {
              provider: [r.ai.provider, r.ai.model].filter(Boolean).join(" · "),
            })}
          </p>
          <p className="text-ink-2">{t("aiUsedBody")}</p>
          {r.ai.spec.notes ? <p className="text-ink-2 italic">{r.ai.spec.notes}</p> : null}
          <More summary={t("aiSpecLabel")}>
            <Code>{JSON.stringify(r.ai.spec, null, 2)}</Code>
          </More>
        </div>
      ) : null}

      {r.rowErrors.length > 0 ? (
        <More summary={t("errorsTitle", { count: r.rowErrors.length })}>
          <ul className="m-0 list-disc space-y-1 pl-4 text-ink-2">
            {r.rowErrors.slice(0, 20).map((e) => (
              <li key={`${e.lineNumber}-${e.message}`}>
                {t("errorLine", { line: e.lineNumber, message: t(rowErrorKey(e.message)) })}
              </li>
            ))}
          </ul>
        </More>
      ) : null}

      <Button asChild variant="glass" size="sm">
        <Link href={r.accountId ? `/transactions?accountId=${r.accountId}` : "/transactions"}>
          {t("viewTransactions")}
          <ArrowRight aria-hidden />
        </Link>
      </Button>
    </div>
  );
}

function More({ summary, children }: { summary: string; children: React.ReactNode }) {
  return (
    <details className="text-subhead">
      <summary className="w-fit cursor-pointer rounded-control font-medium text-ink-2 hover:text-ink-1 focus-visible:outline-2 focus-visible:outline-brand">
        {summary}
      </summary>
      <div className="mt-2 space-y-2">{children}</div>
    </details>
  );
}

function Code({ children }: { children: string }) {
  return (
    <pre className="m-0 overflow-x-auto rounded-control bg-nest p-3 text-caption text-ink-2">
      {children}
    </pre>
  );
}
