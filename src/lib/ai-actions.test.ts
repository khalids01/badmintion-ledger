import { expect, it, vi } from "vitest";
import {
  buildProposal,
  checkedProposal,
  findLedgerRecords,
} from "../../supabase/functions/_shared/ai-actions";
import { toolChat } from "../../supabase/functions/ledger-ai/tool-chat";
import { sseData } from "../../supabase/functions/_shared/sse";
import { demo } from "../test/ledger-fixture";
const payment = {
  table: "transactions",
  action: "create",
  fields: {
    type: "contribution",
    member_id: "m1",
    amount: "500",
    purpose: "general",
    note: "Extra cork money",
  },
};
it("builds member, payment and personal-expense drafts without modifying the ledger", () => {
  const original = JSON.stringify(demo);
  const proposal = buildProposal(
    demo,
    {
      summary: "Three changes",
      operations: [
        {
          table: "members",
          action: "create",
          fields: { name: "New player", regular: false },
        },
        payment,
        {
          table: "transactions",
          action: "create",
          fields: {
            type: "expense",
            amount: "150",
            category_id: "c1",
            funding_source: "member_personal",
            member_id: "m0",
            personal_settlement: "contribution",
            note: "Cork",
          },
        },
      ],
    },
    "demo",
  );
  expect(proposal.operations).toHaveLength(3);
  expect(checkedProposal(proposal)).toBeTruthy();
  expect(proposal.operations[1].after.notes).toContain("date unknown");
  expect(proposal.operations[2].after.personal_settlement).toBe("contribution");
  expect(JSON.stringify(demo)).toBe(original);
});
it("rejects guessed IDs, ambiguous members, unsafe fields and invalid dates", () => {
  expect(() =>
    buildProposal(
      demo,
      {
        operations: [
          {
            table: "members",
            action: "update",
            id: "unknown",
            fields: { name: "Fake" },
          },
        ],
      },
      "demo",
    ),
  ).toThrow(/Find/);
  expect(() =>
    buildProposal(
      demo,
      {
        operations: [
          {
            table: "members",
            action: "update",
            id: "m0",
            fields: { is_me: true },
          },
        ],
      },
      "demo",
    ),
  ).toThrow(/Only member/);
  expect(() =>
    buildProposal(
      demo,
      {
        operations: [
          { ...payment, fields: { ...payment.fields, date: "2026-02-30" } },
        ],
      },
      "demo",
    ),
  ).toThrow(/real/);
  expect(() =>
    buildProposal(
      demo,
      {
        operations: [
          {
            table: "transactions",
            action: "create",
            fields: {
              type: "expense",
              amount: "100",
              category_id: "c1",
              funding_source: "member_personal",
              member_id: "m0",
              personal_settlement: "loan",
            },
          },
        ],
      },
      "demo",
    ),
  ).toThrow(/Loan accounting is disabled/);
});
it("keeps imported dates and notes unchanged when only the amount is edited", () => {
  const original = {
    ...demo.transactions[1],
    notes: "Opening ledger import 2026-11-15 · Original date unknown",
    transaction_date: "2026-11-15T12:00:00+06:00",
  };
  const proposal = buildProposal(
    { ...demo, transactions: [original] },
    {
      operations: [
        {
          table: "transactions",
          action: "update",
          id: original.id,
          fields: { amount: "2100" },
        },
      ],
    },
    "demo",
  );
  expect(proposal.operations[0].after.transaction_date).toBe(
    original.transaction_date,
  );
  expect(proposal.operations[0].after.notes).toBe(original.notes);
});
it("record lookup excludes contact information and free-form private notes", () => {
  const data = structuredClone(demo);
  data.members[0].phone = "SECRET PHONE";
  data.members[0].notes = "SECRET NOTES";
  expect(
    JSON.stringify(findLedgerRecords(data, { kind: "members" })),
  ).not.toContain("SECRET");
});
function stream(
  tool?: { name: string; arguments: unknown },
  input = 20,
  output = 10,
) {
  return new Response(
    "data: " +
      JSON.stringify({
        choices: [
          {
            delta: tool
              ? {
                  tool_calls: [
                    {
                      index: 0,
                      id: "call-1",
                      function: {
                        name: tool.name,
                        arguments: JSON.stringify(tool.arguments),
                      },
                    },
                  ],
                }
              : { content: "Read answer" },
            finish_reason: tool ? "tool_calls" : "stop",
          },
        ],
      }) +
      "\n\ndata: " +
      JSON.stringify({
        choices: [],
        usage: { prompt_tokens: input, completion_tokens: output },
      }) +
      "\n\ndata: [DONE]\n\n",
  );
}
async function events(response: Response) {
  const result = [];
  for await (const frame of sseData(response.body!))
    result.push(JSON.parse(frame));
  return result;
}
it("uses read tools then returns a review draft with aggregate provider token usage", async () => {
  const call = vi
    .fn()
    .mockResolvedValueOnce(
      stream({
        name: "find_ledger_records",
        arguments: { kind: "members", query: "Rakib" },
      }),
    )
    .mockResolvedValueOnce(
      stream(
        {
          name: "propose_ledger_changes",
          arguments: { summary: "Cork money", operations: [payment] },
        },
        30,
        15,
      ),
    );
  const response = toolChat({
    data: demo,
    ownerId: "demo",
    canEdit: true,
    model: "test",
    messages: [],
    metadata: {},
    headers: {},
    language: "en",
    signal: new AbortController().signal,
    call,
  });
  const result = await events(response);
  expect(result.find((e) => e.type === "proposal").proposal.status).toBe(
    "review",
  );
  expect(result.at(-1).usage).toEqual({ input: 50, output: 25 });
  expect(call).toHaveBeenCalledTimes(2);
});
it("never exposes actionable drafts from interrupted tool output", async () => {
  const call = vi.fn(
    async () =>
      new Response(
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"x","function":{"name":"propose_ledger_changes","arguments":"{"}}]}}]}\n\n',
      ),
  );
  const result = await events(
    toolChat({
      data: demo,
      ownerId: "demo",
      canEdit: true,
      model: "test",
      messages: [],
      metadata: {},
      headers: {},
      language: "en",
      signal: new AbortController().signal,
      call,
    }),
  );
  expect(result.some((e) => e.type === "proposal")).toBe(false);
  expect(result.at(-1).type).toBe("error");
});
it("offers no edit tool to read-only accounts and rejects forged edit calls", async () => {
  const call = vi
    .fn()
    .mockResolvedValueOnce(
      stream({
        name: "propose_ledger_changes",
        arguments: { operations: [payment] },
      }),
    )
    .mockResolvedValueOnce(stream());
  const result = await events(
    toolChat({
      data: demo,
      ownerId: "demo",
      canEdit: false,
      model: "test",
      messages: [],
      metadata: {},
      headers: {},
      language: "en",
      signal: new AbortController().signal,
      call,
    }),
  );
  expect(result.some((e) => e.type === "proposal")).toBe(false);
  expect(JSON.stringify(call.mock.calls[0][0].tools)).not.toContain(
    "propose_ledger_changes",
  );
});
it("retrieves subsequent payment pages without repeating the first ten records", () => {
  const data = {
    ...demo,
    transactions: Array.from({ length: 15 }, (_, index) => ({
      ...demo.transactions[0],
      id: `payment-${index}`,
    })),
  };
  const first = findLedgerRecords(data, { kind: "payments" }) as {
    records: { id: string }[];
    nextOffset: number;
  };
  const second = findLedgerRecords(data, {
    kind: "payments",
    offset: first.nextOffset,
  }) as { records: { id: string }[]; nextOffset: number | null };
  expect(first.records).toHaveLength(10);
  expect(second.records).toHaveLength(5);
  expect(second.nextOffset).toBeNull();
  expect(
    second.records.some((row) =>
      first.records.some((old) => old.id === row.id),
    ),
  ).toBe(false);
});
