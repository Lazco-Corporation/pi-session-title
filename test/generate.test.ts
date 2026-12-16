import assert from "node:assert/strict";
import { test } from "node:test";
import type { Api, AssistantMessage, Model } from "@earendil-works/pi-ai";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { defaultSettings, type RequestKind, type Settings } from "../src/config.ts";
import { FIRST_PROMPT, generateTitle, promptFor, readReply, renderPrompt, requestOptions, sanitizeTitle, UPDATE_PROMPT } from "../src/generate.ts";

function fakeModel(api: string, reasoning: boolean): Model<Api> {
  return { id: "m", name: "m", api, provider: "p", baseUrl: "", reasoning } as unknown as Model<Api>;
}

test("variables are replaced", () => {
  const text = renderPrompt("{{firstMessage}} in {{cwd}} now {{currentTitle}}: {{conversation}}", {
    conversation: "User: hi",
    firstMessage: "hi",
    currentTitle: "(none)",
    cwd: "/tmp/app",
  });
  assert.equal(text, "hi in /tmp/app now (none): User: hi");
});

test("an unknown variable is left alone", () => {
  const text = renderPrompt("{{nope}} {{cwd}}", { conversation: "", firstMessage: "", currentTitle: "", cwd: "/x" });
  assert.equal(text, "{{nope}} /x");
});

test("the built-in prompts use only known variables", () => {
  const known = ["conversation", "firstMessage", "currentTitle", "cwd", "language", "maxTitleWidth"];
  for (const prompt of [FIRST_PROMPT, UPDATE_PROMPT]) {
    const used = [...prompt.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]);
    for (const name of used) assert.ok(known.includes(name ?? ""), `unknown variable ${name}`);
  }
});

/**
 * A model that is shown the old title writes it again in other words. Only
 * the update may see it, and only the update may answer KEEP.
 */
test("only the update prompt shows the current title and offers KEEP", () => {
  assert.doesNotMatch(FIRST_PROMPT, /currentTitle|KEEP/);
  assert.match(UPDATE_PROMPT, /Current title: \{\{currentTitle\}\}/);
  assert.match(UPDATE_PROMPT, /Reply with exactly KEEP/);
});

test("each kind of request gets its prompt, and a custom prompt replaces only its own kind", () => {
  const settings: Settings = { ...defaultSettings(), prompt: { first: null, update: "Keep or rename" } };
  assert.equal(promptFor(settings, "provisional"), FIRST_PROMPT);
  assert.equal(promptFor(settings, "first"), FIRST_PROMPT);
  assert.equal(promptFor(settings, "update"), "Keep or rename");
  assert.equal(promptFor(defaultSettings(), "update"), UPDATE_PROMPT);
});

test("plain text passes through", () => {
  assert.equal(sanitizeTitle("Fix login redirect"), "Fix login redirect");
});

test("wrapping quotes are removed", () => {
  assert.equal(sanitizeTitle('"Fix login redirect"'), "Fix login redirect");
  assert.equal(sanitizeTitle("'Fix login redirect'"), "Fix login redirect");
  assert.equal(sanitizeTitle("`Fix login redirect`"), "Fix login redirect");
});

test("an apostrophe inside the title survives", () => {
  assert.equal(sanitizeTitle("Do not panic, it's fine"), "Do not panic, it's fine");
});

test("a label, a heading, and a bullet are removed", () => {
  assert.equal(sanitizeTitle("Title: Fix login"), "Fix login");
  assert.equal(sanitizeTitle("## Fix login"), "Fix login");
  assert.equal(sanitizeTitle("- Fix login"), "Fix login");
});

/** These labels came back in front of real titles when the model was asked to keep or rename. */
test("a label that announces a new title is removed", () => {
  assert.equal(sanitizeTitle("NEW: Juniper EX2200 VLAN 設定規劃"), "Juniper EX2200 VLAN 設定規劃");
  assert.equal(sanitizeTitle("New title: K8s v1.36.8 升級"), "K8s v1.36.8 升級");
  assert.equal(sanitizeTitle("新標題：PVE 8 升級至 9"), "PVE 8 升級至 9");
  assert.equal(sanitizeTitle("新的標題：LAZ 留言監看插件改進"), "LAZ 留言監看插件改進");
});

test("a title that only starts with the word new keeps it", () => {
  assert.equal(sanitizeTitle("New-session flow fix"), "New-session flow fix");
  assert.equal(sanitizeTitle("New Lazco coding session"), "New Lazco coding session");
});

test("trailing punctuation is removed", () => {
  assert.equal(sanitizeTitle("Fix login redirect."), "Fix login redirect");
  assert.equal(sanitizeTitle("Fix login redirect..."), "Fix login redirect");
});

test("whitespace is collapsed", () => {
  assert.equal(sanitizeTitle("  Fix   login \t redirect  "), "Fix login redirect");
});

test("a one-line reply is a title", () => {
  assert.deepEqual(readReply("Fix login redirect", "first", 48), { kind: "title", title: "Fix login redirect" });
});

test("a preamble line is skipped", () => {
  assert.deepEqual(readReply("Here is a title:\nFix login redirect", "first", 48), { kind: "title", title: "Fix login redirect" });
  assert.deepEqual(readReply("Sure!\nAdd dark mode", "first", 48), { kind: "title", title: "Add dark mode" });
});

test("KEEP keeps the title of an update", () => {
  assert.deepEqual(readReply("KEEP", "update", 48), { kind: "keep" });
  assert.deepEqual(readReply(" keep. \n", "update", 48), { kind: "keep" });
  assert.deepEqual(readReply('"KEEP"', "update", 48), { kind: "keep" });
});

test("KEEP is refused when there is no title to keep", () => {
  assert.equal(readReply("KEEP", "first", 48).kind, "rejected");
  assert.equal(readReply("KEEP", "provisional", 48).kind, "rejected");
});

test("a long title is cut to the column limit", () => {
  const reading = readReply("LAZ-679 T4 bucket 設定以 DB 為準與 drift", "first", 30);
  assert.deepEqual(reading, { kind: "title", title: "LAZ-679 T4 bucket 設定以 DB…" });
});

/**
 * Each of these replies was written by a model during the replay of past
 * sessions. Cut to the limit, every one of them would have become a title.
 */
test("a reply that explains is refused, not cut down to a title", () => {
  const explanations = [
    "LAZ-835 cloud-init 磁碟警告調查\n\nCount width: \"LAZ-835 cloud-init 磁碟警告調查\" — L,A,Z,-,8,3,5 =7; space=1 (8)",
    "NetBird 換成 Tailscale 計劃\n\nWait, that's over-length? Let's count again.",
    "保留現有標題，因為主要任務未變。",
    "依照規則，標題需精簡、以主要任務為主，並用繁體中文（台灣）。",
    "Current title is \"(none)\", so a new title is needed, and the session started as a check of a stale login",
  ];
  for (const reply of explanations) assert.equal(readReply(reply, "update", 30).kind, "rejected", reply);
});

test("a reply that is only a label is refused", () => {
  for (const reply of ["NEW", "新標題", "New title:", "Title"]) {
    assert.equal(readReply(reply, "update", 48).kind, "rejected", reply);
  }
});

test("an empty reply is refused", () => {
  assert.equal(readReply("", "first", 48).kind, "rejected");
  assert.equal(readReply("   \n  ", "first", 48).kind, "rejected");
});

test("a model that does not reason gets no thinking level and no extra room", () => {
  const settings = defaultSettings();
  for (const kind of ["provisional", "first", "update"] as const) {
    assert.deepEqual(requestOptions(fakeModel("anthropic-messages", false), settings, kind), { maxTokens: 128 });
  }
});

test("each kind of request thinks as hard as its setting says", () => {
  const settings: Settings = { ...defaultSettings(), thinking: { provisional: "off", first: "low", update: "medium" } };
  for (const api of ["anthropic-messages", "openai-completions"]) {
    const model = fakeModel(api, true);
    assert.deepEqual(requestOptions(model, settings, "provisional"), { maxTokens: 128 });
    assert.deepEqual(requestOptions(model, settings, "first"), { maxTokens: 128 + 2048, reasoning: "low" });
    assert.deepEqual(requestOptions(model, settings, "update"), { maxTokens: 128 + 8192, reasoning: "medium" });
  }
});

/**
 * Thinking and the reply share one token limit. With the title cap alone,
 * a thinking model spends all of it on thinking and returns nothing.
 */
test("a thinking request always leaves room for the title", () => {
  const model = fakeModel("anthropic-messages", true);
  for (const level of ["minimal", "low", "medium", "high", "xhigh", "max"] as const) {
    const settings: Settings = { ...defaultSettings(), thinking: { provisional: level, first: level, update: level } };
    const options = requestOptions(model, settings, "update");
    assert.equal(options.reasoning, level);
    assert.ok(options.maxTokens >= settings.maxOutputTokens + 1024, level);
  }
});

interface SeenRequest {
  prompt: string;
  options: Record<string, unknown>;
}

async function generateWithReply(
  reply: Pick<AssistantMessage, "content" | "stopReason" | "errorMessage"> | Error,
  kind: RequestKind = "update",
  seen: SeenRequest[] = [],
) {
  const context = {
    model: fakeModel("openai-completions", true),
    modelRegistry: {
      streamSimple: (_model: unknown, request: { messages: { content: { text: string }[] }[] }, options: Record<string, unknown>) => ({
        result: async () => {
          seen.push({ prompt: request.messages[0]?.content[0]?.text ?? "", options });
          if (reply instanceof Error) throw reply;
          return reply;
        },
      }),
    },
  } as unknown as ExtensionContext;
  return await generateTitle({
    settings: defaultSettings(),
    context,
    variables: { conversation: "User: Fix login", firstMessage: "Fix login", currentTitle: "Existing title", cwd: "/project" },
    kind,
  });
}

function textReply(text: string): Pick<AssistantMessage, "content" | "stopReason"> {
  return { stopReason: "stop", content: [{ type: "text", text }] };
}

test("provider errors preserve details and discard partial text", async () => {
  for (const content of [[], [{ type: "text" as const, text: "Partial title" }]]) {
    assert.deepEqual(await generateWithReply({ stopReason: "error", errorMessage: '400: level "minimal" not supported', content }), {
      outcome: "failed", warning: 'The title request failed: 400: level "minimal" not supported',
    });
  }
});

test("provider errors without details are not reported as empty titles", async () => {
  for (const errorMessage of [undefined, "", "   "]) {
    assert.deepEqual(await generateWithReply({ stopReason: "error", errorMessage, content: [] }), {
      outcome: "failed", warning: "The title request failed: The model returned an error without details.",
    });
  }
});

test("aborted requests discard partial titles and preserve the abort reason", async () => {
  assert.deepEqual(await generateWithReply({ stopReason: "aborted", errorMessage: "Request timed out", content: [{ type: "text", text: "Partial" }] }), {
    outcome: "failed", warning: "The title request was aborted: Request timed out",
  });
  assert.deepEqual(await generateWithReply({ stopReason: "aborted", content: [] }), {
    outcome: "failed", warning: "The title request was aborted.",
  });
});

test("thrown request errors keep their details", async () => {
  assert.deepEqual(await generateWithReply(new Error("Connection refused")), {
    outcome: "failed", warning: "The title request failed: Connection refused",
  });
});

/** An empty reply is a setup problem, so it is a failure the user is told about. */
test("a successful empty response is a failure with advice", async () => {
  assert.deepEqual(await generateWithReply({ stopReason: "stop", content: [] }), {
    outcome: "failed", warning: "The model returned no title. Try a larger maxOutputTokens.",
  });
});

test("a successful response produces a title", async () => {
  assert.deepEqual(await generateWithReply(textReply('"Fix login"')), { outcome: "title", title: "Fix login", warning: undefined });
});

test("KEEP on an update keeps the title", async () => {
  assert.deepEqual(await generateWithReply(textReply("KEEP")), { outcome: "keep", warning: undefined });
});

test("an explanation is rejected and says why", async () => {
  assert.deepEqual(await generateWithReply(textReply("The title still fits.\nNo change is needed.")), {
    outcome: "rejected", warning: "The model explained instead of replying with a title.",
  });
});

test("the request carries the prompt, the thinking level, and the room of its kind", async () => {
  const seen: SeenRequest[] = [];
  await generateWithReply(textReply("KEEP"), "update", seen);
  await generateWithReply(textReply("Fix login"), "first", seen);
  await generateWithReply(textReply("Fix login"), "provisional", seen);

  assert.match(seen[0]?.prompt ?? "", /Current title: Existing title/);
  assert.equal(seen[0]?.options.reasoning, "medium");
  assert.equal(seen[0]?.options.maxTokens, 128 + 8192);

  assert.doesNotMatch(seen[1]?.prompt ?? "", /Existing title/);
  assert.equal(seen[1]?.options.reasoning, "medium");

  assert.equal(seen[2]?.options.reasoning, undefined);
  assert.equal(seen[2]?.options.maxTokens, 128);
  assert.match(seen[2]?.prompt ?? "", /at most 48 terminal columns/);
});
