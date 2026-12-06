import { sseData } from "../_shared/sse.ts";
export function chatStream(
  upstream: Response,
  metadata: object,
  headers: Record<string, string>,
) {
  const abort = new AbortController();
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (event: object) => {
          if (!abort.signal.aborted)
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify(event)}\n\n`),
            );
        };
        let text = "",
          completed = false,
          finishReason = "";
        try {
          if (!upstream.body) throw new Error("No stream");
          send({ type: "meta", ...metadata });
          for await (const frame of sseData(upstream.body, abort.signal)) {
            if (frame === "[DONE]") {
              completed = true;
              break;
            }
            const data = JSON.parse(frame);
            if (data.error) throw new Error("Provider failed");
            const choice = data.choices?.[0];
            if (choice?.finish_reason) {
              completed = true;
              finishReason = choice.finish_reason;
            }
            const delta = choice?.delta?.content;
            if (typeof delta === "string" && delta) {
              text += delta;
              if (text.length > 20000) throw new Error("Response too large");
              send({ type: "delta", text: delta });
            }
          }
          if (!completed || !text.trim()) throw new Error("Incomplete stream");
          send({ type: "done", finishReason });
        } catch {
          send({
            type: "error",
            message: "Response interrupted. Please retry.",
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
        ...headers,
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      },
    },
  );
}
