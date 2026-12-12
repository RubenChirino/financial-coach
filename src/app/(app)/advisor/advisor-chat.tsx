"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import {
  ArrowLeftRight,
  Landmark,
  MessageCirclePlus,
  PieChart,
  Repeat,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import { ChatMessageContent, chatBubbleClass } from "@/components/advisor/chat-message";
import { useToast } from "@/components/toaster";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import {
  deleteConversationAction,
  grantCloudLlmConsentAction,
  type ProviderState,
} from "@/lib/advisor/actions";
import type { ConversationSummary } from "@/lib/advisor/conversations";
import type { ChatContextSnapshot } from "@/lib/advisor/digest";
import { cn } from "@/lib/utils";
import { adoptConversation, initialChatSlot, nextChatSlot, resetChatSlot } from "./chat-slot";

/** Concatenate the text parts of a v5 `UIMessage` back into a plain string. */
function messageText(m: UIMessage): string {
  return m.parts
    .filter((p): p is { type: "text"; text: string } => p.type === "text")
    .map((p) => p.text)
    .join("");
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
  encrypted: string;
  online: string;
  coachName: string;
  conversationsHeading: string;
}

interface Props {
  locale: "es" | "en";
  conversations: ConversationSummary[];
  activeConversationId: number | null;
  initialMessages: { id: string; role: "system" | "user" | "assistant"; content: string }[];
  providerState: ProviderState;
  /** Guests can't chat (the route answers 403 `guestReadOnly`), so they never see the consent dialog. */
  isGuest: boolean;
  labels: Labels;
  context: ChatContextSnapshot;
  /** Localized "try asking" suggestion strings. */
  suggestions: string[];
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
 * page only catches up with the conversation the chat's first reply created.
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
  const tCommon = useTranslations("common");
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();
  const [conversationId, setConversationId] = useState<number | null>(props.activeConversationId);
  const [showConsent, setShowConsent] = useState(false);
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
    id: props.chatId,
    transport,
    // v5 renamed `initialMessages` to `messages` and moved message text into a
    // typed `parts` array.
    messages: props.initialMessages
      .filter((m) => m.role !== "system")
      .map((m) => ({
        id: m.id,
        role: m.role as "user" | "assistant",
        parts: [{ type: "text" as const, text: m.content }],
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
      pendingRef.current = { kind: "text", text };
      setShowConsent(true);
      return;
    }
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
      res = await grantCloudLlmConsentAction();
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
      return;
    }
    setConsentGranted(true);
    setErrorMsg(null);
    if (pending?.kind === "text") chat.sendMessage({ text: pending.text });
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

  return (
    <div className="grid gap-4 lg:grid-cols-[260px_1fr] h-[calc(100dvh-14rem)]">
      {/* Left: context panel + conversations */}
      <aside className="coin-card flex flex-col p-4 overflow-y-auto">
        <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[color:var(--text-tertiary)] mb-2.5">
          {props.labels.contextOn}
        </div>
        <ul className="space-y-1.5">
          {contextRows.map((r) => (
            <li
              key={r.label}
              className="flex items-center gap-2.5 rounded-lg bg-[color:var(--surface-app)] px-2.5 py-2 text-[12.5px] font-medium"
            >
              <r.Icon className="h-3.5 w-3.5 text-[color:var(--text-secondary)]" />
              <span className="truncate">{r.label}</span>
            </li>
          ))}
        </ul>

        <div className="mt-5 mb-2.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[color:var(--text-tertiary)]">
          {props.labels.tryAsking}
        </div>
        <ul className="space-y-1.5">
          {props.suggestions.map((s) => (
            <li key={s}>
              <button
                type="button"
                onClick={() => send(s)}
                disabled={isStreaming}
                className="w-full rounded-lg border border-[color:var(--border-default)] px-3 py-2 text-left text-[12.5px] text-[color:var(--text-primary)] transition-colors hover:border-[color:var(--brand-primary-border)] hover:bg-[color:var(--brand-primary-soft)] disabled:opacity-50"
              >
                {s}
              </button>
            </li>
          ))}
        </ul>

        {props.conversations.length > 0 ? (
          <>
            <div className="mt-5 mb-2.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[color:var(--text-tertiary)]">
              {props.labels.conversationsHeading}
            </div>
            <ul className="space-y-1">
              {props.conversations.map((c) => {
                const active = c.id === conversationId;
                return (
                  <li key={c.id} className="group flex items-center gap-1">
                    <Link
                      href={`/advisor?tab=chat&c=${c.id}`}
                      className={cn(
                        "flex-1 truncate rounded-md px-2.5 py-1.5 text-[12.5px]",
                        active
                          ? "bg-[color:var(--brand-primary-soft)] text-[color:var(--brand-primary)] font-medium"
                          : "text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-app)]",
                      )}
                      title={c.title}
                    >
                      {c.title || "(new)"}
                    </Link>
                    <button
                      type="button"
                      onClick={() => handleDelete(c.id)}
                      disabled={pendingDelete}
                      aria-label={props.labels.deleteChat}
                      className="opacity-0 group-hover:opacity-100 text-[color:var(--text-tertiary)] hover:text-rose-500 px-1 transition-opacity"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        ) : null}

        <Link
          href="/advisor?tab=chat&c=new"
          onClick={(e) => {
            // A new tab or window leaves this chat as it is.
            if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
            props.onNewConversation();
          }}
          className="mt-5 inline-flex items-center justify-center gap-1.5 rounded-lg border border-[color:var(--border-default)] px-3 py-2 text-[12.5px] font-medium text-[color:var(--text-primary)] hover:bg-[color:var(--surface-app)]"
        >
          <MessageCirclePlus className="h-3.5 w-3.5" />
          {props.labels.newChat}
        </Link>

        <div className="mt-auto pt-4 flex items-center gap-1.5 text-[11px] text-[color:var(--text-tertiary)]">
          <ShieldCheck className="h-3 w-3" />
          {props.labels.encrypted}
        </div>
      </aside>

      {/* Right: chat surface */}
      <section className="coin-card flex flex-col overflow-hidden">
        {/* Header */}
        <header className="flex items-center gap-2.5 border-b border-[color:var(--border-default)] px-5 py-3.5">
          <div
            className="flex h-9 w-9 items-center justify-center rounded-full text-white"
            style={{ background: "linear-gradient(135deg, #5389FF, #FFD1DC)" }}
          >
            <Sparkles className="h-4 w-4" strokeWidth={2.5} />
          </div>
          <div>
            <div className="text-[14px] font-semibold">{props.labels.coachName}</div>
            <div className="flex items-center gap-1.5 text-[11px] text-[color:var(--text-tertiary)]">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              {props.labels.online}
            </div>
          </div>
        </header>

        {/* Stream */}
        <div className="flex-1 space-y-3 overflow-y-auto px-5 py-5">
          {chat.messages.length === 0 ? (
            <div className="flex h-full items-center justify-center text-center">
              <p className="max-w-sm text-[13px] text-[color:var(--text-secondary)]">
                {props.labels.empty}
              </p>
            </div>
          ) : (
            chat.messages.map((m) => (
              <div
                key={m.id}
                className={cn("flex gap-2.5", m.role === "user" ? "justify-end" : "justify-start")}
              >
                {m.role !== "user" ? (
                  <div
                    className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-white"
                    style={{ background: "linear-gradient(135deg, #5389FF, #FFD1DC)" }}
                    aria-hidden
                  >
                    <Sparkles className="h-3.5 w-3.5" strokeWidth={2.5} />
                  </div>
                ) : null}
                <div className={chatBubbleClass(m.role)}>
                  <ChatMessageContent content={messageText(m)} role={m.role} />
                </div>
              </div>
            ))
          )}
          {isStreaming && chat.messages[chat.messages.length - 1]?.role === "user" ? (
            <div className="flex gap-2.5">
              <div
                className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-white"
                style={{ background: "linear-gradient(135deg, #5389FF, #FFD1DC)" }}
                aria-hidden
              >
                <Sparkles className="h-3.5 w-3.5" strokeWidth={2.5} />
              </div>
              <div className="rounded-2xl rounded-bl-sm bg-[color:var(--surface-app)] px-4 py-2.5">
                <div className="flex gap-1" role="status" aria-label="typing">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[color:var(--text-tertiary)] [animation-delay:0ms]" />
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[color:var(--text-tertiary)] [animation-delay:150ms]" />
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[color:var(--text-tertiary)] [animation-delay:300ms]" />
                </div>
              </div>
            </div>
          ) : null}
          {errorMsg ? (
            <div className="rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-[12px] text-rose-700 dark:bg-rose-950 dark:border-rose-800 dark:text-rose-300">
              {errorMsg}
            </div>
          ) : null}
          <div ref={messagesEndRef} />
        </div>

        {/* Input */}
        <form
          onSubmit={handleSubmit}
          className="flex items-end gap-2 border-t border-[color:var(--border-default)] p-3"
        >
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                if (input.trim()) {
                  handleSubmit(e as unknown as React.FormEvent);
                }
              }
            }}
            placeholder={props.labels.placeholder}
            rows={2}
            className="flex-1 resize-none rounded-lg border border-[color:var(--border-default)] bg-[color:var(--surface-app)] px-3 py-2 text-[13.5px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--brand-primary)]"
            disabled={isStreaming}
          />
          {isStreaming ? (
            <Button
              type="button"
              variant="outline"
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

      {showConsent ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur">
          <div className="mx-4 w-full max-w-md coin-card p-6 shadow-lg">
            <h2 className="text-lg font-semibold">{props.labels.consentTitle}</h2>
            <p className="mt-2 whitespace-pre-line text-sm text-[color:var(--text-secondary)]">
              {props.labels.consentBody.replace(
                "{provider}",
                `${props.providerState.provider} (${props.providerState.model})`,
              )}
            </p>
            <div className="mt-6 flex justify-end gap-2">
              <Button variant="ghost" onClick={cancelConsent} disabled={granting}>
                {props.labels.consentCancel}
              </Button>
              <Button onClick={handleConsent} disabled={granting} aria-busy={granting}>
                {props.labels.consentAccept}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
