import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

const executeFile = promisify(execFile);

test("the CLI preserves an HTTP error from the title provider", async () => {
  const directory = await mkdtemp(join(tmpdir(), "session-title-error-e2e-"));
  const agentDir = join(directory, "agent");
  const resultPath = join(directory, "result.json");
  const errorMessage = 'level "minimal" not supported, valid levels: low, medium, high';
  let requests = 0;
  const server = createServer(async (request, response) => {
    for await (const chunk of request) void chunk;
    requests++;
    response.writeHead(400, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ error: { message: errorMessage, type: "invalid_request_error" } }));
  });

  try {
    await mkdir(agentDir);
    await new Promise<void>((resolveListening) => server.listen(0, "127.0.0.1", resolveListening));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    await writeFile(join(agentDir, "models.json"), JSON.stringify({
      providers: {
        "title-error-test": {
          baseUrl: `http://127.0.0.1:${address.port}/v1`,
          api: "openai-completions",
          apiKey: "local-test-only",
          models: [{ id: "local", reasoning: true, input: ["text"], contextWindow: 32000, maxTokens: 8000 }],
        },
      },
    }));
    const probePath = join(directory, "probe.ts");
    await writeFile(probePath, `
import { writeFileSync } from "node:fs";
import { defaultSettings } from ${JSON.stringify(resolve("src/config.ts"))};
import { generateTitle } from ${JSON.stringify(resolve("src/generate.ts"))};
export default function (pi) {
  pi.on("session_start", async (_event, context) => {
    try {
      const result = await generateTitle({
        settings: defaultSettings(), context,
        variables: { conversation: "User: Fix login", firstMessage: "Fix login", currentTitle: "Existing title", cwd: context.cwd },
        kind: "update",
      });
      writeFileSync(${JSON.stringify(resultPath)}, JSON.stringify(result));
    } finally {
      context.shutdown();
    }
  });
}
`);
    const cli = resolve("node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js");
    const args = [
      "--offline", "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-context-files", "--no-tools", "--no-session",
      "-e", probePath, "--model", "title-error-test/local", "--thinking", "off", "-p",
    ];
    const execution = executeFile(process.env.TITLE_TEST_CLI ?? process.execPath, process.env.TITLE_TEST_CLI ? args : [cli, ...args], {
      cwd: directory,
      env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, PI_TELEMETRY: "0" },
      timeout: 30000,
    });
    execution.child.stdin?.end();
    await execution;
    const result = JSON.parse(await readFile(resultPath, "utf8"));
    assert.equal(requests, 1);
    assert.equal(result.outcome, "failed");
    assert.match(result.warning, /The title request failed:/);
    assert.match(result.warning, /400/);
    assert.equal(JSON.parse(result.warning.slice(result.warning.indexOf("{"))).message, errorMessage);
    assert.doesNotMatch(result.warning, /returned no title|maxOutputTokens/);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolveClosed, reject) => server.close((error) => error ? reject(error) : resolveClosed()));
    await rm(directory, { recursive: true, force: true });
  }
});

// A local provider makes the real CLI/session lifecycle reproducible without credentials.
test("the CLI gives the title model recent progress even after a long answer", async () => {
  const directory = await mkdtemp(join(tmpdir(), "session-title-e2e-"));
  const agentDir = join(directory, "agent");
  const sessionDir = join(directory, "sessions");
  const titlePrompts: string[] = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const payload = JSON.parse(body) as { messages: { content: unknown }[] };
    const input = JSON.stringify(payload.messages);
    const isTitleRequest = input.includes("<conversation>");
    if (isTitleRequest) titlePrompts.push(input);
    const content = isTitleRequest
      ? "修正登入重新導向"
      : `RECENT_PROGRESS: The login redirect loop is caused by an expired cookie.\n${"Detailed analysis. ".repeat(400)}\nRECENT_CONCLUSION: Refresh the cookie before redirecting.`;
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    response.write(`data: ${JSON.stringify({ id: "local", object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: null }] })}\n\n`);
    response.write(`data: ${JSON.stringify({ id: "local", object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`);
    response.end("data: [DONE]\n\n");
  });

  try {
    await mkdir(agentDir);
    await new Promise<void>((resolveListening) => server.listen(0, "127.0.0.1", resolveListening));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    await writeFile(join(agentDir, "models.json"), JSON.stringify({
      providers: {
        "title-test": {
          baseUrl: `http://127.0.0.1:${address.port}/v1`,
          api: "openai-completions",
          apiKey: "local-test-only",
          models: [{ id: "local", reasoning: false, input: ["text"], contextWindow: 32000, maxTokens: 8000 }],
        },
      },
    }));
    await writeFile(join(agentDir, "session-title.json"), JSON.stringify({ trigger: "agent-settled", maxInputChars: 4000 }));
    const cli = resolve("node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js");
    const args = [
      "--offline", "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-context-files", "--no-tools",
      "-e", resolve("src/index.ts"), "--model", "title-test/local", "--thinking", "off",
      "--session-dir", sessionDir, "--system-prompt", "Answer the user without tools.",
      "-p", "Investigate the login issue",
    ];
    const execution = executeFile(process.env.TITLE_TEST_CLI ?? process.execPath, process.env.TITLE_TEST_CLI ? args : [cli, ...args], {
      cwd: directory,
      env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, PI_TELEMETRY: "0" },
      timeout: 30000,
      maxBuffer: 2 * 1024 * 1024,
    });
    execution.child.stdin?.end();
    await execution;
    assert.equal(titlePrompts.length, 1);
    assert.match(titlePrompts[0] ?? "", /Investigate the login issue/);
    assert.match(titlePrompts[0] ?? "", /RECENT_PROGRESS/);
    assert.match(titlePrompts[0] ?? "", /RECENT_CONCLUSION/);
    const files = await readdir(sessionDir);
    const sessionFile = files.find((file) => file.endsWith(".jsonl"));
    assert.ok(sessionFile);
    const session = await readFile(join(sessionDir, sessionFile), "utf8");
    assert.match(session, /修正登入重新導向/);
    assert.match(session, /session-title:state/);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolveClosed, reject) => server.close((error) => error ? reject(error) : resolveClosed()));
    await rm(directory, { recursive: true, force: true });
  }
});

type WireApi = "openai-completions" | "anthropic-messages";

interface WireBody {
  reasoning_effort?: string;
  max_tokens?: number;
  max_completion_tokens?: number;
  thinking?: { type?: string; budget_tokens?: number };
  output_config?: { effort?: string };
}

/** Answer one request the way the real API streams it. */
function streamReply(api: WireApi, response: import("node:http").ServerResponse, text: string): void {
  response.writeHead(200, { "Content-Type": "text/event-stream" });
  if (api === "openai-completions") {
    response.write(`data: ${JSON.stringify({ id: "local", object: "chat.completion.chunk", choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }] })}\n\n`);
    response.write(`data: ${JSON.stringify({ id: "local", object: "chat.completion.chunk", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`);
    response.end("data: [DONE]\n\n");
    return;
  }
  const events: [string, object][] = [
    ["message_start", { type: "message_start", message: { id: "local", type: "message", role: "assistant", model: "local", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } }],
    ["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }],
    ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }],
    ["content_block_stop", { type: "content_block_stop", index: 0 }],
    ["message_delta", { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } }],
    ["message_stop", { type: "message_stop" }],
  ];
  for (const [name, data] of events) response.write(`event: ${name}\ndata: ${JSON.stringify(data)}\n\n`);
  response.end();
}

/**
 * Run two prompts in one session, each in its own process, against a local
 * provider. Give back what the two title requests asked the provider for.
 */
async function titleRequestsOnTheWire(api: WireApi, modelFields: Record<string, unknown>): Promise<{ bodies: WireBody[]; session: string }> {
  const directory = await mkdtemp(join(tmpdir(), "session-title-wire-e2e-"));
  const agentDir = join(directory, "agent");
  const sessionDir = join(directory, "sessions");
  const bodies: WireBody[] = [];
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const isTitleRequest = body.includes("<conversation>");
    if (isTitleRequest) bodies.push(JSON.parse(body) as WireBody);
    const isUpdate = body.includes("Reply with exactly KEEP");
    streamReply(api, response, isTitleRequest ? (isUpdate ? "KEEP" : "Login redirect fix") : "The redirect loops.");
  });

  try {
    await mkdir(agentDir);
    await new Promise<void>((resolveListening) => server.listen(0, "127.0.0.1", resolveListening));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    await writeFile(join(agentDir, "models.json"), JSON.stringify({
      providers: {
        "title-wire-test": {
          baseUrl: `http://127.0.0.1:${address.port}${api === "openai-completions" ? "/v1" : ""}`,
          api,
          apiKey: "local-test-only",
          models: [{ id: "local", reasoning: true, input: ["text"], contextWindow: 200000, maxTokens: 64000, ...modelFields }],
        },
      },
    }));
    // Two different levels, so a request that carries the level of the other kind fails the test.
    await writeFile(join(agentDir, "session-title.json"), JSON.stringify({ trigger: "agent-settled", thinking: { first: "low", update: "medium" } }));
    const cli = resolve("node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js");
    for (const prompt of [["-p", "Investigate the login issue"], ["-c", "-p", "Add a regression test"]]) {
      const args = [
        "--offline", "--no-extensions", "--no-skills", "--no-prompt-templates", "--no-context-files", "--no-tools",
        "-e", resolve("src/index.ts"), "--model", "title-wire-test/local", "--thinking", "off",
        "--session-dir", sessionDir, "--system-prompt", "Answer the user without tools.",
        ...prompt,
      ];
      const execution = executeFile(process.env.TITLE_TEST_CLI ?? process.execPath, process.env.TITLE_TEST_CLI ? args : [cli, ...args], {
        cwd: directory,
        env: { ...process.env, PI_CODING_AGENT_DIR: agentDir, PI_TELEMETRY: "0" },
        timeout: 30000,
        maxBuffer: 2 * 1024 * 1024,
      });
      execution.child.stdin?.end();
      await execution;
    }
    const files = await readdir(sessionDir);
    const sessionFile = files.find((file) => file.endsWith(".jsonl"));
    assert.ok(sessionFile);
    return { bodies, session: await readFile(join(sessionDir, sessionFile), "utf8") };
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolveClosed, reject) => server.close((error) => error ? reject(error) : resolveClosed()));
    await rm(directory, { recursive: true, force: true });
  }
}

/** The first title was written once, and KEEP on the second prompt wrote nothing. */
function assertOneTitle(session: string): void {
  assert.equal(session.match(/"autoTitle"/g)?.length, 1);
  assert.match(session, /Login redirect fix/);
}

// The thinking level is useless unless the provider receives it, and each API names it in its own way.
test("an OpenAI-compatible provider receives the thinking level of each kind of request", async () => {
  const { bodies, session } = await titleRequestsOnTheWire("openai-completions", {});
  assert.equal(bodies.length, 2);
  assert.deepEqual(bodies.map((body) => body.reasoning_effort), ["low", "medium"]);
  // The title cap alone would be spent on thinking, so each level brings its own room.
  assert.deepEqual(bodies.map((body) => body.max_completion_tokens ?? body.max_tokens), [128 + 2048, 128 + 8192]);
  assertOneTitle(session);
});

test("an Anthropic model with adaptive thinking receives the effort of each kind of request", async () => {
  const { bodies, session } = await titleRequestsOnTheWire("anthropic-messages", { compat: { forceAdaptiveThinking: true } });
  assert.equal(bodies.length, 2);
  assert.deepEqual(bodies.map((body) => body.thinking?.type), ["adaptive", "adaptive"]);
  assert.deepEqual(bodies.map((body) => body.output_config?.effort), ["low", "medium"]);
  assert.deepEqual(bodies.map((body) => body.max_tokens), [128 + 2048, 128 + 8192]);
  assertOneTitle(session);
});

test("an Anthropic model with a thinking budget gets a budget that leaves room for the title", async () => {
  const { bodies, session } = await titleRequestsOnTheWire("anthropic-messages", {});
  assert.equal(bodies.length, 2);
  for (const body of bodies) {
    assert.equal(body.thinking?.type, "enabled");
    assert.ok((body.thinking?.budget_tokens ?? 0) > 0);
    assert.ok((body.max_tokens ?? 0) >= (body.thinking?.budget_tokens ?? 0) + 128);
  }
  assert.ok((bodies[1]?.thinking?.budget_tokens ?? 0) > (bodies[0]?.thinking?.budget_tokens ?? 0));
  assertOneTitle(session);
});
