import type { SessionEntry } from "@earendil-works/pi-coding-agent";

/**
 * Turns session entries into the plain text the title model reads.
 *
 * Only user and assistant text is kept. Tool calls, tool results, thinking,
 * and images are dropped: a title describes what the user asked for, and tool
 * noise both costs tokens and pulls the title toward file names.
 */

interface TextBlock {
  type?: string;
  text?: string;
}

function extractText(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";

  const parts: string[] = [];
  for (const part of content) {
    if (!part || typeof part !== "object") continue;
    const block = part as TextBlock;
    if (block.type === "text" && typeof block.text === "string") parts.push(block.text);
  }
  return parts.join("\n").trim();
}

export interface Turn {
  role: "user" | "assistant";
  text: string;
}

/** Pull the user and assistant text out of a session branch, oldest first. */
export function collectTurns(entries: readonly SessionEntry[]): Turn[] {
  const turns: Turn[] = [];
  for (const entry of entries) {
    if (entry.type !== "message") continue;
    const role = entry.message.role;
    if (role !== "user" && role !== "assistant") continue;
    const text = extractText(entry.message.content);
    if (text.length > 0) turns.push({ role, text });
  }
  return turns;
}

/** The first thing the user asked. This anchors the title. */
export function firstUserText(turns: readonly Turn[]): string {
  return turns.find((turn) => turn.role === "user")?.text ?? "";
}

/**
 * Count the prompts the user has sent in this branch.
 *
 * The count comes from the session rather than from a counter in memory,
 * because `pi -p -c` starts a new process for every prompt. A counter held in
 * memory would restart at zero each time and `every` would never come round.
 */
export function countUserMessages(entries: readonly SessionEntry[]): number {
  let count = 0;
  for (const entry of entries) {
    if (entry.type !== "message") continue;
    if (entry.message.role !== "user") continue;
    if (extractText(entry.message.content).length > 0) count += 1;
  }
  return count;
}

/**
 * Reserve space for the original goal and recent context before including older turns.
 * Long assistant answers must not crowd out the user's latest clarification.
 */
export function renderConversation(turns: readonly Turn[], maxChars: number): string {
  if (turns.length === 0 || maxChars <= 0) return "";

  const lines = turns.map((turn) => `${turn.role === "user" ? "User" : "Assistant"}: ${turn.text}`);
  const whole = lines.join("\n\n");
  if (whole.length <= maxChars) return whole;

  const firstUserIndex = turns.findIndex((turn) => turn.role === "user");
  const latestUserIndex = turns.findLastIndex((turn) => turn.role === "user");
  const latestIndex = turns.length - 1;
  const priorityIndices = [...new Set([firstUserIndex, latestUserIndex, latestIndex])]
    .filter((index) => index >= 0);
  const selected = new Map<number, string>();
  let remaining = maxChars - (priorityIndices.length - 1) * 2;

  for (const [position, index] of priorityIndices.entries()) {
    const allocation = Math.floor(remaining / (priorityIndices.length - position));
    const text = truncate(lines[index] ?? "", allocation);
    selected.set(index, text);
    remaining -= text.length;
  }

  for (let index = latestIndex; index >= 0; index--) {
    if (selected.has(index)) continue;
    const line = lines[index] ?? "";
    if (line.length + 2 > remaining) continue;
    selected.set(index, line);
    remaining -= line.length + 2;
  }

  return [...selected.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, text]) => text)
    .join("\n\n")
    .slice(0, maxChars);
}

function truncate(text: string, maxChars: number): string {
  if (maxChars <= 0) return "";
  if (text.length <= maxChars) return text;
  if (maxChars === 1) return "…";
  // Conclusions often appear at the end of long replies and pasted requests.
  const headLength = Math.ceil((maxChars - 1) / 2);
  const tailLength = maxChars - 1 - headLength;
  return `${text.slice(0, headLength)}…${tailLength > 0 ? text.slice(-tailLength) : ""}`;
}
