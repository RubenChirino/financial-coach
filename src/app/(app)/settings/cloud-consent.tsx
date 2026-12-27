"use client";

import { CheckCircle2, Cloud, Laptop } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { grantCloudLlmConsentAction, revokeCloudLlmConsentAction } from "@/lib/advisor/actions";

export interface CloudConsentProps {
  /** Where the permission stands for the saved model (see `cloudConsentState`). */
  kind: "local" | "allowed" | "needed";
  /** The saved model's provider and model, as the grant must name them. */
  provider: string;
  model: string;
  /** Guests can look but not change anything. */
  readOnly?: boolean;
  labels: {
    heading: string;
    /** The sentence for `kind`, already filled in on the server. */
    status: string;
    allow: string;
    /** Opens the same list once it is allowed, under its own title. */
    details: string;
    detailsTitle: string;
    revoke: string;
    errorChanged: string;
    errorGuest: string;
    errorRequest: string;
    /** What the grant lets every feature send; `{provider}` is filled in here. */
    dialogTitle: string;
    dialogBody: string;
    dialogAccept: string;
    dialogCancel: string;
  };
}

/** The disclosure is long: on a short screen it scrolls, so its buttons stay reachable. */
const scrollable = "max-h-[calc(100dvh-2rem)] overflow-y-auto";

/**
 * The cloud-AI permission for the saved model, in Settings → AI provider:
 * shows whether it is allowed, and allows it (after listing what each feature
 * sends) or revokes it. Once allowed, the same list can still be opened. A
 * local model needs none, which is all it says then.
 */
export function CloudConsent({ kind, provider, model, readOnly, labels }: CloudConsentProps) {
  const router = useRouter();
  const tA11y = useTranslations("common.a11y");
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function explain(code: string | undefined) {
    if (code === "providerChanged") return labels.errorChanged;
    if (code === "guestReadOnly") return labels.errorGuest;
    return labels.errorRequest;
  }

  function run(action: () => ReturnType<typeof revokeCloudLlmConsentAction>) {
    setError(null);
    startTransition(async () => {
      let res: Awaited<ReturnType<typeof revokeCloudLlmConsentAction>>;
      try {
        res = await action();
      } catch {
        res = { ok: false, error: "network" };
      }
      setOpen(false);
      if (!res.ok) setError(explain(res.error));
      // Also after "providerChanged": shows the model that is saved now.
      if (res.ok || res.error === "providerChanged") router.refresh();
    });
  }

  const Icon = kind === "local" ? Laptop : kind === "allowed" ? CheckCircle2 : Cloud;
  // The same list before and after allowing it.
  const whatIsSent = (
    <DialogDescription className="whitespace-pre-line">
      {labels.dialogBody.replaceAll("{provider}", `${provider} (${model})`)}
    </DialogDescription>
  );

  return (
    <section
      aria-labelledby="cloud-consent-heading"
      className="space-y-2 border-t border-stroke pt-4"
      data-consent={kind}
    >
      <h3 id="cloud-consent-heading" className="text-subhead font-medium text-ink-1">
        {labels.heading}
      </h3>
      <p className="flex items-start gap-2 text-subhead text-ink-2">
        <Icon
          aria-hidden
          className={`mt-0.5 size-4 shrink-0 ${kind === "allowed" ? "text-brand" : "text-ink-3"}`}
        />
        <span>{labels.status}</span>
      </p>

      {kind === "needed" ? (
        <Button size="sm" onClick={() => setOpen(true)} disabled={readOnly || isPending}>
          {labels.allow}
        </Button>
      ) : null}
      {kind === "allowed" ? (
        <div className="flex flex-wrap gap-2">
          {/* The list stays readable after allowing it, for guests too: it changes nothing. */}
          <Dialog>
            <DialogTrigger asChild>
              <Button size="sm" variant="outline">
                {labels.details}
              </Button>
            </DialogTrigger>
            <DialogContent hideClose className={scrollable}>
              <DialogHeader>
                <DialogTitle>{labels.detailsTitle}</DialogTitle>
                {whatIsSent}
              </DialogHeader>
              <DialogFooter>
                <DialogClose asChild>
                  <Button variant="outline">{tA11y("close")}</Button>
                </DialogClose>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          <Button
            size="sm"
            variant="outline"
            // Only the consent this page shows: one given since, in another tab,
            // for another model stays.
            onClick={() => run(() => revokeCloudLlmConsentAction({ provider, model }))}
            disabled={readOnly || isPending}
            aria-busy={isPending}
          >
            {labels.revoke}
          </Button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-caption text-loss">
          {error}
        </p>
      ) : null}

      {kind === "needed" ? (
        <Dialog
          open={open}
          onOpenChange={(next) => {
            if (!isPending) setOpen(next);
          }}
        >
          <DialogContent hideClose className={scrollable}>
            <DialogHeader>
              <DialogTitle>{labels.dialogTitle}</DialogTitle>
              {whatIsSent}
            </DialogHeader>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setOpen(false)} disabled={isPending}>
                {labels.dialogCancel}
              </Button>
              <Button
                // The grant is for the model this dialog names, and only that one.
                onClick={() => run(() => grantCloudLlmConsentAction({ provider, model }))}
                disabled={isPending}
                aria-busy={isPending}
              >
                {labels.dialogAccept}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      ) : null}
    </section>
  );
}
