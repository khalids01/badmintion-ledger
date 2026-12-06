// @vitest-environment jsdom
import { afterEach, it, expect } from "vitest";
import {
  chatStorageKey,
  loadConversations,
  newConversation,
  requestMessages,
  saveConversations,
} from "./chat-history";
afterEach(() => localStorage.clear());
it("isolates accounts and recovers an interrupted assistant response", () => {
  const chat = newConversation("model-a");
  chat.messages.push({
    id: "pending",
    role: "assistant",
    content: "A partial reply",
    createdAt: chat.createdAt,
    status: "pending",
  });
  saveConversations("alice", [chat], chat.id);
  expect(loadConversations("bob").chats).toHaveLength(0);
  expect(loadConversations("alice").chats[0].messages[0]).toMatchObject({
    content: "A partial reply",
    status: "stopped",
  });
});
it("reports damaged data without throwing", () => {
  localStorage.setItem(chatStorageKey("alice"), "{broken");
  expect(loadConversations("alice").damaged).toBe(true);
});
it("limits API history without deleting the saved conversation", () => {
  const chat = newConversation();
  chat.messages = Array.from({ length: 20 }, (_, i) => ({
    id: String(i),
    role: i % 2 ? "assistant" : "user",
    content: "a".repeat(3000),
    createdAt: chat.createdAt,
    status: "complete",
  }));
  const messages = requestMessages(chat.messages);
  expect(messages).toHaveLength(7);
  expect(messages.every((message) => message.content.length <= 2000)).toBe(
    true,
  );
  expect(chat.messages).toHaveLength(20);
  expect(chat.messages[0].content.length).toBe(3000);
});

it("retains the end of interrupted answers for a follow-up asking to continue", () => {
  const chat = newConversation();
  chat.messages = [{id:"partial", role:"assistant", content:"Start " + "x".repeat(3000) + " last known detail", createdAt:chat.createdAt, status:"truncated"}];
  const history = requestMessages(chat.messages);
  expect(history[0].content).toContain("last known detail");
  expect(history[0].content).toContain("omitted");
  expect(history[0].content.length).toBeLessThanOrEqual(2000);
});
