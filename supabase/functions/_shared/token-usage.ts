export type TokenUsage = { input: number; output: number };
export function tokenUsage(value: unknown): TokenUsage | undefined {
  const usage = value as {
    prompt_tokens?: unknown;
    completion_tokens?: unknown;
    input?: unknown;
    output?: unknown;
  } | null;
  const input = usage?.prompt_tokens ?? usage?.input,
    output = usage?.completion_tokens ?? usage?.output;
  return typeof input === "number" &&
    typeof output === "number" &&
    Number.isSafeInteger(input) &&
    Number.isSafeInteger(output) &&
    input >= 0 &&
    output >= 0
    ? { input, output }
    : undefined;
}
