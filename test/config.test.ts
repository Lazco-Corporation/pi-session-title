import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { defaultSettings, parseSettings, SETTINGS_FILE, SettingsStore, splitModelRef, ValidationError } from "../src/config.ts";

function scratchDir(): string {
  return mkdtempSync(join(tmpdir(), "pi-session-title-"));
}

test("an empty object gives every default", () => {
  assert.deepEqual(parseSettings({}), defaultSettings());
});

test("language is free-form prompt text, not a language enum", () => {
  const preference = "繁體中文，保留必要英文術語";
  assert.equal(parseSettings({ language: `  ${preference}  ` }).language, preference);
  assert.equal(parseSettings({ language: "日本語、技術用語は英語" }).language, "日本語、技術用語は英語");
  assert.equal(parseSettings({ language: "" }).language, defaultSettings().language);
  assert.equal(parseSettings({ language: null }).language, defaultSettings().language);
  assert.throws(() => parseSettings({ language: ["zh-TW"] }), ValidationError);
});

test("defaults produce evolving compact session summaries", () => {
  assert.equal(defaultSettings().trigger, "agent-settled");
  assert.equal(defaultSettings().maxTitleWidth, 48);
  assert.equal(defaultSettings().maxOutputTokens, 128);
  // A placeholder is replaced within one answer. Judging an old title needs thought.
  assert.deepEqual(defaultSettings().thinking, { provisional: "off", first: "medium", update: "medium" });
  assert.deepEqual(defaultSettings().prompt, { first: null, update: null });
});

test("known fields are read", () => {
  const settings = parseSettings({
    enabled: false,
    model: "anthropic/claude-haiku-4-5",
    trigger: "agent-settled",
    every: 3,
    lockOnUserRename: false,
    maxInputChars: 1000,
    maxTitleWidth: 40,
    maxOutputTokens: 100,
    thinking: { provisional: "low", first: "high", update: "max" },
    setTerminalTitle: true,
    terminalTitleFormat: "{{folder}} - {{title}}",
    prompt: { first: "Name this: {{conversation}}", update: "  Keep or rename: {{conversation}}  " },
  });
  assert.equal(settings.enabled, false);
  assert.equal(settings.model, "anthropic/claude-haiku-4-5");
  assert.equal(settings.trigger, "agent-settled");
  assert.equal(settings.every, 3);
  assert.equal(settings.maxTitleWidth, 40);
  assert.deepEqual(settings.thinking, { provisional: "low", first: "high", update: "max" });
  assert.equal(settings.setTerminalTitle, true);
  assert.equal(settings.terminalTitleFormat, "{{folder}} - {{title}}");
  assert.deepEqual(settings.prompt, { first: "Name this: {{conversation}}", update: "Keep or rename: {{conversation}}" });
});

test("the terminal title format always ends up usable", () => {
  // An empty format would blank the window title, so the default stands in.
  assert.equal(parseSettings({ terminalTitleFormat: "   " }).terminalTitleFormat, "{{title}}");
  assert.equal(parseSettings({ terminalTitleFormat: null }).terminalTitleFormat, "{{title}}");
  assert.throws(() => parseSettings({ terminalTitleFormat: 42 }), ValidationError);
});

test("numbers are clamped rather than refused", () => {
  assert.equal(parseSettings({ every: 0 }).every, 1);
  assert.equal(parseSettings({ every: 5000 }).every, 100);
  assert.equal(parseSettings({ maxTitleWidth: 2 }).maxTitleWidth, 8);
  assert.equal(parseSettings({ maxOutputTokens: 1e9 }).maxOutputTokens, 4000);
  assert.equal(parseSettings({ every: 2.9 }).every, 2);
});

test("a kind of request that is left out keeps its default", () => {
  assert.deepEqual(parseSettings({ thinking: { update: "high" } }).thinking, { provisional: "off", first: "medium", update: "high" });
  assert.deepEqual(parseSettings({ prompt: { update: "Keep or rename" } }).prompt, { first: null, update: "Keep or rename" });
  assert.deepEqual(parseSettings({ prompt: { first: "   " } }).prompt, { first: null, update: null });
});

test("a wrong type is refused", () => {
  assert.throws(() => parseSettings({ enabled: "yes" }), ValidationError);
  assert.throws(() => parseSettings({ every: "3" }), ValidationError);
  assert.throws(() => parseSettings({ trigger: "sometimes" }), ValidationError);
  assert.throws(() => parseSettings({ thinking: { update: "hard" } }), ValidationError);
  // One level for every kind of request is the old shape of this field.
  assert.throws(() => parseSettings({ thinking: "low" }), /thinking must be an object/);
  assert.throws(() => parseSettings({ prompt: "Name this" }), /prompt must be an object/);
  assert.throws(() => parseSettings({ prompt: { first: 42 } }), ValidationError);
  assert.throws(() => parseSettings([]), ValidationError);
  assert.throws(() => parseSettings("nope"), ValidationError);
});

test("a model without a provider is refused", () => {
  assert.throws(() => parseSettings({ model: "gpt-5.2" }), ValidationError);
  assert.throws(() => parseSettings({ model: "/gpt-5.2" }), ValidationError);
  assert.throws(() => parseSettings({ model: "openai/" }), ValidationError);
});

test("an empty string means null", () => {
  assert.equal(parseSettings({ model: "   " }).model, null);
  assert.equal(parseSettings({ prompt: { first: "", update: "" } }).prompt.first, null);
});

test("splitModelRef keeps slashes inside the model id", () => {
  assert.deepEqual(splitModelRef("openrouter/meta/llama-4"), { provider: "openrouter", modelId: "meta/llama-4" });
  assert.equal(splitModelRef("bad"), undefined);
});

test("a missing file is created with the defaults", () => {
  const directory = scratchDir();
  try {
    const store = new SettingsStore(directory);
    const result = store.load();
    assert.equal(result.error, undefined);
    assert.deepEqual(result.settings, defaultSettings());
    const onDisk = JSON.parse(readFileSync(join(directory, SETTINGS_FILE), "utf8"));
    assert.deepEqual(onDisk, defaultSettings());
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a broken file is reported and left untouched", () => {
  const directory = scratchDir();
  const path = join(directory, SETTINGS_FILE);
  const broken = '{ "trigger": "every-message", }';
  try {
    writeFileSync(path, broken, "utf8");
    const store = new SettingsStore(directory);
    const result = store.load();
    assert.match(result.error ?? "", /not valid JSON/);
    assert.deepEqual(result.settings, defaultSettings());
    assert.equal(readFileSync(path, "utf8"), broken);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a file that fails validation is reported and left untouched", () => {
  const directory = scratchDir();
  const path = join(directory, SETTINGS_FILE);
  const bad = JSON.stringify({ trigger: "whenever" });
  try {
    writeFileSync(path, bad, "utf8");
    const store = new SettingsStore(directory);
    const result = store.load();
    assert.match(result.error ?? "", /trigger must be one of/);
    assert.equal(readFileSync(path, "utf8"), bad);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a good file is read and reports no error", () => {
  const directory = scratchDir();
  try {
    writeFileSync(join(directory, SETTINGS_FILE), JSON.stringify({ trigger: "manual", every: 4 }), "utf8");
    const store = new SettingsStore(directory);
    const result = store.load();
    assert.equal(result.error, undefined);
    assert.equal(result.settings.trigger, "manual");
    assert.equal(result.settings.every, 4);
    assert.equal(store.getError(), undefined);
    assert.equal(store.get().trigger, "manual");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a byte order mark does not break the read", () => {
  const directory = scratchDir();
  try {
    writeFileSync(join(directory, SETTINGS_FILE), `\uFEFF${JSON.stringify({ trigger: "manual" })}`, "utf8");
    const result = new SettingsStore(directory).load();
    assert.equal(result.error, undefined);
    assert.equal(result.settings.trigger, "manual");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
