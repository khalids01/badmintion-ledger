import {
  buildProposal,
  findLedgerRecords,
  readTool,
  editTool,
  type AiProposal,
} from "../_shared/ai-actions.ts";
import { tokenUsage, type TokenUsage } from "../_shared/token-usage.ts";
import { sseData } from "../_shared/sse.ts";
import type { Ledger } from "../../../src/lib/types.ts";
type Message = Record<string, unknown>;
export function toolChat(options: {
  data: Ledger;
  ownerId: string;
  canEdit: boolean;
  model: string;
  messages: Message[];
  metadata: object;
  headers: Record<string, string>;
  language: string;
  signal: AbortSignal;
  call: (
    body: Record<string, unknown>,
    signal: AbortSignal,
  ) => Promise<Response>;
}) {
  const abort = new AbortController(),
    signal = AbortSignal.any([abort.signal, options.signal]),
    encoder = new TextEncoder();
  return new Response(
    new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (event: object) => {
          if (!signal.aborted)
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify(event)}\n\n`),
            );
        };
        let total: TokenUsage = { input: 0, output: 0 },
          usageComplete = true,
          calls = 0,
          visible = "";
        const history = [...options.messages];
        try {
          send({ type: "meta", ...options.metadata });
          for (let round = 0; round < 3; round++) {
            if (signal.aborted) break;
            const response = await options.call(
              {
                model: options.model,
                messages: history,
                stream: true,
                stream_options: { include_usage: true },
                max_completion_tokens: round === 0 ? 1200 : 1000,
                tools: options.canEdit ? [readTool, editTool] : [readTool],
              },
              signal,
            );
            if (!response.body)
              throw new Error("Response interrupted. Please retry.");
            const toolCalls = new Map<
              number,
              {
                id: string;
                type: string;
                function: { name: string; arguments: string };
              }
            >();
            let text = "",
              complete = false,
              finishReason = "",
              usage: TokenUsage | undefined;
            for await (const frame of sseData(response.body, signal)) {
              if (frame === "[DONE]") {
                complete = true;
                break;
              }
              const chunk = JSON.parse(frame);
              if (chunk.error)
                throw new Error(
                  "The model could not use ledger tools. Try another model.",
                );
              usage = tokenUsage(chunk.usage || chunk.x_groq?.usage) || usage;
              const choice = chunk.choices?.[0];
              if (choice?.finish_reason) {
                complete = true;
                finishReason = choice.finish_reason;
              }
              const delta = choice?.delta;
              if (typeof delta?.content === "string") {
                text += delta.content;
                visible += delta.content;
                if (visible.length > 20000)
                  throw new Error("Response too large");
                send({ type: "delta", text: delta.content });
              }
              for (const part of delta?.tool_calls || []) {
                if (
                  !Number.isInteger(part.index) ||
                  part.index < 0 ||
                  part.index > 5
                )
                  throw new Error("Too many tool calls");
                const call = toolCalls.get(part.index) || {
                  id: "",
                  type: "function",
                  function: { name: "", arguments: "" },
                };
                if (part.id) call.id = part.id;
                if (part.function?.name)
                  call.function.name += part.function.name;
                if (part.function?.arguments)
                  call.function.arguments += part.function.arguments;
                if (call.function.arguments.length > 12000)
                  throw new Error("Tool request too large");
                toolCalls.set(part.index, call);
              }
            }
            if (!complete || signal.aborted)
              throw new Error("Response interrupted. Please retry.");
            if (usage) {
              total = {
                input: total.input + usage.input,
                output: total.output + usage.output,
              };
            } else usageComplete = false;
            const tools = [...toolCalls.values()];
            if (!tools.length) {
              if (!visible.trim())
                throw new Error(
                  "The model returned no answer. Please try another model.",
                );
              send({
                type: "done",
                finishReason,
                usage: usageComplete ? total : undefined,
              });
              return;
            }
            if (finishReason === "length")
              throw new Error(
                "The edit draft was incomplete. Ask for fewer changes.",
              );
            if ((calls += tools.length) > 6)
              throw new Error("Tool limit reached. Ask a narrower question.");
            history.push({
              role: "assistant",
              content: text || null,
              tool_calls: tools,
            });
            let proposal: AiProposal | undefined;
            for (const call of tools) {
              let result: unknown;
              try {
                const args = JSON.parse(call.function.arguments);
                if (call.function.name === "find_ledger_records")
                  result = findLedgerRecords(options.data, args);
                else if (call.function.name === "propose_ledger_changes") {
                  if (!options.canEdit)
                    throw new Error("Only administrators can propose edits");
                  if (
                    tools.filter(
                      (t) => t.function.name === "propose_ledger_changes",
                    ).length !== 1
                  )
                    throw new Error(
                      "Use one complete draft containing all changes",
                    );
                  proposal = buildProposal(options.data, args, options.ownerId);
                  result = {
                    draftReady: true,
                    changes: proposal.operations.length,
                    saved: false,
                  };
                } else throw new Error("Unknown tool");
              } catch (error) {
                result = {
                  error:
                    error instanceof Error
                      ? error.message
                      : "Invalid tool request",
                };
              }
              history.push({
                role: "tool",
                tool_call_id: call.id,
                content: JSON.stringify(result),
              });
            }
            if (proposal) {
              // Only completed, validated tool calls become actionable review cards.
              send({ type: "proposal", proposal });
              const text =
                options.language === "bn"
                  ? "\n\nখসড়া প্রস্তুত। পরিবর্তনগুলো দেখে সংরক্ষণ করুন। এখনো কিছু সংরক্ষণ করা হয়নি।"
                  : "\n\nDraft ready for review. Nothing has been saved.";
              send({ type: "delta", text });
              send({ type: "done", usage: usageComplete ? total : undefined });
              return;
            }
          }
          throw new Error("Tool limit reached. Ask a narrower question.");
        } catch (error) {
          send({
            type: "error",
            message:
              error instanceof Error
                ? error.message
                : "AI request failed. Please try again.",
          });
        } finally {
          if (!abort.signal.aborted) controller.close();
        }
      },
      cancel() {
        abort.abort();
      },
    }),
    {
      headers: {
        ...options.headers,
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      },
    },
  );
}
