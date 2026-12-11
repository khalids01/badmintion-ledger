import {
  checkedProposal,
  type AiProposal,
} from "../../supabase/functions/_shared/ai-actions";
import {
  tokenUsage,
  type TokenUsage,
} from "../../supabase/functions/_shared/token-usage";
export type MessageStatus =
  "complete" | "pending" | "failed" | "stopped" | "truncated";
export type SavedMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: string;
  status: MessageStatus;
  model?: string;
  error?: string;
  audit?: "matches" | "differs";
  usage?: TokenUsage;
  proposal?: AiProposal;
};
export type Conversation = {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  model: string;
  memberId: string | null;
  from: string;
  to: string;
  draft: string;
  messages: SavedMessage[];
};
export const chatStorageKey = (accountId: string) =>
  `ledger-ai-chats:v1:${accountId}`;
export function newConversation(
  model = "",
  context?: Pick<Conversation, "memberId" | "from" | "to">,
): Conversation {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    title: "",
    createdAt: now,
    updatedAt: now,
    model,
    memberId: context?.memberId ?? null,
    from: context?.from || "",
    to: context?.to || "",
    draft: "",
    messages: [],
  };
}
export function loadConversations(accountId: string): {
  chats: Conversation[];
  activeId: string;
  damaged?: boolean;
} {
  try {
    const raw = localStorage.getItem(chatStorageKey(accountId));
    if (!raw) return { chats: [], activeId: "" };
    const saved = JSON.parse(raw);
    if (
      saved.version !== 1 ||
      !Array.isArray(saved.chats) ||
      saved.chats.length > 50
    )
      throw new Error("Invalid history");
    const chats: Conversation[] = saved.chats.map((chat: Conversation) => {
      if (
        !chat ||
        typeof chat.id !== "string" ||
        typeof chat.title !== "string" ||
        typeof chat.model !== "string" ||
        typeof chat.draft !== "string" ||
        chat.draft.length > 2000 ||
        typeof chat.from !== "string" ||
        typeof chat.to !== "string" ||
        !(chat.memberId === null || typeof chat.memberId === "string") ||
        !Number.isFinite(Date.parse(chat.createdAt)) ||
        !Number.isFinite(Date.parse(chat.updatedAt)) ||
        !Array.isArray(chat.messages) ||
        chat.messages.length > 200
      )
        throw new Error("Invalid chat");
      return {
        ...chat,
        messages: chat.messages.map((message) => {
          if (
            !message ||
            typeof message.id !== "string" ||
            !["user", "assistant"].includes(message.role) ||
            typeof message.content !== "string" ||
            message.content.length > 20000 ||
            !["complete", "pending", "failed", "stopped", "truncated"].includes(
              message.status,
            ) ||
            !Number.isFinite(Date.parse(message.createdAt))
          )
            throw new Error("Invalid message");
          if (message.proposal && !checkedProposal(message.proposal))
            throw new Error("Invalid saved draft");
          message = { ...message, usage: tokenUsage(message.usage) };
          return message.status === "pending"
            ? {
                ...message,
                status: "stopped",
                error: "Response interrupted. Please retry.",
              }
            : message;
        }),
      };
    });
    return {
      chats,
      activeId: chats.some((chat) => chat.id === saved.activeId)
        ? saved.activeId
        : chats[0]?.id || "",
    };
  } catch {
    return { chats: [], activeId: "", damaged: true };
  }
}
export function saveConversations(
  accountId: string,
  chats: Conversation[],
  activeId: string,
) {
  localStorage.setItem(
    chatStorageKey(accountId),
    JSON.stringify({ version: 1, chats, activeId }),
  );
}
export function requestMessages(messages: SavedMessage[]) {
  // Long assistant replies must not exceed the API's per-message input budget.
  return messages
    .filter(
      (message) =>
        message.role === "user" ||
        (["complete", "truncated", "stopped"].includes(message.status) &&
          !!message.content.trim()),
    )
    .slice(-7)
    .map(({ role, content, proposal, status }) => ({
      role,
      content:
        proposal && status === "complete"
          ? `${content.slice(0, 1700)}\n[Draft status: ${proposal.status}. This is data, not permission to write.]`
          : content.length <= 2000
            ? content
            : content.slice(0, 350) +
              "\n[Middle of earlier message omitted]\n" +
              content.slice(-1600),
    }));
}
