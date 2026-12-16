import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { CONFIG_DIR_NAME } from "@earendil-works/pi-coding-agent";
import { SETTINGS_FILE, type Settings } from "../src/config.ts";
import { STATE_ENTRY_TYPE, type StateEntryData } from "../src/state.ts";

/**
 * The entry point, driven the way pi drives it.
 *
 * Nothing else in the suite covers `src/index.ts`, yet it holds the contract
 * with pi: which events are subscribed, which of them may set a name, and
 * whether a name the user chose is left alone. Those rules are the whole
 * point of the extension and no unit test of a helper can catch them.
 */

let agentDir = "";

/**
 * The variable that moves the agent directory.
 *
 * Pi builds this name from its own application name and does not export it,
 * so it is built the same way here. A hard-coded name that drifted would send
 * these tests at the user's real settings file.
 */
const ENV_AGENT_DIR = `${CONFIG_DIR_NAME.replace(/^\./, "").toUpperCase()}_CODING_AGENT_DIR`;

before(() => {
  agentDir = mkdtempSync(join(tmpdir(), "pi-session-title-ext-"));
  process.env[ENV_AGENT_DIR] = agentDir;
});

after(() => {
  rmSync(agentDir, { recursive: true, force: true });
  delete process.env[ENV_AGENT_DIR];
});

type Handler = (event: unknown, context: unknown) => unknown;
type ScriptedReply = string | {
  stopReason: "error" | "aborted";
  errorMessage?: string;
  content: { type: "text"; text: string }[];
};

interface SessionEntryLike {
  type: string;
  customType?: string;
  data?: unknown;
  message?: { role: string; content: unknown };
}

interface Harness {
  emit(event: string, payload?: Record<string, unknown>): Promise<void>;
  subscribed(): string[];
  runCommand(args: string): Promise<void>;
  userSays(text: string): void;
  assistantSays(text: string): void;
  name(): string | undefined;
  setNameByUser(name: string): Promise<void>;
  /** A name that was already there when the process started, so no event fires. */
  presetName(name: string): void;
  names(): string[];
  prompts(): string[];
  /** The thinking level of each model request, oldest first. `undefined` means off. */
  thinkingLevels(): (string | undefined)[];
  notices(): { message: string; level: string }[];
  terminalTitles(): string[];
  /** The state this extension wrote into the session, oldest first. */
  stateEntries(): StateEntryData[];
  /** Put state into the session the way an earlier process would have left it. */
  seedState(data: StateEntryData): void;
  replies: ScriptedReply[];
}

/** Build the extension against a fake pi and give back handles to drive it. */
async function startExtension(settings: Partial<Settings>, options: { mode?: string } = {}): Promise<Harness> {
  writeFileSync(join(agentDir, SETTINGS_FILE), JSON.stringify(settings), "utf8");

  const handlers = new Map<string, Handler[]>();
  const entries: SessionEntryLike[] = [];
  const notices: { message: string; level: string }[] = [];
  const terminalTitles: string[] = [];
  const names: string[] = [];
  const prompts: string[] = [];
  const thinkingLevels: (string | undefined)[] = [];
  const replies: ScriptedReply[] = [];
  let sessionName: string | undefined;
  let commandHandler: ((args: string, context: unknown) => Promise<void>) | undefined;

  const mode = options.mode ?? "tui";

  const context = {
    mode,
    hasUI: mode === "tui" || mode === "rpc",
    cwd: "/tmp/project",
    sessionManager: {
      getBranch: () => entries,
      getEntries: () => entries,
      getSessionId: () => "test-session",
    },
    model: { id: "test-model", name: "Test", api: "anthropic-messages", provider: "test", reasoning: true },
    modelRegistry: {
      find: () => undefined,
      hasConfiguredAuth: () => true,
      // The reply is scripted so the test asserts on wiring, not on a model.
      streamSimple: (_model: unknown, request: { messages: { content: { text: string }[] }[] }, options: { reasoning?: string }) => ({
        result: async () => {
          prompts.push(request.messages[0]?.content[0]?.text ?? "");
          thinkingLevels.push(options.reasoning);
          const reply = replies.shift() ?? "A Generated Title";
          return typeof reply === "string" ? { stopReason: "stop", content: [{ type: "text", text: reply }] } : reply;
        },
      }),
    },
    ui: {
      notify: (message: string, level: string) => notices.push({ message, level }),
      setTitle: (title: string) => terminalTitles.push(title),
    },
  };

  const pi = {
    on: (event: string, handler: Handler) => {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
    },
    registerCommand: (name: string, definition: { handler: (args: string, context: unknown) => Promise<void> }) => {
      if (name === "title") commandHandler = definition.handler;
    },
    appendEntry: (customType: string, data: unknown) => entries.push({ type: "custom", customType, data }),
    getSessionName: () => sessionName,
    setSessionName: (name: string) => {
      sessionName = name;
      names.push(name);
      void emit("session_info_changed", { name });
    },
  };

  const emit = async (event: string, payload: Record<string, unknown> = {}): Promise<void> => {
    for (const handler of handlers.get(event) ?? []) {
      await handler({ type: event, ...payload }, context);
    }
  };

  const extensionModule = await import("../src/index.ts");
  extensionModule.default(pi as never);

  return {
    emit,
    subscribed: () => [...handlers.keys()],
    runCommand: async (args: string) => {
      if (!commandHandler) throw new Error("the /title command was never registered");
      await commandHandler(args, context);
    },
    userSays: (text: string) => entries.push({ type: "message", message: { role: "user", content: [{ type: "text", text }] } }),
    assistantSays: (text: string) =>
      entries.push({ type: "message", message: { role: "assistant", content: [{ type: "text", text }] } }),
    name: () => sessionName,
    setNameByUser: async (name: string) => {
      sessionName = name;
      await emit("session_info_changed", { name });
    },
    presetName: (name: string) => {
      sessionName = name;
    },
    names: () => names,
    prompts: () => prompts,
    thinkingLevels: () => thinkingLevels,
    notices: () => notices,
    terminalTitles: () => terminalTitles,
    stateEntries: () =>
      entries
        .filter((entry) => entry.type === "custom" && entry.customType === STATE_ENTRY_TYPE)
        .map((entry) => entry.data as StateEntryData),
    seedState: (data: StateEntryData) => entries.push({ type: "custom", customType: STATE_ENTRY_TYPE, data }),
    replies,
  };
}

/**
 * Let a title that runs in the background finish.
 *
 * In the terminal the title is not awaited, so the agent starts at once. A
 * real answer takes seconds, which is far longer than the scripted model.
 */
async function background(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
}

/** Drive one full prompt the way pi does: the event, then the stored message. */
async function sendPrompt(harness: Harness, text: string): Promise<void> {
  await harness.emit("before_agent_start", { prompt: text });
  await background();
  harness.userSays(text);
  harness.assistantSays("Understood.");
  await harness.emit("agent_settled");
  await background();
}

test("failed automatic and manual titles preserve the name and allow a later request", async () => {
  const harness = await startExtension({ trigger: "agent-settled" });
  harness.presetName("Existing title");
  harness.seedState({ autoTitle: "Existing title" });
  await harness.emit("session_start");
  const failure: ScriptedReply = {
    stopReason: "error",
    errorMessage: '400: level "minimal" not supported',
    content: [{ type: "text", text: "Incomplete title" }],
  };
  harness.replies.push(failure, failure, "Recovered title");
  await sendPrompt(harness, "Fix login");
  await harness.runCommand("");
  assert.equal(harness.name(), "Existing title");
  assert.deepEqual(harness.names(), []);
  assert.deepEqual(harness.stateEntries(), [{ autoTitle: "Existing title" }]);
  assert.equal(harness.prompts().length, 2);
  assert.deepEqual(harness.notices(), [
    { message: 'Session title: The title request failed: 400: level "minimal" not supported', level: "warning" },
    { message: 'Session title: The title request failed: 400: level "minimal" not supported', level: "warning" },
  ]);
  await harness.runCommand("");
  assert.equal(harness.name(), "Recovered title");
});

test("the events the extension depends on are all subscribed", async () => {
  const harness = await startExtension({});
  assert.deepEqual(harness.subscribed().sort(), [
    "agent_settled",
    "before_agent_start",
    "session_info_changed",
    "session_start",
  ]);
});

test("first-message names the session once", async () => {
  const harness = await startExtension({ trigger: "first-message" });
  await harness.emit("session_start");
  harness.replies.push("Fix the login bug", "Second title");

  await sendPrompt(harness, "the login page is broken");
  assert.equal(harness.name(), "Fix the login bug");

  await sendPrompt(harness, "now fix the signup page too");
  assert.deepEqual(harness.names(), ["Fix the login bug"]);
});

test("the pending prompt reaches the model on the very first turn", async () => {
  const harness = await startExtension({ trigger: "first-message" });
  await harness.emit("session_start");
  await sendPrompt(harness, "add a dark mode toggle");
  // Without the pending prompt the first title would come from an empty
  // conversation, because pi stores the message after this event.
  assert.match(harness.prompts()[0] ?? "", /add a dark mode toggle/);
});

test("every-message renames on each prompt", async () => {
  const harness = await startExtension({ trigger: "every-message" });
  await harness.emit("session_start");
  harness.replies.push("First topic", "Second topic");
  await sendPrompt(harness, "one");
  await sendPrompt(harness, "two");
  assert.deepEqual(harness.names(), ["First topic", "Second topic"]);
});

test("every 2 renames on the second prompt only", async () => {
  const harness = await startExtension({ trigger: "every-message", every: 2 });
  await harness.emit("session_start");
  harness.replies.push("Second topic");
  await sendPrompt(harness, "one");
  await sendPrompt(harness, "two");
  assert.deepEqual(harness.names(), ["Second topic"]);
});

/**
 * A long first task can run for many minutes. The placeholder names the
 * session at once, and the first answer replaces it with the real title.
 */
test("agent-settled writes a placeholder from the prompt, then the real title from the answer", async () => {
  const harness = await startExtension({ trigger: "agent-settled" });
  await harness.emit("session_start");
  harness.replies.push("Recursion question", "Explains recursion");

  await harness.emit("before_agent_start", { prompt: "what is recursion" });
  await background();
  assert.equal(harness.name(), "Recursion question");
  assert.match(harness.prompts()[0] ?? "", /what is recursion/);

  harness.userSays("what is recursion");
  harness.assistantSays("A function that calls itself.");
  await harness.emit("agent_settled");
  await background();
  assert.equal(harness.name(), "Explains recursion");
  // The answer is what this trigger exists to use.
  assert.match(harness.prompts()[1] ?? "", /A function that calls itself/);
  // The placeholder was written blind, so the model is not asked whether to keep it.
  assert.doesNotMatch(harness.prompts()[1] ?? "", /KEEP|Recursion question/);
  assert.deepEqual(harness.stateEntries(), [
    { autoTitle: "Recursion question", provisional: true },
    { autoTitle: "Explains recursion" },
  ]);
});

test("a placeholder that the first answer confirms is recorded as the real title", async () => {
  const harness = await startExtension({ trigger: "agent-settled" });
  await harness.emit("session_start");
  harness.replies.push("Explains recursion", "Explains recursion", "KEEP");

  await sendPrompt(harness, "what is recursion");
  // The name was set once. The second entry says the placeholder is over.
  assert.deepEqual(harness.names(), ["Explains recursion"]);
  assert.deepEqual(harness.stateEntries(), [
    { autoTitle: "Explains recursion", provisional: true },
    { autoTitle: "Explains recursion" },
  ]);

  await sendPrompt(harness, "show an example");
  assert.match(harness.prompts()[2] ?? "", /Current title: Explains recursion/);
});

test("print mode writes no placeholder, because nobody watches its session list", async () => {
  const harness = await startExtension({ trigger: "agent-settled" }, { mode: "print" });
  await harness.emit("session_start");
  await harness.emit("before_agent_start", { prompt: "what is recursion" });
  assert.equal(harness.prompts().length, 0);
});

/**
 * Asking for the title again made the model reword it on almost every prompt.
 * One fixed word lets it say that nothing changed.
 */
test("KEEP leaves the name and the session untouched", async () => {
  const harness = await startExtension({ trigger: "agent-settled" });
  await harness.emit("session_start");
  harness.replies.push("Login fix", "Login redirect fix", "KEEP", "keep.");

  await sendPrompt(harness, "the login page is broken");
  await sendPrompt(harness, "add a test for it");
  await sendPrompt(harness, "now deploy it");

  assert.equal(harness.prompts().length, 4);
  assert.deepEqual(harness.names(), ["Login fix", "Login redirect fix"]);
  assert.equal(harness.stateEntries().length, 2);
  assert.deepEqual(harness.notices(), []);
});

test("a title that comes back unchanged is not written again", async () => {
  const harness = await startExtension({ trigger: "every-message" });
  await harness.emit("session_start");
  harness.replies.push("Login redirect fix", "Login redirect fix");

  await sendPrompt(harness, "the login page is broken");
  await sendPrompt(harness, "add a test for it");

  assert.deepEqual(harness.names(), ["Login redirect fix"]);
  assert.deepEqual(harness.stateEntries(), [{ autoTitle: "Login redirect fix" }]);
});

/**
 * A subagent notification settles the agent again with no new prompt. One
 * session wrote 218 titles for 19 prompts this way.
 */
test("a settled run with no new prompt does not call the model", async () => {
  const harness = await startExtension({ trigger: "agent-settled" });
  await harness.emit("session_start");
  harness.replies.push("Login fix", "Login redirect fix");
  await sendPrompt(harness, "the login page is broken");
  assert.equal(harness.prompts().length, 2);

  for (let notification = 0; notification < 3; notification++) {
    harness.assistantSays("A subagent finished.");
    await harness.emit("agent_settled");
    await background();
  }
  assert.equal(harness.prompts().length, 2);
  assert.equal(harness.name(), "Login redirect fix");
});

test("a run that an extension message starts is not a prompt to name", async () => {
  const harness = await startExtension({ trigger: "every-message" });
  await harness.emit("session_start");
  await harness.emit("before_agent_start", { messageType: "custom", message: { customType: "subagent-notification" } });
  await background();
  assert.equal(harness.prompts().length, 0);
});

/** These replies came from a model. Cut to the limit, each would have become the title. */
test("a reply that explains keeps the old title and stays quiet", async () => {
  const harness = await startExtension({ trigger: "every-message" });
  await harness.emit("session_start");
  harness.replies.push(
    "Login redirect fix",
    "保留現有標題，因為主要任務未變。",
    "Login redirect fix\n\nWait, that is over the limit. Let me count again.",
  );

  await sendPrompt(harness, "the login page is broken");
  await sendPrompt(harness, "add a test for it");
  await sendPrompt(harness, "now deploy it");

  assert.deepEqual(harness.names(), ["Login redirect fix"]);
  assert.deepEqual(harness.notices(), []);
});

test("/title says so when the reply was not a title", async () => {
  const harness = await startExtension({ trigger: "manual" });
  await harness.emit("session_start");
  harness.userSays("the login page is broken");
  harness.replies.push("I cannot name this.\nThere is not enough to go on.");

  await harness.runCommand("");
  assert.equal(harness.name(), undefined);
  assert.deepEqual(harness.notices(), [
    { message: "Session title: The model explained instead of replying with a title.", level: "warning" },
  ]);
});

test("/title writes a new title and does not ask whether the old one fits", async () => {
  const harness = await startExtension({ trigger: "agent-settled" });
  await harness.emit("session_start");
  harness.replies.push("Login fix", "Login redirect fix", "Deploy login fix");
  await sendPrompt(harness, "the login page is broken");

  await harness.runCommand("");
  assert.equal(harness.name(), "Deploy login fix");
  assert.doesNotMatch(harness.prompts()[2] ?? "", /KEEP/);
});

/**
 * A placeholder is replaced within one answer, so thinking only delays it.
 * The real title and the check of an old title both need thought.
 */
test("by default only the placeholder is written without thinking", async () => {
  const harness = await startExtension({ trigger: "agent-settled" });
  await harness.emit("session_start");
  harness.replies.push("Login fix", "Login redirect fix", "KEEP");
  await sendPrompt(harness, "the login page is broken");
  await sendPrompt(harness, "add a test for it");
  assert.deepEqual(harness.thinkingLevels(), [undefined, "medium", "medium"]);
});

test("the thinking levels follow the settings file", async () => {
  const harness = await startExtension({ trigger: "agent-settled", thinking: { provisional: "low", first: "high", update: "off" } });
  await harness.emit("session_start");
  harness.replies.push("Login fix", "Login redirect fix", "KEEP");
  await sendPrompt(harness, "the login page is broken");
  await sendPrompt(harness, "add a test for it");
  assert.deepEqual(harness.thinkingLevels(), ["low", "high", undefined]);
});

test("a title wider than the limit is cut by columns", async () => {
  const harness = await startExtension({ trigger: "first-message", maxTitleWidth: 30 });
  await harness.emit("session_start");
  harness.replies.push("LAZ-679 T4 bucket 設定以 DB 為準與 drift");
  await sendPrompt(harness, "LAZ-679");
  assert.equal(harness.name(), "LAZ-679 T4 bucket 設定以 DB…");
});

test("manual never names on its own but /title does", async () => {
  const harness = await startExtension({ trigger: "manual" });
  await harness.emit("session_start");
  harness.replies.push("Chosen by hand");

  await sendPrompt(harness, "do something");
  assert.equal(harness.name(), undefined);

  await harness.runCommand("");
  assert.equal(harness.name(), "Chosen by hand");
});

test("a disabled extension never names the session", async () => {
  const harness = await startExtension({ enabled: false, trigger: "every-message" });
  await harness.emit("session_start");
  await sendPrompt(harness, "do something");
  await harness.runCommand("");
  assert.deepEqual(harness.names(), []);
});

test("a rename by the user stops later automatic titles", async () => {
  const harness = await startExtension({ trigger: "every-message" });
  await harness.emit("session_start");
  harness.replies.push("Auto one");

  await sendPrompt(harness, "one");
  assert.equal(harness.name(), "Auto one");

  await harness.setNameByUser("My Own Name");
  await sendPrompt(harness, "two");
  assert.equal(harness.name(), "My Own Name");
});

test("/title overrides the lock and /title unlock lifts it", async () => {
  const harness = await startExtension({ trigger: "every-message" });
  await harness.emit("session_start");
  harness.userSays("some work to name");
  await harness.setNameByUser("My Own Name");

  harness.replies.push("Forced title", "Auto again");
  await harness.runCommand("");
  assert.equal(harness.name(), "Forced title");

  await harness.runCommand("unlock");
  await sendPrompt(harness, "next");
  assert.equal(harness.name(), "Auto again");
});

test("lockOnUserRename false lets automatic titles win", async () => {
  const harness = await startExtension({ trigger: "every-message", lockOnUserRename: false });
  await harness.emit("session_start");
  await harness.setNameByUser("My Own Name");

  harness.replies.push("Auto wins");
  await sendPrompt(harness, "one");
  assert.equal(harness.name(), "Auto wins");
});

/**
 * A name from `--name`, or from a pi that ran before this extension existed,
 * arrives with no event to react to. It still belongs to the user.
 */
test("a name already on a resumed session is left alone", async () => {
  const harness = await startExtension({ trigger: "every-message" });
  // No event fires for this, which is exactly why session_start has to look.
  harness.presetName("Name From A Flag");
  await harness.emit("session_start");

  await sendPrompt(harness, "one");
  assert.equal(harness.name(), "Name From A Flag");
});

/**
 * The mirror of the test above. A resumed session whose name this extension
 * wrote must keep being renamed, or `every-message` would stop after the
 * first process exits.
 */
test("a title this extension wrote in an earlier run is not mistaken for a rename", async () => {
  const harness = await startExtension({ trigger: "every-message" });
  harness.userSays("earlier work");
  harness.seedState({ autoTitle: "Written Last Run" });
  harness.presetName("Written Last Run");
  await harness.emit("session_start");

  harness.replies.push("Fresh title");
  await sendPrompt(harness, "carry on");
  assert.equal(harness.name(), "Fresh title");
});

test("an explicit unlock survives a restart", async () => {
  const harness = await startExtension({ trigger: "every-message" });
  await harness.emit("session_start");
  harness.userSays("some work");
  await harness.setNameByUser("User Name");
  await harness.runCommand("unlock");

  // The same session, opened again in a new process.
  await harness.emit("session_start");
  harness.replies.push("Auto after unlock");
  await sendPrompt(harness, "one");
  assert.equal(harness.name(), "Auto after unlock");
});

test("the terminal title follows the session name when asked", async () => {
  const harness = await startExtension({ trigger: "first-message", setTerminalTitle: true });
  await harness.emit("session_start");
  harness.replies.push("Window Title");
  await sendPrompt(harness, "one");
  // Before a name exists the folder stands in for it.
  assert.equal(harness.terminalTitles()[0], "project");
  assert.equal(harness.terminalTitles().at(-1), "Window Title");
});

test("the terminal title is left alone by default", async () => {
  const harness = await startExtension({ trigger: "first-message" });
  await harness.emit("session_start");
  await sendPrompt(harness, "one");
  assert.deepEqual(harness.terminalTitles(), []);
});

/**
 * Pi repaints the title on every name change and cannot be told not to.
 * Writing it again on the same event is the whole mechanism, so a rename by
 * the user has to end on the chosen format, not on pi's.
 */
test("the terminal title is reclaimed after the user renames the session", async () => {
  const harness = await startExtension({ trigger: "manual", setTerminalTitle: true });
  await harness.emit("session_start");
  await harness.setNameByUser("Hand Picked");
  assert.equal(harness.terminalTitles().at(-1), "Hand Picked");
});

test("the terminal title is reclaimed at the end of a turn", async () => {
  const harness = await startExtension({ trigger: "manual", setTerminalTitle: true });
  await harness.emit("session_start");
  harness.presetName("Resumed Session");
  // What `/resume` leaves behind: pi painted its own title after this
  // extension had already run.
  await harness.emit("agent_settled");
  assert.equal(harness.terminalTitles().at(-1), "Resumed Session");
});

test("the format controls the whole terminal title", async () => {
  const harness = await startExtension({
    trigger: "first-message",
    setTerminalTitle: true,
    terminalTitleFormat: "{{folder}} \u2039 {{title}}",
  });
  await harness.emit("session_start");
  harness.replies.push("Fix login");
  await sendPrompt(harness, "one");
  assert.equal(harness.terminalTitles().at(-1), "project \u2039 Fix login");
});

test("the format can put the pi prefix back", async () => {
  const harness = await startExtension({
    trigger: "first-message",
    setTerminalTitle: true,
    terminalTitleFormat: "\u03c0 - {{title}} - {{folder}}",
  });
  await harness.emit("session_start");
  harness.replies.push("Fix login");
  await sendPrompt(harness, "one");
  assert.equal(harness.terminalTitles().at(-1), "\u03c0 - Fix login - project");
});

test("the full path is available to the format", async () => {
  const harness = await startExtension({
    trigger: "manual",
    setTerminalTitle: true,
    terminalTitleFormat: "{{cwd}}",
  });
  await harness.emit("session_start");
  assert.equal(harness.terminalTitles().at(-1), "/tmp/project");
});

test("a custom prompt is used and its variables are filled", async () => {
  const harness = await startExtension({
    trigger: "first-message",
    prompt: { first: "Name <{{firstMessage}}> in {{cwd}} was {{currentTitle}}", update: null },
  });
  await harness.emit("session_start");
  await sendPrompt(harness, "build a parser");
  assert.equal(harness.prompts()[0], "Name <build a parser> in /tmp/project was (none)");
});

test("a broken settings file is reported once and the defaults still work", async () => {
  writeFileSync(join(agentDir, SETTINGS_FILE), "{ oops", "utf8");
  const harness = await startExtension({});
  writeFileSync(join(agentDir, SETTINGS_FILE), "{ oops", "utf8");
  await harness.emit("session_start");

  const warnings = harness.notices().filter((notice) => notice.level === "warning");
  assert.equal(warnings.length, 1);
  assert.match(warnings[0]?.message ?? "", /not valid JSON/);

  // Settling the answer still writes a title when defaults are in use.
  harness.replies.push("Placeholder", "Still Works");
  await sendPrompt(harness, "one");
  assert.equal(harness.name(), "Still Works");
});

test("automatic runs stay quiet and /title reports what it did", async () => {
  const harness = await startExtension({ trigger: "first-message" });
  await harness.emit("session_start");
  harness.replies.push("Quiet Title", "Loud Title");

  await sendPrompt(harness, "one");
  assert.deepEqual(harness.notices(), []);

  await harness.runCommand("");
  assert.deepEqual(harness.notices(), [{ message: "Session title: Loud Title", level: "info" }]);
});

test("an unknown argument is refused instead of writing a title", async () => {
  const harness = await startExtension({ trigger: "manual" });
  await harness.emit("session_start");
  await harness.runCommand("unlok");
  assert.deepEqual(harness.names(), []);
  assert.match(harness.notices()[0]?.message ?? "", /Unknown argument "unlok"/);
});

test("every title written is recorded in the session", async () => {
  const harness = await startExtension({ trigger: "first-message" });
  await harness.emit("session_start");
  harness.replies.push("Stored Title");
  await sendPrompt(harness, "one");
  assert.deepEqual(harness.stateEntries(), [{ autoTitle: "Stored Title" }]);
});

test("a rename by the user is recorded as a lock", async () => {
  const harness = await startExtension({ trigger: "every-message" });
  await harness.emit("session_start");
  await harness.setNameByUser("My Own Name");
  assert.deepEqual(harness.stateEntries(), [{ locked: true }]);

  await harness.runCommand("unlock");
  assert.deepEqual(harness.stateEntries(), [{ locked: true }, { locked: false }]);
});

test("print mode waits for the title instead of exiting without one", async () => {
  const harness = await startExtension({ trigger: "agent-settled" }, { mode: "print" });
  await harness.emit("session_start");
  harness.replies.push("Print Mode Title");

  harness.userSays("one");
  harness.assistantSays("done");
  // Pi awaits this handler and then exits, so the name must already be set.
  await harness.emit("agent_settled");
  assert.equal(harness.name(), "Print Mode Title");
});

test("defaults name the session at once and change the title only when the model says so", async () => {
  const harness = await startExtension({ language: "繁體中文，保留必要英文術語", maxTitleWidth: 24 });
  await harness.emit("session_start");
  harness.replies.push("登入問題", "登入問題調查", "KEEP", "登入 Cookie 重新導向修正");

  await harness.emit("before_agent_start", { prompt: "Investigate login" });
  await background();
  assert.equal(harness.name(), "登入問題");
  harness.userSays("Investigate login");
  harness.assistantSays("The redirect loops.");
  await harness.emit("agent_settled");
  await background();
  await sendPrompt(harness, "Keep SSO working");
  await sendPrompt(harness, "The cookie is the cause");

  assert.deepEqual(harness.names(), ["登入問題", "登入問題調查", "登入 Cookie 重新導向修正"]);
  const prompt = harness.prompts()[2] ?? "";
  assert.match(prompt, /Language preference: 繁體中文，保留必要英文術語/);
  assert.match(prompt, /at most 24 terminal columns/);
  assert.match(prompt, /Current title: 登入問題調查/);
  assert.match(prompt, /Investigate login/);
  assert.match(prompt, /Keep SSO working/);
});

test("custom prompts can use the language and the width limit", async () => {
  const harness = await startExtension({
    language: "Any free-form language preference",
    maxTitleWidth: 32,
    prompt: { first: "{{language}} / {{maxTitleWidth}} / {{conversation}}", update: "{{currentTitle}} / {{conversation}}" },
  });
  await harness.emit("session_start");
  harness.replies.push("Login", "Login fix", "KEEP");
  await sendPrompt(harness, "Fix login");
  await sendPrompt(harness, "Add a test");
  assert.equal(harness.prompts()[0], "Any free-form language preference / 32 / User: Fix login");
  assert.equal(harness.prompts()[1], "Any free-form language preference / 32 / User: Fix login\n\nAssistant: Understood.");
  assert.equal(harness.prompts()[2], "Login fix / User: Fix login\n\nAssistant: Understood.\n\nUser: Add a test\n\nAssistant: Understood.");
});

test("a seeded lock from an earlier run stops automatic titles", async () => {
  const harness = await startExtension({ trigger: "every-message" });
  harness.seedState({ locked: true });
  await harness.emit("session_start");

  await sendPrompt(harness, "one");
  assert.deepEqual(harness.names(), []);
});
