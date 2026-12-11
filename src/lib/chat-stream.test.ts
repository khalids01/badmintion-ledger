import { it, expect } from "vitest";
import { sseData } from "../../supabase/functions/_shared/sse";
import { chatStream } from "../../supabase/functions/ledger-ai/stream";
function bytes(text: string) {
  const data = new TextEncoder().encode(text);
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of data) controller.enqueue(new Uint8Array([byte]));
      controller.close();
    },
  });
}
it("decodes UTF-8 Bangla, split chunks and CRLF SSE boundaries", async () => {
  const events = [];
  for await (const frame of sseData(
    bytes(': heartbeat\r\n\r\ndata: {"text":"টাকা"}\r\n\r\ndata: [DONE]\n\n'),
  ))
    events.push(frame);
  expect(events).toEqual(['{"text":"টাকা"}', "[DONE]"]);
});
it("relays answer text and metadata without forwarding provider internals", async () => {
  const response = chatStream(
    new Response(
      bytes(
        'data: {"choices":[{"delta":{"reasoning_content":"internal"}}]}\n\ndata: {"choices":[{"delta":{"content":"৳500"}}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
      ),
    ),
    { model: "model-a", checks: [] },
    {},
  );
  const events = [];
  for await (const frame of sseData(response.body!))
    events.push(JSON.parse(frame));
  expect(events.map((event) => event.type)).toEqual(["meta", "delta", "done"]);
  expect(events[1].text).toBe("৳500");
  expect(JSON.stringify(events)).not.toContain("internal");
});
it("marks a disconnected upstream as an error rather than a complete response", async () => {
  const response = chatStream(
    new Response(
      bytes('data: {"choices":[{"delta":{"content":"Partial"}}]}\n\n'),
    ),
    {},
    {},
  );
  const text = await response.text();
  expect(text).toContain('"type":"error"');
  expect(text).not.toContain('"type":"done"');
});
it("reads provider token counts from the final usage chunk", async () => {
  const response = chatStream(
    new Response(
      'data: {"choices":[{"delta":{"content":"Answer"},"finish_reason":"stop"}]}\n\ndata: {"choices":[],"x_groq":{"usage":{"prompt_tokens":123,"completion_tokens":45}}}\n\ndata: [DONE]\n\n',
    ),
    {},
    {},
  );
  const data = [];
  for await (const frame of sseData(response.body!))
    data.push(JSON.parse(frame));
  expect(data.at(-1).usage).toEqual({ input: 123, output: 45 });
});
