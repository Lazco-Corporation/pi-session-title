import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { collectTurns, countUserMessages, firstUserText, renderConversation, type Turn } from "../src/conversation.ts";

function messageEntry(role: string, content: unknown): SessionEntry {
  return { type: "message", id: role, timestamp: "", message: { role, content } } as unknown as SessionEntry;
}

test("user and assistant text is collected in order", () => {
  const entries = [
    messageEntry("user", [{ type: "text", text: "fix the login bug" }]),
    messageEntry("assistant", [{ type: "text", text: "I will look at auth.ts" }]),
  ];
  assert.deepEqual(collectTurns(entries), [
    { role: "user", text: "fix the login bug" },
    { role: "assistant", text: "I will look at auth.ts" },
  ]);
});

test("plain string content is read", () => {
  assert.deepEqual(collectTurns([messageEntry("user", "hello")]), [{ role: "user", text: "hello" }]);
});

test("tool noise and other roles are dropped", () => {
  const entries = [
    messageEntry("user", [{ type: "text", text: "run the tests" }]),
    messageEntry("assistant", [
      { type: "thinking", thinking: "let me think" },
      { type: "toolCall", name: "bash", arguments: { command: "npm test" } },
    ]),
    messageEntry("toolResult", [{ type: "text", text: "42 passing" }]),
    { type: "model_change", id: "x", timestamp: "" } as unknown as SessionEntry,
  ];
  assert.deepEqual(collectTurns(entries), [{ role: "user", text: "run the tests" }]);
});

test("an empty message is dropped", () => {
  assert.deepEqual(collectTurns([messageEntry("user", [{ type: "text", text: "   " }])]), []);
});

test("firstUserText finds the first user turn", () => {
  const turns: Turn[] = [
    { role: "assistant", text: "hi" },
    { role: "user", text: "first ask" },
    { role: "user", text: "second ask" },
  ];
  assert.equal(firstUserText(turns), "first ask");
  assert.equal(firstUserText([]), "");
});

test("user prompts are counted and nothing else is", () => {
  const entries = [
    messageEntry("user", [{ type: "text", text: "one" }]),
    messageEntry("assistant", [{ type: "text", text: "reply" }]),
    messageEntry("toolResult", [{ type: "text", text: "output" }]),
    messageEntry("user", [{ type: "text", text: "two" }]),
    messageEntry("user", [{ type: "text", text: "  " }]),
  ];
  assert.equal(countUserMessages(entries), 2);
  assert.equal(countUserMessages([]), 0);
});

test("a short conversation is rendered whole", () => {
  const text = renderConversation(
    [
      { role: "user", text: "add dark mode" },
      { role: "assistant", text: "done" },
    ],
    1000,
  );
  assert.equal(text, "User: add dark mode\n\nAssistant: done");
});

test("no turns render as empty text", () => {
  assert.equal(renderConversation([], 100), "");
});

test("a long conversation keeps the first ask and the newest turns", () => {
  const turns: Turn[] = [
    { role: "user", text: "build a parser" },
    { role: "assistant", text: "x".repeat(500) },
    { role: "user", text: "y".repeat(500) },
    { role: "assistant", text: "the parser is ready" },
  ];
  const text = renderConversation(turns, 200);
  assert.ok(text.length <= 200, `expected at most 200 chars, got ${text.length}`);
  assert.ok(text.includes("build a parser"), "the first ask must survive");
  assert.ok(text.includes("the parser is ready"), "the newest turn must survive");
});

test("one turn that is longer than the cap is cut", () => {
  const text = renderConversation([{ role: "user", text: "z".repeat(500) }], 100);
  assert.ok(text.length <= 100, `expected at most 100 chars, got ${text.length}`);
  assert.ok(text.startsWith("User: zzz"));
  assert.ok(text.includes("…"));
  assert.ok(text.endsWith("zzz"));
});

test("a long final answer keeps the original goal, latest request and conclusion", () => {
  const text = renderConversation([
    { role: "user", text: "Fix login" },
    { role: "assistant", text: "Investigating" },
    { role: "user", text: "Keep SSO working" },
    { role: "assistant", text: `Cause: expired cookie. ${"x".repeat(6000)} Conclusion: refresh the cookie.` },
  ], 4000);
  assert.ok(text.length <= 4000);
  assert.match(text, /Fix login/);
  assert.match(text, /Keep SSO working/);
  assert.match(text, /Cause: expired cookie/);
  assert.match(text, /Conclusion: refresh the cookie/);
});

test("oversized priority turns share the budget without duplicates", () => {
  const text = renderConversation([
    { role: "user", text: `FIRST ${"a".repeat(500)} FIRST_END` },
    { role: "user", text: `LATEST ${"b".repeat(500)} LATEST_END` },
    { role: "assistant", text: `RESULT ${"c".repeat(500)} RESULT_END` },
  ], 300);
  assert.equal(text.length, 300);
  for (const marker of ["FIRST", "FIRST_END", "LATEST", "LATEST_END", "RESULT", "RESULT_END"]) {
    assert.ok(text.includes(marker), marker);
  }
  assert.equal(text.match(/User:/g)?.length, 2);
});

test("assistant-only transcripts and tiny budgets stay bounded", () => {
  const turns: Turn[] = [{ role: "assistant", text: "x".repeat(200) }];
  for (const budget of [0, 1, 2, 8, 100]) {
    assert.ok(renderConversation(turns, budget).length <= budget);
  }
  assert.match(renderConversation(turns, 100), /^Assistant:/);
});
