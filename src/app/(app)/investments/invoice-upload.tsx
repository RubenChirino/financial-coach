"use client";

import { FileText, Loader2, Sparkles, Upload } from "lucide-react";
import { useTranslations } from "next-intl";
import { type DragEvent, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { type InvoiceResult, readInvoiceAction } from "@/lib/investments/invoice/actions";
import type { InvoiceField, InvoicePrefill } from "@/lib/investments/invoice/prefill";
import { MAX_INVOICE_BYTES } from "@/lib/investments/invoice/schema";
import { cn } from "@/lib/utils";
import { FormError, Notice, useErrorText } from "./fields";

/** Photos straight from a phone can be large; they are shrunk before upload. */
const MAX_SOURCE_IMAGE_BYTES = 30_000_000;
/** Longest side of an uploaded image: plenty for printed figures. */
const MAX_IMAGE_SIDE = 2000;

/**
 * The file to upload, or an error code. A PDF goes as it is. An image is
 * redrawn as a JPEG no larger than `MAX_IMAGE_SIDE`: that keeps it under the
 * upload limit, and drops its metadata (camera, GPS location) before it
 * leaves the browser.
 */
async function prepareFile(file: File): Promise<File | string> {
  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  if (isPdf) return file.size > MAX_INVOICE_BYTES ? "invoice_too_large" : file;
  if (!file.type.startsWith("image/")) return "invoice_type";
  if (file.size > MAX_SOURCE_IMAGE_BYTES) return "invoice_too_large";
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    // A format this browser can't decode, such as HEIC outside Safari.
    return "invoice_type";
  }
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return "invoice_type";
  ctx.fillStyle = "#fff"; // transparent screenshots read better on white
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.85));
  if (!blob) return "invoice_type";
  if (blob.size > MAX_INVOICE_BYTES) return "invoice_too_large";
  return new File([blob], "invoice.jpg", { type: "image/jpeg" });
}

/**
 * "Upload invoice" for the buy and sell dialog: sends a broker confirmation
 * to be read and hands back what was read. It fills nothing itself.
 */
export function InvoiceUpload({
  lookupInstrument,
  onRead,
}: {
  /** Also look up the instrument, when the dialog doesn't have one yet. */
  lookupInstrument: boolean;
  onRead: (result: InvoiceResult, fileName: string) => void;
}) {
  const t = useTranslations("investments.ui.trade.invoice");
  const errorText = useErrorText();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [isPending, startTransition] = useTransition();

  function read(file: File | undefined) {
    if (!file || isPending) return;
    setError(null);
    startTransition(async () => {
      const prepared = await prepareFile(file);
      if (typeof prepared === "string") {
        setError(prepared);
        return;
      }
      const form = new FormData();
      form.set("file", prepared);
      if (lookupInstrument) form.set("lookup", "1");
      const res = await readInvoiceAction(form);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      onRead(res.data, file.name);
    });
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    read(e.dataTransfer.files[0]);
  }

  return (
    <div className="grid gap-2">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a drop target; the button inside is the accessible control. */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={cn(
          "flex flex-col gap-3 rounded-xl border border-dashed px-3 py-2.5 sm:flex-row sm:items-center",
          dragging
            ? "border-[color:var(--brand-primary)] bg-[color:var(--brand-primary-soft)]"
            : "border-[color:var(--border-default)]",
        )}
      >
        <div className="flex min-w-0 flex-1 items-start gap-2.5">
          <FileText className="mt-0.5 h-4 w-4 shrink-0 text-[color:var(--text-tertiary)]" />
          <div className="min-w-0">
            <div className="text-[13px] font-medium">{dragging ? t("drop") : t("title")}</div>
            <p className="text-[12px] leading-snug text-[color:var(--text-tertiary)]">
              {t("hint")}
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="shrink-0"
          disabled={isPending}
          onClick={() => input.current?.click()}
        >
          {isPending ? <Loader2 className="animate-spin" /> : <Upload />}
          {isPending ? t("reading") : t("upload")}
        </Button>
        <input
          ref={input}
          type="file"
          accept="application/pdf,image/*"
          className="hidden"
          aria-label={t("upload")}
          onChange={(e) => {
            read(e.target.files?.[0]);
            e.target.value = ""; // the same file can be picked again
          }}
        />
      </div>
      <FormError message={error ? errorText(error) : null} />
    </div>
  );
}

/** Marks a field the invoice filled, until the person edits it. */
export function AiBadge() {
  const t = useTranslations("investments.ui.trade.invoice");
  return (
    <span
      title={t("aiFilled")}
      className="inline-flex items-center gap-0.5 rounded-full bg-[color:var(--brand-primary-soft)] px-1.5 py-px text-[10.5px] font-semibold text-[color:var(--brand-primary)]"
    >
      <Sparkles className="h-3 w-3" aria-hidden />
      {t("aiBadge")}
      <span className="sr-only">: {t("aiFilled")}</span>
    </span>
  );
}

/** What the invoice filled, what it couldn't read, and what to check. */
export function InvoiceSummary({
  fileName,
  prefill,
  hide,
  intlLocale,
}: {
  fileName: string;
  prefill: InvoicePrefill;
  /** Warnings that no longer apply, such as "pick the instrument" once picked. */
  hide?: ReadonlySet<string>;
  intlLocale: string;
}) {
  const t = useTranslations("investments.ui.trade.invoice");
  const warnings = prefill.warnings.filter((w) => !hide?.has(w.code));
  const fieldName = (f: InvoiceField) => t(`fields.${f}`);
  let unread = "";
  if (prefill.missing.length > 0) {
    const names = prefill.missing.map(fieldName);
    try {
      unread = new Intl.ListFormat(intlLocale, { type: "conjunction" }).format(names);
    } catch {
      unread = names.join(", ");
    }
  }
  return (
    <Notice
      tone={warnings.length > 0 || unread ? "warning" : "info"}
      icon={<Sparkles className="text-[color:var(--brand-primary)]" />}
    >
      <p className="font-medium">{t("filledFrom", { file: fileName })}</p>
      <p className="text-[12.5px] text-[color:var(--text-secondary)]">{t("check")}</p>
      {unread ? <p className="mt-1.5 text-[12.5px]">{t("unread", { fields: unread })}</p> : null}
      {warnings.length > 0 ? (
        <ul className="mt-1.5 list-disc space-y-0.5 pl-4 text-[12.5px]">
          {warnings.map((w) => (
            <li key={w.code}>{t(`warnings.${w.code}`, w.values ?? {})}</li>
          ))}
        </ul>
      ) : null}
    </Notice>
  );
}
