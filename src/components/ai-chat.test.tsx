// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import {
  render,
  screen,
  cleanup,
  waitFor,
  within,
  act,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AiChat } from "./ai-chat";
import { askBackend, streamChat, type ChatStreamEvent } from "../lib/ai-client";
import { demo } from "../test/ledger-fixture";
import { calculate } from "../lib/accounting";
import { chatStorageKey } from "../lib/chat-history";
import type { LedgerWorkspace } from "../features/use-ledger";
vi.mock("../lib/ai-client", () => ({
  askBackend: vi.fn(),
  streamChat: vi.fn(),
}));
const workspace = {
  data: demo,
  totals: calculate(demo),
  my: demo.members[0],
} as LedgerWorkspace;
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  vi.mocked(askBackend).mockResolvedValue({
    models: [{ id: "model-a" }, { id: "model-b" }],
  });
  vi.mocked(streamChat).mockImplementation(async (body, emit) => {
    emit({
      type: "meta",
      model: String(body.model),
      asOf: "now",
      checks: [{ field: "cash", matches: true }],
    });
    emit({ type: "delta", text: "Your recorded cash is **৳7,400**." });
    emit({ type: "done" });
  });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  localStorage.clear();
});
function mount(accountId = "account-a") {
  const client = new QueryClient();
  const node = (account = accountId) => (
    <QueryClientProvider client={client}>
      <AiChat
        open
        onClose={() => {}}
        workspace={workspace}
        accountId={account}
      />
    </QueryClientProvider>
  );
  return { ...render(node()), node };
}
async function send(question: string) {
  const u = userEvent.setup();
  await waitFor(() =>
    expect(screen.getByLabelText("Model")).toHaveTextContent("model-a"),
  );
  await u.type(screen.getByLabelText("Your question"), question);
  await u.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByLabelText("Assistant response");
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Stop response" })).toBeNull(),
  );
  return u;
}
it("clearly separates the user's question and formatted assistant reply and sends Home checks", async () => {
  mount();
  const u = userEvent.setup();
  await waitFor(() =>
    expect(screen.getByLabelText("Model")).toHaveTextContent("model-a"),
  );
  await u.click(screen.getByLabelText("Model"));
  await u.click(screen.getByRole("option", { name: "model-b" }));
  await u.click(screen.getByText("Is my Home balance correct?"));
  await u.click(screen.getByRole("button", { name: "Send" }));
  const response = await screen.findByLabelText("Assistant response");
  await waitFor(() =>
    expect(response.querySelector("strong")?.textContent).toBe(
      "Ledger Assistant",
    ),
  );
  expect(within(response).getByText("৳7,400").tagName).toBe("STRONG");
  expect(screen.getByLabelText("Your message")).toHaveTextContent(
    "Is my Home balance correct?",
  );
  expect(response).toHaveTextContent("Displayed totals match records");
  const body = vi.mocked(streamChat).mock.calls[0][0];
  expect(body.model).toBe("model-b");
  expect(body.memberId).toBe("m0");
  expect(body.shown).toMatchObject({ totalPaid: 4600, cash: 7400 });
  expect(body).not.toHaveProperty("ledger");
  expect(body).not.toHaveProperty("from");
  expect(body).not.toHaveProperty("to");
});
it("saves conversations and drafts across close/reload, and keeps accounts separate", async () => {
  const view = mount();
  const u = await send("Check my cash");
  await u.click(screen.getAllByRole("button", { name: "New chat" })[0]);
  await u.type(screen.getByLabelText("Your question"), "An unfinished draft");
  view.unmount();
  expect(localStorage.getItem(chatStorageKey("account-a"))).toContain(
    "Check my cash",
  );
  const restored = mount();
  expect(screen.getByLabelText("Your question")).toHaveValue(
    "An unfinished draft",
  );
  await u.click(
    screen.getByRole("button", { name: "Open chat Check my cash" }),
  );
  expect(screen.getByLabelText("Your message")).toHaveTextContent(
    "Check my cash",
  );
  restored.rerender(restored.node("account-b"));
  expect(screen.queryByLabelText("Your message")).toBeNull();
  expect(
    screen.queryByRole("button", { name: "Open chat Check my cash" }),
  ).toBeNull();
});
it("preserves a failed question and retries without duplicating it", async () => {
  vi.mocked(streamChat).mockRejectedValueOnce(
    new Error("Groq limit reached. Please try again later."),
  );
  mount();
  const u = await send("Who paid?");
  expect(screen.getByRole("alert")).toHaveTextContent("Groq limit reached");
  expect(screen.getAllByLabelText("Your message")).toHaveLength(1);
  await u.click(screen.getByRole("button", { name: "Retry" }));
  await screen.findByText("৳7,400");
  expect(screen.getAllByLabelText("Your message")).toHaveLength(1);
  expect(screen.getAllByLabelText("Assistant response")).toHaveLength(1);
  expect(vi.mocked(streamChat).mock.calls[1][0].messages).toEqual([
    { role: "user", content: "Who paid?" },
  ]);
});
it("streams partial text, stops cleanly, and keeps a response attached to its original chat", async () => {
  let emit: (event: ChatStreamEvent) => void = () => {};
  let finish: () => void = () => {};
  vi.mocked(streamChat).mockImplementation(
    (_body, onEvent, signal) =>
      new Promise((resolve, reject) => {
        emit = onEvent;
        finish = resolve;
        signal.addEventListener("abort", () =>
          reject(new DOMException("Aborted", "AbortError")),
        );
      }),
  );
  mount();
  const u = userEvent.setup();
  await waitFor(() =>
    expect(screen.getByLabelText("Model")).toHaveTextContent("model-a"),
  );
  await u.type(screen.getByLabelText("Your question"), "Original question");
  await u.click(screen.getByRole("button", { name: "Send" }));
  await act(async () => emit({ type: "delta", text: "Partial answer" }));
  expect(screen.getByText("Partial answer")).toBeTruthy();
  await u.click(screen.getAllByRole("button", { name: "New chat" })[0]);
  expect(screen.queryByText("Partial answer")).toBeNull();
  await act(async () => {
    emit({ type: "delta", text: " completed" });
    emit({ type: "done" });
    finish();
  });
  await u.click(
    screen.getByRole("button", { name: "Open chat Original question" }),
  );
  expect(screen.getByText("Partial answer completed")).toBeTruthy();
  await u.click(screen.getByRole("button", { name: "Regenerate" }));
  await u.click(screen.getByRole("button", { name: "Stop response" }));
  expect(await screen.findByText("Response stopped")).toBeTruthy();
});
it("supports search, rename and confirmed deletion of saved conversations", async () => {
  mount();
  const u = await send("Check my cash");
  await u.click(screen.getByLabelText("Rename chat Check my cash"));
  await u.clear(screen.getByLabelText("Chat title"));
  await u.type(screen.getByLabelText("Chat title"), "November accounts");
  await u.click(screen.getByLabelText("Save title"));
  await u.type(screen.getByLabelText("Search chats"), "no matching title");
  expect(screen.getByText("No matching chats")).toBeTruthy();
  await u.clear(screen.getByLabelText("Search chats"));
  await u.click(screen.getByLabelText("Delete chat November accounts"));
  expect(screen.getByLabelText("Your message")).toBeTruthy();
  await u.click(screen.getByRole("button", { name: /^Delete$/ }));
  expect(screen.queryByLabelText("Your message")).toBeNull();
});
it("preserves old messages when ledger context changes", async () => {
  mount();
  const u = await send("Check my cash");
  await u.click(screen.getByLabelText("Member"));
  await u.click(screen.getByRole("option", { name: demo.members[1].name }));
  expect(screen.queryByLabelText("Your message")).toBeNull();
  await u.click(
    screen.getByRole("button", { name: "Open chat Check my cash" }),
  );
  expect(screen.getByLabelText("Your message")).toHaveTextContent(
    "Check my cash",
  );
});

it("keeps mobile history visible, member selection in the header and model selection beside the input", async () => {
  mount();
  const u = userEvent.setup();
  expect(screen.getByLabelText("Member").closest(".chat-toolbar")).toBeTruthy();
  expect(screen.getByLabelText("Model").closest(".chat-composer")).toBeTruthy();
  expect(screen.queryByLabelText("From date")).toBeNull();
  expect(screen.queryByLabelText("To date")).toBeNull();
  expect(screen.queryByLabelText("Chat settings")).toBeNull();
  const history = screen.getByRole("button", { name: "Show chats" });
  expect(history.textContent).toContain("Chats");
  await u.click(history);
  expect(history).toHaveAttribute("aria-expanded", "true");
});
it("shows real token counts and recovers an AI draft for later review without automatically applying it", async () => {
  const { buildProposal } =
    await import("../../supabase/functions/_shared/ai-actions");
  const proposal = buildProposal(
    demo,
    {
      summary: "Cork payment",
      operations: [
        {
          table: "transactions",
          action: "create",
          fields: {
            type: "contribution",
            member_id: "m1",
            amount: "500",
            note: "Cork",
          },
        },
      ],
    },
    "demo",
  );
  workspace.canEdit = true;
  workspace.saveAiProposal = vi.fn(async () => true);
  vi.mocked(streamChat).mockImplementation(async (_body, emit) => {
    emit({ type: "meta", model: "model-a", asOf: "now", checks: [] });
    emit({ type: "proposal", proposal });
    emit({ type: "delta", text: "Draft ready for review." });
    emit({ type: "done", usage: { input: 1234, output: 56 } });
  });
  const view = mount();
  await send("Record 500 from Rakib");
  expect(await screen.findByText("Review AI changes")).toBeTruthy();
  expect(screen.getByLabelText("Input tokens").textContent).toContain("1,234");
  expect(screen.getByLabelText("Output tokens").textContent).toContain("56");
  const u = userEvent.setup();
  await u.click(screen.getByRole("button", { name: "Save draft for later" }));
  expect(workspace.saveAiProposal).not.toHaveBeenCalled();
  view.unmount();
  mount();
  expect(
    await screen.findByRole("button", { name: "Review draft" }),
  ).toBeTruthy();
  await u.click(screen.getByRole("button", { name: "Review draft" }));
  await u.click(screen.getByRole("button", { name: "Save all changes" }));
  expect(workspace.saveAiProposal).toHaveBeenCalledOnce();
  expect(await screen.findByText("Changes saved")).toBeTruthy();
});
it("sends the active draft for correction, replaces the old draft, and cancels without writing", async () => {
  const { buildProposal } =
    await import("../../supabase/functions/_shared/ai-actions");
  const draft = (amount: string) =>
    buildProposal(
      demo,
      {
        summary: "Payment draft " + amount,
        operations: [
          {
            table: "transactions",
            action: "create",
            fields: { type: "contribution", member_id: "m1", amount },
          },
        ],
      },
      "demo",
    );
  const first = draft("500"),
    second = draft("700");
  workspace.canEdit = true;
  workspace.saveAiProposal = vi.fn(async () => true);
  let turn = 0;
  vi.mocked(streamChat).mockImplementation(async (body, emit) => {
    if (turn) expect(body.activeDraft).toEqual(first.source);
    emit({ type: "proposal", proposal: turn++ ? second : first });
    emit({ type: "delta", text: "Please review this draft." });
    emit({ type: "done", usage: { input: 50, output: 20 } });
  });
  mount();
  await send("Record 500 from Rakib");
  const u = userEvent.setup();
  await u.click(screen.getByRole("button", { name: "Ask for corrections" }));
  await u.type(screen.getByLabelText("Your question"), "make it 700");
  await u.click(screen.getByRole("button", { name: "Send" }));
  expect(await screen.findByText("Replaced by a newer draft")).toBeTruthy();
  expect(
    screen.getAllByRole("button", { name: "Save all changes" }),
  ).toHaveLength(1);
  await u.click(screen.getByRole("button", { name: "Cancel draft" }));
  expect(screen.getByText("Draft cancelled")).toBeTruthy();
  expect(workspace.saveAiProposal).not.toHaveBeenCalled();
});
