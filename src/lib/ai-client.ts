import {
  checkedProposal,
  type AiProposal,
} from "../../supabase/functions/_shared/ai-actions";
import type { TokenUsage } from "../../supabase/functions/_shared/token-usage";
import { supabase } from "./supabase";
import { sseData } from "../../supabase/functions/_shared/sse";
export type ChatMessage = {
  role: "user" | "assistant";
  content: string;
  model?: string;
  audit?: "matches" | "differs";
};
export type ChatModel = { id: string; contextWindow?: number };
export type ChatStreamEvent =
  | {
      type: "meta";
      model: string;
      asOf: string;
      checks: { field: string; matches: boolean }[];
    }
  | { type: "proposal"; proposal: AiProposal }
  | { type: "delta"; text: string }
  | { type: "done"; finishReason?: string; usage?: TokenUsage };
export async function askBackend(
  body: Record<string, unknown>,
  signal?: AbortSignal,
) {
  if (!supabase) throw new Error("AI backend is not configured.");
  const { data, error } = await supabase.functions.invoke("ledger-ai", {
    body,
    signal,
  });
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  if (error) {
    let message = "AI unavailable. Check the connection and server setup.";
    try {
      const payload = await error.context?.json();
      if (typeof payload?.error === "string") message = payload.error;
    } catch {
      /* Non-JSON network failure. */
    }
    throw new Error(message);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}
export async function streamChat(
  body: Record<string, unknown>,
  onEvent: (event: ChatStreamEvent) => void,
  signal: AbortSignal,
) {
  const response = await askBackend({ ...body, stream: true }, signal);
  // A JSON response is accepted for older server deployments during upgrades.
  if (!(response instanceof Response)) {
    if (typeof response?.answer !== "string" || !response.answer.trim())
      throw new Error(
        "The model returned no answer. Please try another model.",
      );
    onEvent({
      type: "meta",
      model: response.model,
      asOf: response.asOf,
      checks: response.checks || [],
    });
    onEvent({ type: "delta", text: response.answer });
    onEvent({ type: "done", usage: response.usage });
    return;
  }
  if (!response.body) throw new Error("Response interrupted. Please retry.");
  let done = false,
    text = "";
  for await (const frame of sseData(response.body, signal)) {
    const event = JSON.parse(frame);
    if (event.type === "proposal" && !checkedProposal(event.proposal))
      throw new Error("The AI draft was invalid. Please ask again.");
    if (event.type === "error")
      throw new Error(event.message || "Response interrupted. Please retry.");
    if (event.type === "delta") {
      if (typeof event.text !== "string")
        throw new Error("Response interrupted. Please retry.");
      text += event.text;
      if (text.length > 20000)
        throw new Error("Response interrupted. Please retry.");
    }
    if (event.type === "done") done = true;
    if (["meta", "delta", "done", "proposal"].includes(event.type))
      onEvent(event);
  }
  if (!done || !text.trim())
    throw new Error("Response interrupted. Please retry.");
}
