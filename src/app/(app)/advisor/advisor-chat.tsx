"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import {
  ArrowLeftRight,
  Cloud,
  Landmark,
  MessageCirclePlus,
  MessagesSquare,
  PieChart,
  Repeat,
  Send,
  Sparkles,
  Square,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  type MouseEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import { ChatChart, ChatChartSkeleton } from "@/components/advisor/chat-chart";
import { ChatMessageContent, chatBubbleClass } from "@/components/advisor/chat-message";
import { useToast } from "@/components/toaster";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/icon-button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import {
  deleteConversationAction,
  grantCloudLlmConsentAction,
  type ProviderState,
} from "@/lib/advisor/actions";
import type { ChatChartPayload, ChatPart } from "@/lib/advisor/chart-spec";
import type { ConversationSummary } from "@/lib/advisor/conversations";
import type { ChatContextSnapshot } from "@/lib/advisor/digest";
import { intlLocaleFor } from "@/lib/i18n/intl";
import { cn } from "@/lib/utils";
import { adoptConversation, initialChatSlot, nextChatSlot, resetChatSlot } from "./chat-slot";
import { clearSentDraft, draftKey, draftStorage, readDraft, saveDraft } from "./draft";

type Segment =
  | { type: "text"; key: string; text: string }
  | { type: "chart"; key: string; chart: ChatChartPayload | null };

/**
 * A message as it is drawn: runs of text as one bubble each, and every chart
 * the coach showed (null while it loads) where it showed it. A chart that
 * failed, or past the turn's limit, draws nothing. `live`: this message's
 * stream is still running. A chart still waiting when it stopped (Stop, an
 * error) will never come, so it draws nothing either.
 */
function segmentsOf(m: UIMessage, live: boolean): Segment[] {
  const out: Segment[] = [];
  m.parts.forEach((p, i) => {
    if (p.type === "text") {
      const last = out[out.length - 1];
      if (last?.type === "text") last.text += p.text;
      else out.push({ type: "text", key: `t${i}`, text: p.text });
    } else if (p.type === "tool-show_chart" && "state" in p) {
      if (p.state === "output-available") {
        const chart = p.output as ChatChartPayload;
        if (!chart.refused) out.push({ type: "chart", key: `c${i}`, chart });
      } else if (live && (p.state === "input-streaming" || p.state === "input-available")) {
        out.push({ type: "chart", key: `c${i}`, chart: null });
      }
    }
  });
  return out.filter((s) => s.type === "chart" || s.text.trim() !== "");
}

interface Labels {
  empty: string;
  placeholder: string;
  send: string;
  sending: string;
  stop: string;
  newChat: string;
  deleteChat: string;
  confirmDelete: string;
  consentTitle: string;
  consentBody: string;
  consentAccept: string;
  consentCancel: string;
  errorRequest: string;
  errorGuest: string;
  /** Chat-redesign only — wrapped from advisor.chat.* keys. */
  contextOn: string;
  tryAsking: string;
  /** Who gets the chat with a cloud model; true whichever model is chosen. */
  whoReceives: string;
  online: string;
  coachName: string;
  conversationsHeading: string;
}

interface Props {
  locale: "es" | "en";
  conversations: ConversationSummary[];
  activeConversationId: number | null;
  initialMessages: { id: string; role: "system" | "user" | "assistant"; parts: ChatPart[] }[];
  providerState: ProviderState;
  /** Guests can't chat (the route answers 403 `guestReadOnly`), so they never see the consent dialog. */
  isGuest: boolean;
  labels: Labels;
  context: ChatContextSnapshot;
  /** Localized "try asking" suggestion strings. */
  suggestions: string[];
  /**
   * Whose unsent question this tab keeps (`@/lib/advisor/draft-owner`); null
   * when nothing is kept (a guest, OAuth mode).
   */
  draftOwner: string | null;
}

interface ViewProps extends Props {
  /** `useChat` id of this mount, from its slot. */
  chatId: string;
  /**
   * Called when the first reply names the conversation it created. False when
   * this mount was already replaced, so the reply must not touch the URL.
   */
  onConversationCreated: (chatId: string, id: number) => boolean;
  /** Starts an empty mount right away, before the page catches up. */
  onNewConversation: () => void;
}

/**
 * Remounts the chat per conversation (see `chat-slot.ts`), except when the
 * page only catches up with the conversation the chat's first reply created:
 * a remount then would drop a follow-up the user is already typing.
 */
export function AdvisorChat(props: Props) {
  const [slot, setSlot] = useState(() => initialChatSlot(props.activeConversationId));
  const current = nextChatSlot(slot, props.activeConversationId);
  if (current !== slot) setSlot(current);
  // The mounted view's key, read by replies that arrive after a reset. Set
  // after each commit, not while rendering: a discarded render must not leave
  // a key that never mounted.
  const keyRef = useRef(current.key);
  useLayoutEffect(() => {
    keyRef.current = current.key;
  });
  const onConversationCreated = useCallback((chatId: string, id: number) => {
    if (chatId !== keyRef.current) return false;
    setSlot((s) => adoptConversation(s, chatId, id));
    return true;
  }, []);
  const pageActiveId = props.activeConversationId;
  const onNewConversation = useCallback(() => {
    // With an active conversation the navigation to `c=new` remounts.
    if (pageActiveId != null) return;
    // No mount owns replies until the reset commits.
    keyRef.current = "";
    setSlot((s) => resetChatSlot(s, pageActiveId));
  }, [pageActiveId]);
  return (
    <AdvisorChatView
      key={current.key}
      {...props}
      chatId={current.key}
      onConversationCreated={onConversationCreated}
      onNewConversation={onNewConversation}
    />
  );
}

function AdvisorChatView(props: ViewProps) {
  const tChat = useTranslations("advisor.chat");
  const intlLocale = intlLocaleFor(props.locale);
  const tCommon = useTranslations("common");
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();
  const [conversationId, setConversationId] = useState<number | null>(props.activeConversationId);
  const [showConsent, setShowConsent] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [granting, setGranting] = useState(false);
  // Set once the grant succeeds, so the next send doesn't reopen the dialog
  // while `router.refresh()` is still bringing in the new `providerState`.
  const [consentGranted, setConsentGranted] = useState(false);
  const consentNeeded = props.providerState.consentNeeded && !consentGranted;
  // What to send once the user accepts: a question typed before the dialog
  // opened, or a resend of the user turn the route bounced with 403.
  const pendingRef = useRef<{ kind: "text"; text: string } | { kind: "resend" } | null>(null);
  // Error code from the last 403, read by `onError` to pick the message.
  const lastErrorCodeRef = useRef<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingDelete, startDelete] = useTransition();
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // v5 removed `onResponse`, so the two things we read off the raw response —
  // the 403 consent signal and the `X-Conversation-Id` header for a brand-new
  // conversation — are picked up by wrapping the transport's fetch instead.
  // `conversationIdRef` keeps the wrapper reading the *current* id without
  // rebuilding the transport (and tearing down the stream) on every change.
  const conversationIdRef = useRef(conversationId);
  conversationIdRef.current = conversationId;
  // The unsent question, kept for this person until the server has it (see
  // `./draft.ts`).
  const currentDraftKey = draftKey(props.draftOwner, conversationId);
  const draftKeyRef = useRef(currentDraftKey);
  draftKeyRef.current = currentDraftKey;
  /** The question on its way to the server, to forget once it arrived. */
  const sentRef = useRef<string | null>(null);
  const onCreatedRef = useRef(props.onConversationCreated);
  onCreatedRef.current = props.onConversationCreated;
  // Fixed per mount (it is this view's key), so the transport isn't rebuilt.
  const chatId = props.chatId;

  const transport = useMemo(
    () =>
      new DefaultChatTransport<UIMessage>({
        api: "/api/advisor/chat",
        body: () => ({ conversationId: conversationIdRef.current }),
        fetch: async (input, init) => {
          const response = await fetch(input as RequestInfo, init);
          lastErrorCodeRef.current = null;
          if (response.ok) forgetSentDraft(sentRef, draftKeyRef.current);
          if (response.status === 403) {
            // 403 also covers guests and CSRF rejections; only a missing
            // consent should open the dialog.
            const body = (await response
              .clone()
              .json()
              .catch(() => null)) as { error?: string } | null;
            lastErrorCodeRef.current = body?.error ?? "forbidden";
            if (body?.error === "cloudConsentRequired") {
              pendingRef.current = { kind: "resend" };
              setShowConsent(true);
            }
            return response;
          }
          const newId = response.headers.get("X-Conversation-Id");
          if (newId && conversationIdRef.current == null) {
            const n = Number(newId);
            if (Number.isFinite(n) && onCreatedRef.current(chatId, n)) {
              setConversationId(n);
              const url = new URL(window.location.href);
              url.searchParams.set("c", String(n));
              url.searchParams.set("tab", "chat");
              window.history.replaceState({}, "", url.toString());
            }
          }
          return response;
        },
      }),
    [chatId],
  );

  const chat = useChat({
    // From the slot, not from `conversationId`: that changes when the first
    // reply names the new conversation, and a new id would reset the hook
    // mid-stream. `AdvisorChat` remounts this view for another conversation.
    id: chatId,
    transport,
    // v5 renamed `initialMessages` to `messages` and moved message text into a
    // typed `parts` array.
    messages: props.initialMessages
      .filter((m) => m.role !== "system")
      .map((m) => ({
        id: m.id,
        role: m.role as "user" | "assistant",
        // A stored chart becomes the tool part a live reply would have had.
        parts: m.parts.map((p, i) =>
          p.type === "text"
            ? { type: "text" as const, text: p.text }
            : {
                type: "tool-show_chart" as const,
                toolCallId: `${m.id}-${i}`,
                state: "output-available" as const,
                input: p.chart.spec,
                output: p.chart,
              },
        ),
      })),
    onError() {
      const code = lastErrorCodeRef.current;
      // The consent dialog is already explaining what happened.
      if (code === "cloudConsentRequired") return;
      setErrorMsg(code === "guestReadOnly" ? props.labels.errorGuest : props.labels.errorRequest);
    },
    onFinish() {
      // Also after a failed reply: the page must learn the conversation the
      // reply created, or "New conversation" (`c=new`) wouldn't change it and
      // the next question would go to that conversation. Catching up with it
      // doesn't remount this view (see `chat-slot.ts`), so the error stays.
      router.refresh();
    },
  });

  // `input` / `handleInputChange` / `handleSubmit` were dropped from the hook
  // in v5 — the composer owns its own state now.
  const [input, setInput] = useState("");
  const inputRef = useRef(input);
  inputRef.current = input;
  function editInput(text: string) {
    setInput(text);
    saveDraft(draftStorage(), draftKeyRef.current, text);
  }
  // Bring back this person's unsent question for this conversation. When the
  // conversation this mount started gets its id, the draft moves with it.
  const lastDraftKey = useRef<string | null>(null);
  useEffect(() => {
    const storage = draftStorage();
    const previous = lastDraftKey.current;
    lastDraftKey.current = currentDraftKey;
    if (previous !== null && previous !== currentDraftKey) {
      // What the composer holds, or else a question that never reached the
      // server (it failed before the one that created the conversation).
      saveDraft(storage, currentDraftKey, inputRef.current || readDraft(storage, previous));
      saveDraft(storage, previous, "");
      return;
    }
    const saved = readDraft(storage, currentDraftKey);
    if (saved) setInput((typed) => typed || saved);
  }, [currentDraftKey]);
  const isStreaming = chat.status === "submitted" || chat.status === "streaming";

  // biome-ignore lint/correctness/useExhaustiveDependencies: re-run on new message.
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chat.messages.length]);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text) return;
    setInput("");
    send(text);
  }

  function send(text: string) {
    setErrorMsg(null);
    if (props.isGuest) {
      setErrorMsg(props.labels.errorGuest);
      return;
    }
    if (consentNeeded) {
      // Kept as the draft too, in case this tab reloads before an answer.
      pendingRef.current = { kind: "text", text };
      setShowConsent(true);
      return;
    }
    sentRef.current = text;
    chat.sendMessage({ text });
  }

  function cancelConsent() {
    const pending = pendingRef.current;
    pendingRef.current = null;
    setShowConsent(false);
    // Give the typed question back instead of dropping it.
    if (pending?.kind === "text") setInput(pending.text);
  }

  async function handleConsent() {
    if (granting) return;
    setGranting(true);
    let res: Awaited<ReturnType<typeof grantCloudLlmConsentAction>>;
    try {
      // The grant is for the model this dialog names, and only that one.
      const { provider, model } = props.providerState;
      res = await grantCloudLlmConsentAction({ provider, model });
    } catch {
      res = { ok: false, error: "network" };
    } finally {
      setGranting(false);
    }
    const pending = pendingRef.current;
    pendingRef.current = null;
    setShowConsent(false);
    if (!res.ok) {
      if (pending?.kind === "text") setInput(pending.text);
      setErrorMsg(
        res.error === "guestReadOnly" ? props.labels.errorGuest : props.labels.errorRequest,
      );
      // Another model by now: the next send asks about that one.
      if (res.error === "providerChanged") router.refresh();
      return;
    }
    setConsentGranted(true);
    setErrorMsg(null);
    if (pending?.kind === "text") {
      sentRef.current = pending.text;
      chat.sendMessage({ text: pending.text });
    }
    // The bounced user turn is still the last message; resend it as-is.
    else if (pending?.kind === "resend") chat.regenerate();
    router.refresh();
  }

  async function handleDelete(id: number) {
    const ok = await confirm({
      title: props.labels.deleteChat,
      description: props.labels.confirmDelete,
      confirmLabel: tCommon("delete"),
      cancelLabel: tCommon("cancel"),
      danger: true,
    });
    if (!ok) return;
    startDelete(async () => {
      await deleteConversationAction(id);
      if (id === conversationId) {
        setConversationId(null);
        const url = new URL(window.location.href);
        // `c=new`, not no `c`: the page would otherwise open the latest
        // conversation and the chat would remount on it.
        url.searchParams.set("c", "new");
        window.history.replaceState({}, "", url.toString());
        chat.setMessages([]);
      }
      toast.success({ title: tCommon("success") });
      router.refresh();
    });
  }

  const ctx = props.context;
  const contextRows: { Icon: typeof Landmark; label: string }[] = [
    { Icon: Landmark, label: tChat("contextAccounts", { count: ctx.accountCount }) },
    { Icon: ArrowLeftRight, label: tChat("contextTransactions", { count: ctx.txCount }) },
    { Icon: PieChart, label: tChat("contextBudgets", { count: ctx.budgetCount }) },
    { Icon: Repeat, label: tChat("contextSubs", { count: ctx.subscriptionCount }) },
  ];

  // The same panel twice: a column from lg, a sheet below it.
  const sidebar = (
    <ChatSidebar
      labels={props.labels}
      contextRows={contextRows}
      suggestions={props.suggestions}
      conversations={props.conversations}
      activeId={conversationId}
      busy={isStreaming}
      deleting={pendingDelete}
      onAsk={(s) => {
        setPanelOpen(false);
        send(s);
      }}
      onDelete={handleDelete}
      onNavigate={() => setPanelOpen(false)}
      onNewChat={(e) => {
        setPanelOpen(false);
        // A new tab or window leaves this chat as it is.
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        props.onNewConversation();
      }}
    />
  );

  return (
    // Leaves room for the page header above and, on phones, the tab bar below.
    <div className="grid h-[calc(100dvh-14rem-var(--chrome-bottom))] min-h-[24rem] gap-4 lg:grid-cols-[272px_1fr]">
      <aside className="glass hidden flex-col overflow-y-auto rounded-card p-4 lg:flex">
        {sidebar}
      </aside>

      <section className="glass flex min-h-0 flex-col overflow-hidden rounded-card">
        <header className="flex items-center gap-2.5 border-b border-stroke px-4 py-3 md:px-5">
          <CoachAvatar />
          <div className="min-w-0 flex-1">
            <div className="text-callout font-semibold text-ink-1">{props.labels.coachName}</div>
            <div className="flex items-center gap-1.5 text-caption text-ink-3">
              <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-gain" />
              {props.labels.online}
            </div>
          </div>
          <Sheet open={panelOpen} onOpenChange={setPanelOpen}>
            <SheetTrigger asChild>
              <Button variant="glass" size="sm" className="lg:hidden">
                <MessagesSquare className="h-4 w-4" />
                {props.labels.conversationsHeading}
              </Button>
            </SheetTrigger>
            <SheetContent side="bottom" className="overflow-y-auto px-5 pt-6">
              <SheetTitle className="sr-only">{props.labels.conversationsHeading}</SheetTitle>
              {sidebar}
            </SheetContent>
          </Sheet>
        </header>

        <div className="flex-1 space-y-3 overflow-y-auto px-4 py-5 md:px-5" aria-live="polite">
          {chat.messages.length === 0 ? (
            <div className="flex h-full items-center justify-center text-center">
              <p className="max-w-sm text-subhead text-ink-2">{props.labels.empty}</p>
            </div>
          ) : (
            chat.messages.map((m, i) => {
              const live = isStreaming && i === chat.messages.length - 1;
              const segments = segmentsOf(m, live);
              if (segments.length === 0) return null;
              return (
                <div
                  key={m.id}
                  className={cn(
                    "flex gap-2.5",
                    m.role === "user" ? "justify-end" : "justify-start",
                  )}
                >
                  {m.role !== "user" ? <CoachAvatar small /> : null}
                  <div
                    className={cn(
                      "flex min-w-0 flex-1 flex-col gap-2",
                      m.role === "user" ? "items-end" : "items-start",
                    )}
                  >
                    {segments.map((s) =>
                      s.type === "text" ? (
                        <div key={s.key} className={chatBubbleClass(m.role)}>
                          <ChatMessageContent content={s.text} role={m.role} />
                        </div>
                      ) : s.chart ? (
                        <ChatChart key={s.key} chart={s.chart} intlLocale={intlLocale} />
                      ) : (
                        <ChatChartSkeleton key={s.key} label={tChat("charts.loading")} />
                      ),
                    )}
                  </div>
                </div>
              );
            })
          )}
          {isStreaming && chat.messages[chat.messages.length - 1]?.role === "user" ? (
            <div className="flex gap-2.5">
              <CoachAvatar small />
              <div className="rounded-card rounded-bl-sm bg-nest px-4 py-3">
                <div className="flex gap-1" role="status" aria-label={props.labels.sending}>
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-ink-3 [animation-delay:0ms]" />
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-ink-3 [animation-delay:150ms]" />
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-ink-3 [animation-delay:300ms]" />
                </div>
              </div>
            </div>
          ) : null}
          {errorMsg ? (
            <div
              role="alert"
              className="rounded-control bg-loss-soft px-3 py-2 text-subhead text-loss"
            >
              {errorMsg}
            </div>
          ) : null}
          <div ref={messagesEndRef} />
        </div>

        <form onSubmit={handleSubmit} className="flex items-end gap-2 border-t border-stroke p-3">
          <textarea
            value={input}
            onChange={(e) => editInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (input.trim()) {
                  handleSubmit(e as unknown as React.FormEvent);
                }
              }
            }}
            placeholder={props.labels.placeholder}
            aria-label={props.labels.placeholder}
            rows={2}
            className="flex-1 resize-none rounded-control border border-stroke bg-nest px-3.5 py-2.5 text-base text-ink-1 placeholder:text-ink-3 focus-visible:border-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 disabled:opacity-50 md:text-callout"
            disabled={isStreaming}
          />
          {isStreaming ? (
            <Button
              type="button"
              variant="glass"
              size="icon"
              onClick={() => chat.stop()}
              aria-label={props.labels.stop}
            >
              <Square className="h-4 w-4" />
            </Button>
          ) : (
            <Button
              type="submit"
              size="icon"
              disabled={!input.trim()}
              aria-label={props.labels.send}
            >
              <Send className="h-4 w-4" />
            </Button>
          )}
        </form>
      </section>

      <Dialog
        open={showConsent}
        onOpenChange={(open) => {
          if (!open && !granting) cancelConsent();
        }}
      >
        {/* As in Settings: on a short screen it scrolls, so both buttons stay reachable. */}
        <DialogContent hideClose className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{props.labels.consentTitle}</DialogTitle>
            <DialogDescription className="whitespace-pre-line">
              {props.labels.consentBody.replace(
                "{provider}",
                `${props.providerState.provider} (${props.providerState.model})`,
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={cancelConsent} disabled={granting}>
              {props.labels.consentCancel}
            </Button>
            <Button onClick={handleConsent} disabled={granting} aria-busy={granting}>
              {props.labels.consentAccept}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** The coach's round mark, beside its messages and in the chat header. */
function CoachAvatar({ small = false }: { small?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand",
        small ? "mt-0.5 h-7 w-7" : "h-9 w-9",
      )}
    >
      <Sparkles className={small ? "h-3.5 w-3.5" : "h-4 w-4"} strokeWidth={2.25} />
    </span>
  );
}

const sectionLabel = "mb-2 text-micro font-semibold uppercase tracking-[0.08em] text-ink-3";

/** What the coach knows, questions to try and past conversations. */
function ChatSidebar({
  labels,
  contextRows,
  suggestions,
  conversations,
  activeId,
  busy,
  deleting,
  onAsk,
  onDelete,
  onNavigate,
  onNewChat,
}: {
  labels: Labels;
  contextRows: { Icon: typeof Landmark; label: string }[];
  suggestions: string[];
  conversations: ConversationSummary[];
  activeId: number | null;
  busy: boolean;
  deleting: boolean;
  onAsk: (text: string) => void;
  onDelete: (id: number) => void;
  onNavigate: () => void;
  onNewChat: (e: MouseEvent) => void;
}) {
  return (
    <div className="flex min-h-full flex-col">
      <Button asChild variant="glass" className="mb-5 w-full">
        <Link href="/advisor?tab=chat&c=new" onClick={onNewChat}>
          <MessageCirclePlus className="h-4 w-4" />
          {labels.newChat}
        </Link>
      </Button>

      {conversations.length > 0 ? (
        <section className="mb-5">
          <h2 className={sectionLabel}>{labels.conversationsHeading}</h2>
          <ul className="space-y-0.5">
            {conversations.map((c) => {
              const active = c.id === activeId;
              return (
                <li key={c.id} className="group flex items-center gap-1">
                  <Link
                    href={`/advisor?tab=chat&c=${c.id}`}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "min-w-0 flex-1 truncate rounded-chip px-2.5 py-2 text-subhead",
                      active
                        ? "bg-brand-soft font-medium text-brand"
                        : "text-ink-2 hover:bg-chip hover:text-ink-1",
                    )}
                    title={c.title}
                  >
                    {c.title || "(new)"}
                  </Link>
                  <IconButton
                    label={labels.deleteChat}
                    variant="plain"
                    size="sm"
                    onClick={() => onDelete(c.id)}
                    disabled={deleting}
                    className="text-ink-3 hover:text-loss lg:opacity-0 lg:group-focus-within:opacity-100 lg:group-hover:opacity-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </IconButton>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section className="mb-5">
        <h2 className={sectionLabel}>{labels.tryAsking}</h2>
        <ul className="space-y-1.5">
          {suggestions.map((s) => (
            <li key={s}>
              <button
                type="button"
                onClick={() => onAsk(s)}
                disabled={busy}
                className="w-full rounded-control border border-stroke px-3 py-2 text-left text-subhead text-ink-1 transition-colors hover:border-brand/40 hover:bg-brand-soft disabled:opacity-50"
              >
                {s}
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2 className={sectionLabel}>{labels.contextOn}</h2>
        <ul className="space-y-1">
          {contextRows.map((r) => (
            <li
              key={r.label}
              className="flex items-center gap-2.5 rounded-chip bg-nest px-2.5 py-2 text-subhead text-ink-2"
            >
              <r.Icon aria-hidden className="h-3.5 w-3.5 text-ink-3" />
              <span className="truncate">{r.label}</span>
            </li>
          ))}
        </ul>
      </section>

      <p className="mt-auto flex items-start gap-1.5 pt-5 text-caption text-ink-3">
        <Cloud aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        {labels.whoReceives}
      </p>
    </div>
  );
}

/** The server stored the question with the conversation: it is no longer a draft. */
function forgetSentDraft(sent: { current: string | null }, key: string | null) {
  if (sent.current === null) return;
  clearSentDraft(draftStorage(), key, sent.current);
  sent.current = null;
}
