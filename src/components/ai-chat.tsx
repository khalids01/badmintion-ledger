import { AiProposalCard } from "./ai-proposal";
import { SelectField } from "./ui/select";
import { ConfirmDialog } from "./ui/alert-dialog";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowUp,
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  Copy,
  History,
  MessageSquare,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { Modal } from "./ui/dialog";
import { t, getLanguage } from "../lib/i18n";
import { askBackend, streamChat, type ChatModel } from "../lib/ai-client";
import {
  loadConversations,
  newConversation,
  requestMessages,
  saveConversations,
  type Conversation,
  type SavedMessage,
} from "../lib/chat-history";
import { memberPosition } from "../lib/presentation";
import type { AiProposal } from "../../supabase/functions/_shared/ai-actions";
import type { LedgerWorkspace } from "../features/use-ledger";
export type AiChatWorkspace = LedgerWorkspace & {
  saveAiProposal: (proposal: AiProposal) => Promise<boolean>;
};

type Props = {
  open: boolean;
  onClose: () => void;
  workspace: AiChatWorkspace;
  accountId: string;
};
export function AiChat(props: Props) {
  return <ChatSession key={props.accountId} {...props} />;
}
function ChatSession({ open, onClose, workspace, accountId }: Props) {
  const [initial] = useState(() => loadConversations(accountId));
  const [chats, setChats] = useState<Conversation[]>(() =>
    initial.chats.length ? initial.chats : [newConversation()],
  );
  const [activeId, setActiveId] = useState(initial.activeId);
  const [storageBlocked, setStorageBlocked] = useState(!!initial.damaged);
  const [storageError, setStorageError] = useState(false);
  const [listOpen, setListOpen] = useState(false),
    [search, setSearch] = useState("");
  const [rename, setRename] = useState<{ id: string; value: string } | null>(
    null,
  );
  const [deleteId, setDeleteId] = useState<string | null>(null),
    [copied, setCopied] = useState("");
  const [notice, setNotice] = useState("");
  const [request, setRequest] = useState<{
    chatId: string;
    messageId: string;
  } | null>(null);
  const requestRef = useRef<{
    chatId: string;
    messageId: string;
    controller: AbortController;
  } | null>(null);
  const alive = useRef(true),
    end = useRef<HTMLDivElement>(null),
    scroll = useRef<HTMLDivElement>(null),
    follow = useRef(true);
  const composer = useRef<HTMLTextAreaElement>(null);
  const latest = useRef({ chats, activeId, storageBlocked });
  latest.current = { chats, activeId, storageBlocked };
  const active = chats.find((chat) => chat.id === activeId) || chats[0];
  const memberId = active.memberId ?? workspace.my?.id ?? "";
  const busy = request?.chatId === active.id;
  const hasPending = request !== null;
  const models = useQuery({
    queryKey: ["groq-models", accountId],
    enabled: open,
    queryFn: async () =>
      (await askBackend({ action: "models" })).models as ChatModel[],
    retry: false,
    staleTime: 60000,
  });
  const model = active.model || models.data?.[0]?.id || "";
  const available = !!models.data?.some((item) => item.id === model);
  const title = (chat: Conversation) => chat.title || t("New chat");
  function updateChat(
    id: string,
    update: (chat: Conversation) => Conversation,
  ) {
    setChats((previous) =>
      previous.map((chat) => (chat.id === id ? update(chat) : chat)),
    );
  }
  function patchActive(patch: Partial<Conversation>) {
    updateChat(active.id, (chat) => ({ ...chat, ...patch }));
  }
  useEffect(() => {
    alive.current = true;
    const persist = () => {
      const current = latest.current;
      if (!current.storageBlocked) {
        try {
          saveConversations(accountId, current.chats, current.activeId);
        } catch {
          /* UI reports storage failures on its next save. */
        }
      }
    };
    window.addEventListener("pagehide", persist);
    return () => {
      alive.current = false;
      requestRef.current?.controller.abort();
      persist();
      window.removeEventListener("pagehide", persist);
    };
  }, [accountId]);
  useEffect(() => {
    if (storageBlocked) return;
    const timer = window.setTimeout(() => {
      try {
        saveConversations(accountId, chats, active.id);
        setStorageError(false);
      } catch {
        setStorageError(true);
      }
    }, 200);
    return () => window.clearTimeout(timer);
  }, [accountId, chats, active.id, storageBlocked]);
  useEffect(() => {
    if (open && follow.current)
      end.current?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, [open, active.id, active.messages]);
  useEffect(() => {
    if (!composer.current) return;
    composer.current.style.height = "auto";
    composer.current.style.height = `${Math.min(160, composer.current.scrollHeight || 48)}px`;
  }, [active.draft, open]);
  function createChat(
    context?: Pick<Conversation, "memberId" | "from" | "to">,
  ) {
    if (chats.length >= 50) {
      setNotice(
        t("Chat limit reached. Delete an old chat before starting another."),
      );
      return;
    }
    const chat = newConversation(model, context);
    setChats((previous) => [chat, ...previous]);
    setActiveId(chat.id);
    setListOpen(false);
    setSearch("");
    setNotice("");
    follow.current = true;
  }
  function changeContext(
    patch: Partial<Pick<Conversation, "memberId" | "from" | "to">>,
  ) {
    if (active.messages.length)
      createChat({ memberId, from: active.from, to: active.to, ...patch });
    else patchActive(patch);
  }
  function stop() {
    const running = requestRef.current;
    if (!running) return;
    running.controller.abort();
    requestRef.current = null;
    setRequest(null);
    updateChat(running.chatId, (chat) => ({
      ...chat,
      messages: chat.messages.map((message) =>
        message.id === running.messageId
          ? { ...message, status: "stopped" }
          : message,
      ),
    }));
  }
  async function send(retryId?: string) {
    if (requestRef.current || !available || (!retryId && !active.draft.trim()))
      return;
    if (!retryId && active.messages.length >= 198) {
      setNotice(t("This chat is full. Start a new chat to continue."));
      return;
    }
    const now = new Date().toISOString();
    const retryIndex = retryId
      ? active.messages.findIndex((message) => message.id === retryId)
      : -1;
    if (retryId && retryIndex < 1) return;
    const before = retryId
      ? active.messages.slice(0, retryIndex)
      : [
          ...active.messages,
          {
            id: crypto.randomUUID(),
            role: "user" as const,
            content: active.draft.trim(),
            status: "complete" as const,
            createdAt: now,
          },
        ];
    const assistant: SavedMessage = {
      id: retryId || crypto.randomUUID(),
      role: "assistant",
      content: "",
      model,
      createdAt: now,
      status: "pending",
    };
    const target = active.id,
      controller = new AbortController();
    requestRef.current = {
      chatId: target,
      messageId: assistant.id,
      controller,
    };
    setRequest({ chatId: target, messageId: assistant.id });
    updateChat(target, (chat) => ({
      ...chat,
      memberId,
      model,
      title:
        chat.title ||
        before
          .find((message) => message.role === "user")!
          .content.replace(/\s+/g, " ")
          .slice(0, 70),
      updatedAt: now,
      draft: retryId ? chat.draft : "",
      messages: [...before, assistant],
    }));
    setNotice("");
    follow.current = true;
    const p =
      memberId &&
      workspace.data.members.some((member) => member.id === memberId)
        ? memberPosition(workspace.data, memberId)
        : null;
    let finished = false;
    try {
      await streamChat(
        {
          action: "chat",
          tools: true,
          activeDraft: [...before]
            .reverse()
            .find(
              (message) =>
                message.status === "complete" &&
                message.proposal &&
                ["review", "draft"].includes(message.proposal.status),
            )?.proposal?.source,
          model,
          messages: requestMessages(before),
          memberId,
          language: getLanguage(),
          shown: p
            ? {
                totalPaid: p.totalWithUnrecorded / 100,
                feePaid: p.feePaid / 100,
                due: p.due / 100,
                returned: p.repaid / 100,
                cash: workspace.totals.funds / 100,
                collectorMoneyUsed: p.collectorMoneyUsed / 100,
              }
            : undefined,
        },
        (event) => {
          if (!alive.current || controller.signal.aborted) return;
          if (event.type === "done") finished = true;
          updateChat(target, (chat) => ({
            ...chat,
            updatedAt: new Date().toISOString(),
            messages: chat.messages.map((message) => {
              if (message.id !== assistant.id) {
                if (
                  event.type === "done" &&
                  chat.messages.find((m) => m.id === assistant.id)?.proposal &&
                  message.proposal &&
                  ["review", "draft"].includes(message.proposal.status)
                )
                  return {
                    ...message,
                    proposal: {
                      ...message.proposal,
                      status: "superseded" as const,
                    },
                  };
                return message;
              }
              if (event.type === "proposal")
                return { ...message, proposal: event.proposal };
              if (event.type === "delta")
                return { ...message, content: message.content + event.text };
              if (event.type === "meta")
                return {
                  ...message,
                  model: event.model,
                  audit: event.checks?.length
                    ? event.checks.every((check) => check.matches)
                      ? "matches"
                      : "differs"
                    : undefined,
                };
              return {
                ...message,
                usage: event.usage,
                status:
                  event.finishReason === "length" ? "truncated" : "complete",
              };
            }),
          }));
        },
        controller.signal,
      );
      if (!finished && !controller.signal.aborted)
        throw new Error("Response interrupted. Please retry.");
    } catch (error) {
      if (alive.current && !controller.signal.aborted)
        updateChat(target, (chat) => ({
          ...chat,
          messages: chat.messages.map((message) =>
            message.id === assistant.id
              ? {
                  ...message,
                  status: "failed",
                  error:
                    error instanceof Error
                      ? error.message
                      : "AI request failed. Please try again.",
                }
              : message,
          ),
        }));
    } finally {
      if (alive.current && requestRef.current?.controller === controller) {
        requestRef.current = null;
        setRequest(null);
        composer.current?.focus();
      }
    }
  }
  async function copy(message: SavedMessage) {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(message.id);
      window.setTimeout(() => setCopied(""), 2000);
    } catch {
      setNotice(t("Could not copy. Select the message text to copy it."));
    }
  }
  function removeChat(id: string) {
    if (requestRef.current?.chatId === id) stop();
    const remaining = chats.filter((chat) => chat.id !== id);
    if (!remaining.length) remaining.push(newConversation(model));
    setChats(remaining);
    if (active.id === id) setActiveId(remaining[0].id);
    setDeleteId(null);
  }
  if (!open) return null;
  const visible = [...chats]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .filter((chat) =>
      `${title(chat)} ${chat.messages.map((message) => message.content).join(" ")}`
        .toLowerCase()
        .includes(search.toLowerCase()),
    );
  return (
    <Modal
      title={t("Ledger Assistant")}
      onClose={onClose}
      className="ai-chat-modal"
    >
      <div className="chat-mobile-tools">
        <button
          className="button secondary"
          aria-label={t("Show chats")}
          aria-expanded={listOpen}
          onClick={() => setListOpen(!listOpen)}
        >
          <History size={17} />
          {t("Chats")} ({chats.length})
        </button>
        <button className="button secondary" onClick={() => createChat()}>
          <Plus size={17} />
          {t("New chat")}
        </button>
      </div>
      <div className={`chat-shell ${listOpen ? "show-chats" : ""}`}>
        <aside className="chat-sidebar" aria-label={t("Chat history")}>
          <button className="button primary" onClick={() => createChat()}>
            <Plus size={17} />
            {t("New chat")}
          </button>
          <label className="chat-search">
            <Search size={16} />
            <input
              aria-label={t("Search chats")}
              placeholder={t("Search chats")}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          <div className="chat-thread-list">
            {visible.map((chat) => (
              <div
                className={`chat-thread ${active.id === chat.id ? "selected" : ""}`}
                key={chat.id}
              >
                {rename?.id === chat.id ? (
                  <form
                    className="chat-rename"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (rename.value.trim()) {
                        updateChat(chat.id, (item) => ({
                          ...item,
                          title: rename.value.trim().slice(0, 100),
                        }));
                        setRename(null);
                      }
                    }}
                  >
                    <input
                      aria-label={t("Chat title")}
                      maxLength={100}
                      value={rename.value}
                      onChange={(event) =>
                        setRename({ id: chat.id, value: event.target.value })
                      }
                    />
                    <button
                      className="icon-button"
                      aria-label={t("Save title")}
                    >
                      <Check size={16} />
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={t("Cancel")}
                      onClick={() => setRename(null)}
                    >
                      <X size={16} />
                    </button>
                  </form>
                ) : (
                  <>
                    <button
                      className="chat-thread-select"
                      aria-label={t("Open chat {title}", {
                        title: title(chat),
                      })}
                      aria-current={active.id === chat.id ? "page" : undefined}
                      onClick={() => {
                        setActiveId(chat.id);
                        setListOpen(false);
                        follow.current = true;
                      }}
                    >
                      <span>{title(chat)}</span>
                      <small>
                        {new Date(chat.updatedAt).toLocaleDateString(
                          getLanguage() === "bn" ? "bn-BD" : "en-GB",
                          {
                            day: "numeric",
                            month: "short",
                            timeZone: "Asia/Dhaka",
                          },
                        )}
                        {request?.chatId === chat.id
                          ? ` · ${t("Responding…")}`
                          : ""}
                      </small>
                    </button>
                    <div className="chat-thread-tools">
                      <button
                        className="icon-button"
                        aria-label={t("Rename chat {title}", {
                          title: title(chat),
                        })}
                        onClick={() =>
                          setRename({ id: chat.id, value: title(chat) })
                        }
                      >
                        <Pencil size={14} />
                      </button>
                      <button
                        className="icon-button"
                        aria-label={t("Delete chat {title}", {
                          title: title(chat),
                        })}
                        onClick={() => setDeleteId(chat.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </>
                )}
              </div>
            ))}
            {!visible.length && (
              <p className="form-hint">{t("No matching chats")}</p>
            )}
          </div>
          <p className="chat-storage-note">
            {t("Chats are saved on this device for your account.")}
          </p>
        </aside>
        <section className="chat-main" aria-label={t("Conversation")}>
          <div className="chat-toolbar">
            <div className="chat-heading">
              <strong>{title(active)}</strong>
              <small>{t("Read-only ledger chat")}</small>
            </div>
            <div className="chat-player">
              <SelectField
                label={t("Member")}
                value={memberId}
                disabled={busy}
                onValueChange={(value) =>
                  changeContext({ memberId: value, from: "", to: "" })
                }
                options={[
                  { value: "", label: t("Everyone") },
                  ...workspace.data.members.map((m) => ({
                    value: m.id,
                    label: m.name,
                  })),
                ]}
              />
            </div>
          </div>
          {models.isLoading && (
            <p className="chat-banner" role="status">
              {t("Loading models…")}
            </p>
          )}
          {models.isError && (
            <div className="chat-banner" role="alert">
              {t(models.error.message)}{" "}
              <button
                className="text-button"
                onClick={() => void models.refetch()}
              >
                {t("Retry")}
              </button>
            </div>
          )}
          {!models.isLoading &&
            !models.isError &&
            models.data?.length === 0 && (
              <p className="chat-banner">
                {t("No chat models are available for this account.")}
              </p>
            )}
          {storageBlocked && (
            <div className="chat-banner" role="alert">
              {t(
                "Saved chats could not be loaded. Start fresh to save new chats on this device.",
              )}
              <button
                className="text-button"
                onClick={() => setStorageBlocked(false)}
              >
                {t("Start fresh")}
              </button>
            </div>
          )}
          {storageError && (
            <p className="chat-banner" role="alert">
              {t(
                "Chat history could not be saved. Your messages remain open; free device storage before closing.",
              )}
            </p>
          )}
          <div
            className="chat-message-scroll"
            ref={scroll}
            onScroll={() => {
              const el = scroll.current;
              if (el)
                follow.current =
                  el.scrollHeight - el.scrollTop - el.clientHeight < 100;
            }}
          >
            {!active.messages.length && (
              <div className="chat-welcome">
                <MessageSquare size={30} />
                <h3>{t("What would you like to check?")}</h3>
                <p>
                  {t(
                    "Ask about your payments, club spending, or money still owed.",
                  )}
                </p>
                <div className="chat-starters">
                  {[
                    "Is my Home balance correct?",
                    "Who paid how much?",
                    "Explain my unresolved spending.",
                  ].map((question) => (
                    <button
                      className="chat-starter"
                      key={question}
                      onClick={() => {
                        patchActive({ draft: t(question) });
                        composer.current?.focus();
                      }}
                    >
                      {t(question)}
                      <ArrowUp size={15} />
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div
              className="chat-transcript"
              role="log"
              aria-label={t("Messages")}
              aria-live="off"
            >
              {active.messages.map((message, index) => (
                <article
                  className={`chat-message ${message.role}`}
                  key={message.id}
                  aria-label={t(
                    message.role === "user"
                      ? "Your message"
                      : "Assistant response",
                  )}
                >
                  <div className="chat-message-meta">
                    <strong>
                      {t(message.role === "user" ? "You" : "Ledger Assistant")}
                    </strong>
                    <time dateTime={message.createdAt}>
                      {new Date(message.createdAt).toLocaleTimeString(
                        getLanguage() === "bn" ? "bn-BD" : "en-GB",
                        {
                          hour: "2-digit",
                          minute: "2-digit",
                          timeZone: "Asia/Dhaka",
                        },
                      )}
                    </time>
                    {message.model && (
                      <span className="chat-message-model">
                        {message.model}
                      </span>
                    )}
                  </div>
                  <div className="chat-message-body">
                    {message.role === "user" ? (
                      <p>{message.content}</p>
                    ) : (
                      <Markdown
                        remarkPlugins={[remarkGfm]}
                        skipHtml
                        components={{
                          a: ({ children }) => <span>{children}</span>,
                          img: () => null,
                          table: ({ children }) => (
                            <div className="chat-table-scroll">
                              <table>{children}</table>
                            </div>
                          ),
                        }}
                      >
                        {message.content}
                      </Markdown>
                    )}
                    {message.status === "pending" && (
                      <span className="chat-typing" role="status">
                        {t(
                          message.content ? "Writing…" : "Checking the ledger…",
                        )}
                      </span>
                    )}
                  </div>
                  {message.proposal && message.status === "complete" && (
                    <AiProposalCard
                      proposal={message.proposal}
                      data={workspace.data}
                      canEdit={workspace.canEdit}
                      busy={workspace.busy || hasPending}
                      onSave={workspace.saveAiProposal}
                      onStatus={(status) =>
                        updateChat(active.id, (chat) => ({
                          ...chat,
                          messages: chat.messages.map((item) =>
                            item.id === message.id && item.proposal
                              ? {
                                  ...item,
                                  proposal: { ...item.proposal, status },
                                }
                              : item,
                          ),
                        }))
                      }
                      onRevise={() => {
                        patchActive({ draft: t("Revise this draft: ") });
                        composer.current?.focus();
                      }}
                    />
                  )}
                  {message.role === "assistant" &&
                    message.status !== "pending" && (
                      <div
                        className="chat-token-usage"
                        aria-label={t("Token usage")}
                        title={t(
                          "Input includes instructions, ledger context, conversation, and tool calls. Counts are reported by the provider.",
                        )}
                      >
                        <span aria-label={t("Input tokens")}>
                          <ArrowDownToLine size={13} />
                          {message.usage?.input.toLocaleString() ?? "—"}
                        </span>
                        <span aria-hidden="true">|</span>
                        <span aria-label={t("Output tokens")}>
                          <ArrowUpFromLine size={13} />
                          {message.usage?.output.toLocaleString() ?? "—"}
                        </span>
                      </div>
                    )}
                  {message.role === "assistant" &&
                    message.audit &&
                    message.status !== "pending" && (
                      <details className={`chat-audit ${message.audit}`}>
                        <summary>
                          {t(
                            message.audit === "matches"
                              ? "Displayed totals match records"
                              : "Displayed totals differ from records",
                          )}
                        </summary>
                        <p>
                          {t(
                            message.audit === "matches"
                              ? "Calculation check: displayed totals match server records."
                              : "Calculation check: displayed totals differ from server records. Refresh the ledger.",
                          )}
                        </p>
                      </details>
                    )}
                  {message.status === "failed" && (
                    <p className="chat-message-error" role="alert">
                      {t(
                        message.error || "Response interrupted. Please retry.",
                      )}
                    </p>
                  )}
                  {message.status === "stopped" && (
                    <small>{t("Response stopped")}</small>
                  )}
                  {message.status === "truncated" && (
                    <small>
                      {t("Response limit reached. Ask to continue.")}
                    </small>
                  )}
                  {message.status !== "pending" && (
                    <div className="chat-message-actions">
                      {message.content && (
                        <button
                          className="text-button"
                          aria-label={t(
                            message.role === "user"
                              ? "Copy your message"
                              : "Copy assistant response",
                          )}
                          onClick={() => void copy(message)}
                        >
                          {copied === message.id ? (
                            <Check size={14} />
                          ) : (
                            <Copy size={14} />
                          )}{" "}
                          {t(copied === message.id ? "Copied" : "Copy")}
                        </button>
                      )}
                      {message.role === "assistant" &&
                        index === active.messages.length - 1 &&
                        message.proposal?.status !== "saved" && (
                          <button
                            className="text-button"
                            disabled={hasPending || !available}
                            onClick={() => void send(message.id)}
                          >
                            <RotateCcw size={14} />
                            {t(
                              message.status === "complete"
                                ? "Regenerate"
                                : "Retry",
                            )}
                          </button>
                        )}
                    </div>
                  )}
                </article>
              ))}
            </div>
            <div ref={end} />
          </div>
          <div className="chat-composer-area">
            {notice && (
              <p className="form-hint" role="status">
                {notice}
              </p>
            )}
            {hasPending && !busy && (
              <p className="form-hint">
                {t("Another chat is responding.")}{" "}
                <button className="text-button" onClick={stop}>
                  {t("Stop response")}
                </button>
              </p>
            )}
            <form
              className="chat-composer"
              onSubmit={(event) => {
                event.preventDefault();
                void send();
              }}
            >
              <textarea
                ref={composer}
                aria-label={t("Your question")}
                maxLength={2000}
                value={active.draft}
                onChange={(event) => patchActive({ draft: event.target.value })}
                placeholder={t("Message Ledger Assistant…")}
                rows={1}
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    !event.shiftKey &&
                    !event.nativeEvent.isComposing &&
                    window.matchMedia?.("(pointer: fine)").matches
                  ) {
                    event.preventDefault();
                    void send();
                  }
                }}
              />
              <div className="chat-model">
                <SelectField
                  label={t("Model")}
                  value={model}
                  disabled={busy || models.isFetching}
                  onValueChange={(value) => patchActive({ model: value })}
                  options={[
                    ...(!model
                      ? [{ value: "", label: t("Choose a model") }]
                      : []),
                    ...(active.model && !available
                      ? [
                          {
                            value: active.model,
                            label: `${active.model} (${t("Unavailable")})`,
                          },
                        ]
                      : []),
                    ...(models.data || []).map((m) => ({
                      value: m.id,
                      label: m.id,
                    })),
                  ]}
                />
              </div>
              <button
                type="button"
                className="icon-button chat-refresh-models"
                aria-label={t("Refresh models")}
                disabled={models.isFetching}
                onClick={() => void models.refetch()}
              >
                <RotateCcw size={15} />
              </button>
              {busy ? (
                <button
                  type="button"
                  className="chat-send"
                  aria-label={t("Stop response")}
                  onClick={stop}
                >
                  <Square size={17} />
                </button>
              ) : (
                <button
                  className="chat-send"
                  aria-label={t("Send")}
                  disabled={hasPending || !available || !active.draft.trim()}
                >
                  <ArrowUp size={20} />
                </button>
              )}
            </form>
            <p className="chat-footnote">
              {t(
                "AI can make mistakes. Check important amounts against your ledger.",
              )}
            </p>
          </div>
        </section>
        {listOpen && (
          <button
            className="chat-mobile-back button secondary"
            onClick={() => setListOpen(false)}
          >
            {t("Back to conversation")}
          </button>
        )}
      </div>
      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={(value) => {
          if (!value) setDeleteId(null);
        }}
        title={t("Delete this saved chat?")}
        description={t(
          "This removes the conversation from this device. Your ledger records will not change.",
        )}
        onConfirm={() => {
          if (deleteId) removeChat(deleteId);
        }}
      />
    </Modal>
  );
}
