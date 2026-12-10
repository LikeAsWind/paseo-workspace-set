export function latestOutputText(items: Array<Record<string, unknown>>): string {
  const chunks: string[] = [];
  for (const item of items) {
    if (item.kind === "assistant_message" && typeof item.text === "string") {
      chunks.push(item.text);
    } else if (item.type === "message" && item.role === "assistant" && typeof item.content === "string") {
      chunks.push(item.content);
    }
  }
  return chunks.join("\n").trim();
}

export function shellCommand(request: { kind?: string; command?: string; input?: unknown }): string | null {
  if (typeof request.command === "string") return request.command;
  if (request.input && typeof request.input === "object" && "command" in request.input) {
    const cmd = (request.input as { command?: unknown }).command;
    if (typeof cmd === "string") return cmd;
  }
  return null;
}

const SAFE_READONLY_PATTERNS = [
  /^git\s+(status|diff|log|branch)\b/,
  /^(ls|pwd|cat|head|tail|rg|grep|find)\b/,
  /^(npm|pnpm|yarn)\s+(test|run\s+typecheck|run\s+lint)\b/,
  /^go\s+test\b/,
  /^pytest\b/,
];

export function isSafeReadOnlyCommand(cmd: string): boolean {
  const trimmed = cmd.trim();
  return SAFE_READONLY_PATTERNS.some((re) => re.test(trimmed));
}
