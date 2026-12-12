"use client";

import {
  ArrowLeft,
  CalendarRange,
  Check,
  Download,
  FileSpreadsheet,
  FileText,
  Grid3X3,
  Landmark,
  List,
  Loader2,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { type ExportDataResult, exportDataAction } from "@/lib/export/actions";
import { buildCsv, buildExportPdf, downloadBlob } from "@/lib/export/build-files";
import { cn } from "@/lib/utils";

type ExportKind = "transactions" | "heatmap";
type ExportFormat = "csv" | "pdf";
type RangeKey = "today" | "3d" | "1w" | "1m" | "3m" | "1y" | "custom";
type Step = "accounts" | "kind" | "range" | "format";

const RANGE_KEYS: readonly RangeKey[] = ["today", "3d", "1w", "1m", "3m", "1y", "custom"];

export interface ExportAccountOption {
  id: number;
  label: string;
}

interface Props {
  accounts: ExportAccountOption[];
  currency: string;
  intlLocale: string;
  locale: "es" | "en";
}

/** The header's Export button and the sheet it opens, starting over each time. */
export function ExportButton(props: Props) {
  const t = useTranslations("transactions");
  // Counted, so an export that finishes late only closes the sheet it ran in.
  const [sheet, setSheet] = useState({ open: false, opening: 0 });
  const { opening } = sheet;
  return (
    <Sheet
      open={sheet.open}
      onOpenChange={(open) =>
        setSheet((s) => ({ open, opening: open ? s.opening + 1 : s.opening }))
      }
    >
      <SheetTrigger asChild>
        <Button variant="glass" size="sm">
          <Download aria-hidden /> {t("export.button")}
        </Button>
      </SheetTrigger>
      <ExportSteps
        key={opening}
        {...props}
        onClose={() => setSheet((s) => (s.opening === opening ? { ...s, open: false } : s))}
      />
    </Sheet>
  );
}

/** Resolve a range key (+ custom inputs) into a UTC [from, to] window in ms. */
function resolveRange(
  key: RangeKey,
  customFrom: string,
  customTo: string,
): { fromMs: number; toMs: number } | null {
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const d = now.getUTCDate();
  const endOfToday = Date.UTC(y, m, d, 23, 59, 59, 999);

  const startDaysAgo = (days: number) => Date.UTC(y, m, d - days);
  switch (key) {
    case "today":
      return { fromMs: Date.UTC(y, m, d), toMs: endOfToday };
    case "3d":
      return { fromMs: startDaysAgo(3), toMs: endOfToday };
    case "1w":
      return { fromMs: startDaysAgo(7), toMs: endOfToday };
    case "1m":
      return { fromMs: Date.UTC(y, m - 1, d), toMs: endOfToday };
    case "3m":
      return { fromMs: Date.UTC(y, m - 3, d), toMs: endOfToday };
    case "1y":
      return { fromMs: Date.UTC(y - 1, m, d), toMs: endOfToday };
    case "custom": {
      const re = /^\d{4}-\d{2}-\d{2}$/;
      if (!re.test(customFrom) || !re.test(customTo)) return null;
      const [fy, fm, fd] = customFrom.split("-").map(Number);
      const [ty, tm, td] = customTo.split("-").map(Number);
      const fromMs = Date.UTC(fy ?? 0, (fm ?? 1) - 1, fd ?? 1);
      const toMs = Date.UTC(ty ?? 0, (tm ?? 1) - 1, td ?? 1, 23, 59, 59, 999);
      if (fromMs > toMs) return null;
      return { fromMs, toMs };
    }
  }
}

interface FileLabels {
  brandName: string;
  title: string;
  rangeLine: string;
  accountsLine: string;
  generatedLine: string;
  moneyIn: string;
  moneyOut: string;
  netFlow: string;
  colDate: string;
  colMerchant: string;
  colDescription: string;
  colCategory: string;
  colAccount: string;
  colInstitution: string;
  colAmount: string;
  colCurrency: string;
  pageLabel: (page: number, total: number) => string;
}

/** Build the chosen file from the server payload and trigger the download. */
async function buildAndDownload(opts: {
  res: ExportDataResult;
  kind: ExportKind;
  format: ExportFormat;
  locale: "es" | "en";
  fmt: (cents: number) => string;
  labels: FileLabels;
  filename: string;
}): Promise<void> {
  const { res, kind, format, locale, fmt, labels, filename } = opts;
  const txRows = res.transactions ?? [];
  const hmRows = res.heatmap ?? [];

  const totals =
    kind === "transactions"
      ? txRows.reduce(
          (acc, r) => {
            if (r.amountCents >= 0) acc.in += r.amountCents;
            else acc.out += -r.amountCents;
            return acc;
          },
          { in: 0, out: 0 },
        )
      : hmRows.reduce(
          (acc, r) => {
            acc.in += r.receivedCents;
            acc.out += r.spentCents;
            return acc;
          },
          { in: 0, out: 0 },
        );
  const net = totals.in - totals.out;

  if (format === "csv") {
    const blob =
      kind === "transactions"
        ? buildCsv(
            [
              labels.colDate,
              labels.colMerchant,
              labels.colDescription,
              labels.colCategory,
              labels.colAccount,
              labels.colInstitution,
              labels.colAmount,
              labels.colCurrency,
            ],
            txRows.map((r) => [
              r.date,
              r.merchant,
              r.description,
              locale === "es" ? r.categoryEs : r.categoryEn,
              r.account,
              r.institution,
              (r.amountCents / 100).toFixed(2),
              r.currency,
            ]),
          )
        : buildCsv(
            [labels.colDate, labels.moneyIn, labels.moneyOut, labels.netFlow],
            hmRows.map((r) => [
              r.date,
              (r.receivedCents / 100).toFixed(2),
              (r.spentCents / 100).toFixed(2),
              (r.netCents / 100).toFixed(2),
            ]),
          );
    downloadBlob(blob, `${filename}.csv`);
    return;
  }

  const blob = await buildExportPdf({
    brandName: labels.brandName,
    title: labels.title,
    rangeLine: labels.rangeLine,
    accountsLine: labels.accountsLine,
    generatedLine: labels.generatedLine,
    summary: [
      { label: labels.moneyIn, value: `+${fmt(totals.in)}`, tone: "pos" },
      { label: labels.moneyOut, value: `-${fmt(totals.out)}`, tone: "neutral" },
      { label: labels.netFlow, value: fmt(net), tone: net >= 0 ? "pos" : "neg" },
    ],
    columns:
      kind === "transactions"
        ? [
            { header: labels.colDate },
            { header: labels.colMerchant },
            { header: labels.colCategory },
            { header: labels.colAccount },
            { header: labels.colAmount, align: "right" },
          ]
        : [
            { header: labels.colDate },
            { header: labels.moneyIn, align: "right" },
            { header: labels.moneyOut, align: "right" },
            { header: labels.netFlow, align: "right" },
          ],
    rows:
      kind === "transactions"
        ? txRows.map((r) => ({
            cells: [
              r.date,
              r.merchant || r.description.slice(0, 60),
              locale === "es" ? r.categoryEs : r.categoryEn,
              r.account,
              fmt(r.amountCents),
            ],
            tones: [
              undefined,
              undefined,
              undefined,
              undefined,
              r.amountCents >= 0 ? "pos" : undefined,
            ],
          }))
        : hmRows.map((r) => ({
            cells: [r.date, `+${fmt(r.receivedCents)}`, `-${fmt(r.spentCents)}`, fmt(r.netCents)],
            tones: [undefined, "pos", undefined, r.netCents >= 0 ? "pos" : "neg"],
          })),
    pageLabel: labels.pageLabel,
  });
  downloadBlob(blob, `${filename}.pdf`);
}

// ─── Steps ────────────────────────────────────────────────────────────────────

function OptionCard({
  selected,
  onClick,
  Icon,
  title,
  hint,
}: {
  selected: boolean;
  onClick: () => void;
  Icon?: LucideIcon;
  title: string;
  hint?: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        "flex min-h-12 w-full items-center gap-3 rounded-card border px-4 py-3 text-left transition-colors duration-(--dur-1) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand",
        selected ? "border-brand bg-brand-soft" : "border-stroke hover:bg-glass-2",
      )}
    >
      {Icon ? <Icon aria-hidden className="size-5 shrink-0 text-brand" /> : null}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-callout font-semibold">{title}</span>
        {hint ? <span className="block text-subhead text-ink-2">{hint}</span> : null}
      </span>
      <Check aria-hidden className={cn("size-4 shrink-0 text-brand", !selected && "opacity-0")} />
    </button>
  );
}

function StepAccounts({
  accounts,
  selectedIds,
  onToggle,
  onToggleAll,
}: {
  accounts: ExportAccountOption[];
  selectedIds: Set<number>;
  onToggle: (id: number) => void;
  onToggleAll: () => void;
}) {
  const t = useTranslations("transactions");
  return (
    <>
      <p className="text-callout text-ink-2">{t("export.accountsHint")}</p>
      <OptionCard
        selected={selectedIds.size === accounts.length}
        onClick={onToggleAll}
        Icon={Landmark}
        title={t("export.accountsAll")}
      />
      {accounts.map((a) => (
        <OptionCard
          key={a.id}
          selected={selectedIds.has(a.id)}
          onClick={() => onToggle(a.id)}
          title={a.label}
        />
      ))}
    </>
  );
}

function StepKind({ kind, onPick }: { kind: ExportKind; onPick: (k: ExportKind) => void }) {
  const t = useTranslations("transactions");
  return (
    <>
      <OptionCard
        selected={kind === "transactions"}
        onClick={() => onPick("transactions")}
        Icon={List}
        title={t("export.kindTx")}
        hint={t("export.kindTxHint")}
      />
      <OptionCard
        selected={kind === "heatmap"}
        onClick={() => onPick("heatmap")}
        Icon={Grid3X3}
        title={t("export.kindHeatmap")}
        hint={t("export.kindHeatmapHint")}
      />
    </>
  );
}

function StepRange({
  rangeKey,
  onPick,
  customFrom,
  customTo,
  onCustomFrom,
  onCustomTo,
}: {
  rangeKey: RangeKey;
  onPick: (k: RangeKey) => void;
  customFrom: string;
  customTo: string;
  onCustomFrom: (v: string) => void;
  onCustomTo: (v: string) => void;
}) {
  const t = useTranslations("transactions");
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {RANGE_KEYS.map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={rangeKey === key}
            onClick={() => onPick(key)}
            className={cn(
              "h-9 rounded-full px-4 text-callout font-semibold transition-colors duration-(--dur-1) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand",
              rangeKey === key
                ? "bg-brand text-brand-ink"
                : "border border-stroke bg-glass-1 text-ink-2 hover:bg-glass-2 hover:text-ink-1",
            )}
          >
            {t(`export.range_${key}`)}
          </button>
        ))}
      </div>
      {rangeKey === "custom" ? (
        <div className="grid grid-cols-2 gap-3">
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor="export-from">{t("export.fromLabel")}</Label>
            <Input
              id="export-from"
              type="date"
              value={customFrom}
              max={customTo || undefined}
              onChange={(e) => onCustomFrom(e.target.value)}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <Label htmlFor="export-to">{t("export.toLabel")}</Label>
            <Input
              id="export-to"
              type="date"
              value={customTo}
              min={customFrom || undefined}
              onChange={(e) => onCustomTo(e.target.value)}
            />
          </div>
        </div>
      ) : (
        <p className="flex items-center gap-1.5 text-subhead text-ink-3">
          <CalendarRange aria-hidden className="size-4" /> {t("export.rangeHint")}
        </p>
      )}
    </>
  );
}

function StepFormat({
  format,
  onPick,
}: {
  format: ExportFormat;
  onPick: (f: ExportFormat) => void;
}) {
  const t = useTranslations("transactions");
  return (
    <>
      <OptionCard
        selected={format === "csv"}
        onClick={() => onPick("csv")}
        Icon={FileSpreadsheet}
        title={t("export.formatCsv")}
        hint={t("export.formatCsvHint")}
      />
      <OptionCard
        selected={format === "pdf"}
        onClick={() => onPick("pdf")}
        Icon={FileText}
        title={t("export.formatPdf")}
        hint={t("export.formatPdfHint")}
      />
    </>
  );
}

// ─── Wizard ───────────────────────────────────────────────────────────────────

function ExportSteps({
  accounts,
  currency,
  intlLocale,
  locale,
  onClose,
}: Props & { onClose: () => void }) {
  const t = useTranslations("transactions");
  const multiAccount = accounts.length > 1;
  const steps: Step[] = multiAccount
    ? ["accounts", "kind", "range", "format"]
    : ["kind", "range", "format"];

  const [stepIdx, setStepIdx] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(
    () => new Set(accounts.map((a) => a.id)),
  );
  const [kind, setKind] = useState<ExportKind>("transactions");
  const [rangeKey, setRangeKey] = useState<RangeKey>("1m");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [format, setFormat] = useState<ExportFormat>("csv");
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const step = steps[stepIdx] ?? "format";
  const isLast = stepIdx === steps.length - 1;

  const canContinue =
    step === "accounts"
      ? selectedIds.size > 0
      : step === "range"
        ? resolveRange(rangeKey, customFrom, customTo) !== null
        : true;

  function toggleAccount(id: number) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function goTo(delta: number) {
    setError(null);
    setStepIdx((i) => i + delta);
  }

  async function onExport() {
    const range = resolveRange(rangeKey, customFrom, customTo);
    if (!range) {
      setError(t("export.errorRange"));
      return;
    }
    setExporting(true);
    setError(null);
    try {
      const allSelected = selectedIds.size === accounts.length;
      const res = await exportDataAction({
        kind,
        accountIds: multiAccount && !allSelected ? [...selectedIds] : null,
        fromMs: range.fromMs,
        toMs: range.toMs,
      });
      if (!res.ok) {
        setError(t("export.errorGeneric"));
        return;
      }
      const rowCount = (res.transactions ?? res.heatmap ?? []).length;
      if (rowCount === 0) {
        setError(t("export.errorEmpty"));
        return;
      }

      const cur = res.currency ?? currency;
      const fmt = (cents: number) =>
        new Intl.NumberFormat(intlLocale, { style: "currency", currency: cur }).format(cents / 100);
      const dateFmt = new Intl.DateTimeFormat(intlLocale, {
        dateStyle: "medium",
        timeZone: "UTC",
      });
      const fromIso = new Date(range.fromMs).toISOString().slice(0, 10);
      const toIso = new Date(range.toMs).toISOString().slice(0, 10);

      await buildAndDownload({
        res,
        kind,
        format,
        locale,
        fmt,
        filename: `financial-coach-${kind}-${fromIso}_${toIso}`,
        labels: {
          brandName: "Financial Coach",
          title: kind === "transactions" ? t("export.pdfTitleTx") : t("export.pdfTitleHeatmap"),
          rangeLine: `${dateFmt.format(new Date(range.fromMs))} – ${dateFmt.format(new Date(range.toMs))}`,
          accountsLine: (res.accountLabels ?? []).join("  ·  ") || t("export.accountsAll"),
          generatedLine: t("export.generatedLine", {
            date: new Intl.DateTimeFormat(intlLocale, {
              dateStyle: "medium",
              timeStyle: "short",
            }).format(new Date()),
          }),
          moneyIn: t("moneyIn"),
          moneyOut: t("moneyOut"),
          netFlow: t("netFlow"),
          colDate: t("export.colDate"),
          colMerchant: t("export.colMerchant"),
          colDescription: t("export.colDescription"),
          colCategory: t("export.colCategory"),
          colAccount: t("export.colAccount"),
          colInstitution: t("export.colInstitution"),
          colAmount: t("export.colAmount"),
          colCurrency: t("export.colCurrency"),
          pageLabel: (page, total) => t("export.pageOf", { page, total }),
        },
      });
      onClose();
    } catch {
      setError(t("export.errorGeneric"));
    } finally {
      setExporting(false);
    }
  }

  return (
    <SheetContent>
      <SheetHeader>
        <SheetTitle>{t("export.title")}</SheetTitle>
        <SheetDescription>
          {t("export.stepOf", { step: stepIdx + 1, total: steps.length })}
        </SheetDescription>
      </SheetHeader>
      <div aria-hidden className="flex gap-1.5">
        {steps.map((s, i) => (
          <span
            key={s}
            className={cn("h-1 flex-1 rounded-full", i <= stepIdx ? "bg-brand" : "bg-glass-3")}
          />
        ))}
      </div>

      <div className="flex flex-col gap-3">
        {step === "accounts" ? (
          <StepAccounts
            accounts={accounts}
            selectedIds={selectedIds}
            onToggle={toggleAccount}
            onToggleAll={() =>
              setSelectedIds(
                selectedIds.size === accounts.length
                  ? new Set()
                  : new Set(accounts.map((a) => a.id)),
              )
            }
          />
        ) : null}
        {step === "kind" ? <StepKind kind={kind} onPick={setKind} /> : null}
        {step === "range" ? (
          <StepRange
            rangeKey={rangeKey}
            onPick={setRangeKey}
            customFrom={customFrom}
            customTo={customTo}
            onCustomFrom={setCustomFrom}
            onCustomTo={setCustomTo}
          />
        ) : null}
        {step === "format" ? <StepFormat format={format} onPick={setFormat} /> : null}
      </div>

      {error ? (
        <p role="alert" className="rounded-card bg-loss-soft px-4 py-3 text-callout text-loss">
          {error}
        </p>
      ) : null}

      <SheetFooter>
        {stepIdx > 0 ? (
          <Button variant="ghost" onClick={() => goTo(-1)} disabled={exporting}>
            <ArrowLeft aria-hidden /> {t("export.back")}
          </Button>
        ) : null}
        {isLast ? (
          <Button onClick={() => void onExport()} disabled={exporting}>
            {exporting ? (
              <Loader2 className="animate-spin" aria-hidden />
            ) : (
              <Download aria-hidden />
            )}
            {exporting ? t("export.exporting") : t("export.exportNow")}
          </Button>
        ) : (
          <Button onClick={() => goTo(1)} disabled={!canContinue}>
            {t("export.continue")}
          </Button>
        )}
      </SheetFooter>
    </SheetContent>
  );
}
