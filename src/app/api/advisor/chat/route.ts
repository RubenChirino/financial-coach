import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { db } from "@/db/client";
import { users } from "@/db/schema";
import { contentFromSteps } from "@/lib/advisor/chart-spec";
import { chartTool } from "@/lib/advisor/chart-tool";
import { buildAdvisorContext } from "@/lib/advisor/context";
import {
  appendMessage,
  getConversationMessages,
  startTurn,
  userOwnsConversation,
} from "@/lib/advisor/conversations";
import { buildSystemPrompt, chatHistory } from "@/lib/advisor/prompt";
import { isRemovedPerson } from "@/lib/auth/removed";
import { getCurrentSession } from "@/lib/auth/session";
import {
  CloudConsentRequired,
  type LlmHandle,
  LlmRateLimited,
  resolveModelForUser,
} from "@/lib/llm/gateway";
import { supportsTools } from "@/lib/llm/provider";
import { guardCsrf } from "@/lib/security/csrf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The v5 client posts `UIMessage`s, whose text lives in a typed `parts` array
 * rather than a `content` string. We only ever need the newest user turn — the
 * rest of the history is re-read from the DB, which is the source of truth.
 */
interface ChatBody {
  conversationId?: number;
  messages: {
    role: "user" | "assistant";
    parts?: { type: string; text?: string }[];
    /** v4 shape. Tolerated so a stale open tab mid-deploy still works. */
    content?: string;
  }[];
}

function textOf(message: ChatBody["messages"][number]): string {
  if (typeof message.content === "string") return message.content;
  return (message.parts ?? [])
    .filter((p) => p.type === "text" && typeof p.text === "string")
    .map((p) => p.text as string)
    .join("");
}

/**
 * Streaming chat endpoint for the financial coach.
 *
 * Flow per request:
 *   1. Auth check via session cookie. No session → 401.
 *   2. The gateway resolves the user's model: a cloud provider without consent
 *      → 403 `cloudConsentRequired` (the UI shows the consent dialog, then
 *      retries); over the chat quota → 429. Both before any body parsing.
 *   3. Build a *fresh* `AdvisorContext` (redacted aggregates) per request. We don't
 *      cache it — the user's data may have changed since the last turn.
 *   4. Persist the user's new message immediately (so refresh-mid-stream still
 *      keeps it). The assistant's reply is persisted in `onFinish` once streaming
 *      completes.
 *   5. Stream the response via the AI SDK's data-stream protocol so the React
 *      `useChat` hook can render tokens as they arrive.
 */
/** Output cap per reply: room for a deep analysis, not for a runaway one. */
const MAX_REPLY_TOKENS = 1500;
/** A chart call, then the reply that talks about it (and a second chart at most). */
const MAX_STEPS = 3;

export async function POST(req: NextRequest): Promise<Response> {
  // CSRF: a cross-site form submission would otherwise rack up paid LLM calls
  // and persist messages under the victim's account.
  const csrf = guardCsrf(req);
  if (csrf) return csrf;

  const session = await getCurrentSession();
  if (!session) return new Response("unauthenticated", { status: 401 });
  // Chat persists conversation rows — not allowed for read-only guests.
  if (session.isGuest) {
    return new Response(JSON.stringify({ error: "guestReadOnly" }), {
      status: 403,
      headers: { "content-type": "application/json" },
    });
  }

  const user = await db.query.users.findFirst({
    columns: { language: true },
    where: eq(users.id, session.userId),
  });
  if (!user) return new Response("user not found", { status: 401 });

  // Consent and the per-user chat quota (gateway policy "chat") are checked
  // before the body is read or anything is persisted.
  let llm: LlmHandle;
  try {
    llm = await resolveModelForUser(session.userId, "chat");
  } catch (err) {
    if (err instanceof CloudConsentRequired) {
      return Response.json({ error: err.code }, { status: 403 });
    }
    if (err instanceof LlmRateLimited) {
      return Response.json(
        { error: err.code },
        { status: 429, headers: { "retry-after": String(Math.ceil(err.retryAfterMs / 1000)) } },
      );
    }
    throw err;
  }

  // Bound the request body before parsing. 256 KB is generous for a chat turn
  // (≈100k chars). A missing Content-Length is rejected rather than defaulted
  // to 0: `fetch` always sets it for the string bodies our client sends, so the
  // only callers without one are hand-rolled chunked uploads — exactly the
  // shape that would otherwise stream an unbounded body straight into
  // `req.json()` and past this check.
  const rawLength = req.headers.get("content-length");
  const contentLength = Number(rawLength);
  if (rawLength == null || !Number.isFinite(contentLength) || contentLength > 256 * 1024) {
    return new Response("payload too large", { status: 413 });
  }
  const body = (await req.json()) as ChatBody;
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return new Response("missing messages", { status: 400 });
  }
  const lastUser = [...body.messages].reverse().find((m) => m.role === "user");
  const lastUserText = lastUser ? textOf(lastUser) : "";
  if (!lastUserText.trim()) {
    return new Response("missing user message", { status: 400 });
  }

  // Resolve the target conversation. A client-supplied id must belong to this
  // user — otherwise an attacker could append to (and read) someone else's
  // conversation. Reject mismatches rather than silently forking.
  if (
    body.conversationId != null &&
    !(await userOwnsConversation(session.userId, body.conversationId))
  ) {
    return new Response("not found", { status: 404 });
  }

  // Persist the inbound user message (and the conversation, when new) before
  // any LLM work, in one batch, so a crash or a cancelled stream loses nothing.
  // The financial snapshot does not depend on it, so both run at once.
  const language = user.language === "en" ? "en" : "es";
  const begin = () =>
    Promise.all([
      (async () => {
        const id = await startTurn(session.userId, body.conversationId ?? null, lastUserText);
        // History from the DB is the source of truth (the client may be out of
        // sync after a refresh).
        return { conversationId: id, persisted: await getConversationMessages(session.userId, id) };
      })(),
      buildAdvisorContext({ monthsBack: 3, userId: session.userId }),
    ]);
  let turn: Awaited<ReturnType<typeof begin>>;
  try {
    turn = await begin();
  } catch (err) {
    // The person was removed, or the conversation deleted (with its person, or
    // in another tab), after the checks above: nothing was saved, so nothing
    // is sent to the model.
    if (isRemovedPerson(err)) return new Response("unauthenticated", { status: 401 });
    if (
      body.conversationId != null &&
      !(await userOwnsConversation(session.userId, body.conversationId))
    ) {
      return new Response("not found", { status: 404 });
    }
    throw err;
  }
  const [{ conversationId, persisted }, ctx] = turn;

  const { info } = llm;
  const charts = supportsTools(info);
  const result = llm.streamText({
    // v7 renamed `system` to `instructions` and `onFinish` to `onEnd`. The old
    // names still work as deprecated aliases; using the current ones keeps the
    // next major from breaking silently.
    instructions: buildSystemPrompt(language, ctx, { charts }),
    messages: chatHistory(persisted),
    temperature: 0.4,
    // The coach answers in a few sentences; the cap bounds a runaway reply.
    maxOutputTokens: MAX_REPLY_TOKENS,
    // The client closing the stream stops the generation (and its cost). The
    // user's message is already saved; a reply cut short is not.
    abortSignal: req.signal,
    // The tool reads this user's rows only: the id comes from the session.
    ...(charts && {
      tools: { show_chart: chartTool(session.userId, language) },
      maxSteps: MAX_STEPS,
    }),
    onEnd: async ({ steps, totalUsage }) => {
      try {
        // The reply's text with a marker where each chart was shown; the
        // conversation page draws the charts again from it.
        await appendMessage(conversationId, "assistant", contentFromSteps(steps), {
          tokenCount: totalUsage?.totalTokens ?? 0,
          providerUsed: `${info.provider}:${info.model}`,
        });
      } catch (err) {
        console.warn("failed to persist assistant message", err);
      }
    },
  });

  // v5 renamed the data-stream protocol to the UI-message stream; the client
  // hook consumes it the same way.
  const response = result.toUIMessageStreamResponse();
  // Surface the conversation ID so the client can save it for follow-up turns.
  response.headers.set("X-Conversation-Id", String(conversationId));
  return response;
}
