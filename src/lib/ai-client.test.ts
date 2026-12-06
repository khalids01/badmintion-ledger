import { afterEach, expect, it, vi } from "vitest";
import { supabase } from "./supabase";
import { streamChat } from "./ai-client";
vi.mock("./supabase", () => ({ supabase: { functions: { invoke: vi.fn() } } }));
afterEach(() => vi.resetAllMocks());
it("consumes the authenticated endpoint's streamed response and forwards complete events", async () => {
  const response = new Response('data: {"type":"meta","model":"test-model","checks":[]}\n\ndata: {"type":"delta","text":"টাকা ৳500"}\n\ndata: {"type":"done"}\n\n', { headers: { "Content-Type": "text/event-stream" } });
  vi.mocked(supabase!.functions.invoke).mockResolvedValue({ data: response, error: null });
  const emit = vi.fn(), controller = new AbortController();
  await streamChat({ action: "chat" }, emit, controller.signal);
  expect(emit.mock.calls.map(([event]) => event.type)).toEqual(["meta", "delta", "done"]);
  expect(emit.mock.calls[1][0].text).toBe("টাকা ৳500");
  expect(supabase!.functions.invoke).toHaveBeenCalledWith("ledger-ai", { body: { action: "chat", stream: true }, signal: controller.signal });
});
it("does not treat a truncated network response as completed", async () => {
  vi.mocked(supabase!.functions.invoke).mockResolvedValue({ data: new Response('data: {"type":"delta","text":"Partial"}\n\n'), error: null });
  await expect(streamChat({}, () => {}, new AbortController().signal)).rejects.toThrow("Response interrupted");
});
it("propagates cancellation instead of showing a successful empty reply", async () => {
  vi.mocked(supabase!.functions.invoke).mockResolvedValue({ data: {}, error: null });
  const controller = new AbortController(); controller.abort();
  await expect(streamChat({}, () => {}, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
});
