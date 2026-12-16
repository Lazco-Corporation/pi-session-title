import assert from "node:assert/strict";
import { test } from "node:test";
import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import { defaultSettings, type Settings } from "../src/config.ts";
import { decideOnManual, decideOnPrompt, decideOnSettled, readState, STATE_ENTRY_TYPE, TitleState } from "../src/state.ts";

function withSettings(overrides: Partial<Settings>): Settings {
  return { ...defaultSettings(), ...overrides };
}

function stateEntry(data: Record<string, unknown>): SessionEntry {
  return { type: "custom", customType: STATE_ENTRY_TYPE, id: "x", timestamp: "", data } as unknown as SessionEntry;
}

test("an empty session restores to unlocked and undecided", () => {
  assert.deepEqual(readState([]), { locked: false, explicit: false, lastAutoTitle: undefined, provisional: false });
});

test("the newest lock entry wins and counts as a decision", () => {
  assert.deepEqual(readState([stateEntry({ locked: true })]), { locked: true, explicit: true, lastAutoTitle: undefined, provisional: false });
  assert.equal(readState([stateEntry({ locked: true }), stateEntry({ locked: false })]).locked, false);
  assert.equal(readState([stateEntry({ locked: false }), stateEntry({ locked: true })]).locked, true);
});

test("the newest auto title wins and is not a lock decision", () => {
  const restored = readState([stateEntry({ autoTitle: "first" }), stateEntry({ autoTitle: "second" })]);
  assert.equal(restored.lastAutoTitle, "second");
  assert.equal(restored.explicit, false);
  assert.equal(restored.locked, false);
});

test("another extension's custom entry is ignored", () => {
  const other = { type: "custom", customType: "other", id: "x", timestamp: "", data: { locked: true } } as unknown as SessionEntry;
  assert.deepEqual(readState([other]), { locked: false, explicit: false, lastAutoTitle: undefined, provisional: false });
});

/**
 * A title written in an earlier process must still be recognised as our own,
 * or a resumed session would lock itself out on the name it just wrote.
 */
test("a restored auto title is not treated as a rename", () => {
  const state = new TitleState();
  state.restore(readState([stateEntry({ autoTitle: "Rust CSV parser" })]), 1);
  assert.equal(state.isForeignName("Rust CSV parser"), false);
  assert.equal(state.isForeignName("Something the user typed"), true);
});

test("a restored lock is applied", () => {
  const state = new TitleState();
  state.restore(readState([stateEntry({ locked: true })]), 0);
  assert.equal(state.isLocked(), true);
});

test("first-message runs on the first exchange only", () => {
  const settings = withSettings({ trigger: "first-message" });
  const state = new TitleState();
  assert.equal(decideOnPrompt({ settings, state, currentName: undefined, exchangeCount: 1, watched: true }).run, true);
  assert.equal(decideOnPrompt({ settings, state, currentName: undefined, exchangeCount: 2, watched: true }).run, false);
});

test("first-message leaves a session that already has a name alone", () => {
  const settings = withSettings({ trigger: "first-message" });
  const state = new TitleState();
  assert.equal(decideOnPrompt({ settings, state, currentName: "Kept name", exchangeCount: 1, watched: true }).run, false);
});

test("every-message runs on every prompt", () => {
  const settings = withSettings({ trigger: "every-message" });
  const state = new TitleState();
  for (const exchangeCount of [1, 2, 3]) {
    assert.equal(decideOnPrompt({ settings, state, currentName: "anything", exchangeCount, watched: true }).run, true);
  }
});

test("every-message with every 2 runs on the second and fourth prompt", () => {
  const settings = withSettings({ trigger: "every-message", every: 2 });
  const state = new TitleState();
  const results = [1, 2, 3, 4].map((exchangeCount) =>
    decideOnPrompt({ settings, state, currentName: undefined, exchangeCount, watched: true }).run,
  );
  assert.deepEqual(results, [false, true, false, true]);
});

/**
 * A new process per prompt is what `pi -p -c` does. The count comes from the
 * session, so a fresh state object must not restart the cycle.
 */
test("every survives a restart because the count comes from the session", () => {
  const settings = withSettings({ trigger: "every-message", every: 2 });
  const results = [1, 2, 3, 4].map((exchangeCount) =>
    decideOnPrompt({ settings, state: new TitleState(), currentName: undefined, exchangeCount, watched: true }).run,
  );
  assert.deepEqual(results, [false, true, false, true]);
});

test("first-message does not fire again after a restart mid-session", () => {
  const settings = withSettings({ trigger: "first-message" });
  assert.equal(
    decideOnPrompt({ settings, state: new TitleState(), currentName: undefined, exchangeCount: 4, watched: true }).run,
    false,
  );
});

/**
 * The real title waits for the answer, and a long first task can take many
 * minutes. Until then the list would show a session with no name.
 */
test("agent-settled writes a placeholder on a prompt while the session has no name", () => {
  const settings = withSettings({ trigger: "agent-settled" });
  const state = new TitleState();
  assert.deepEqual(decideOnPrompt({ settings, state, currentName: undefined, exchangeCount: 1, watched: true }), { run: true, kind: "provisional" });
  assert.equal(decideOnPrompt({ settings, state, currentName: "Has a name", exchangeCount: 2, watched: true }).run, false);
  // Nobody watches the list of a print-mode run, so the call would be wasted.
  assert.equal(decideOnPrompt({ settings, state, currentName: undefined, exchangeCount: 1, watched: false }).run, false);
});

test("agent-settled writes the first title, then asks whether the title still fits", () => {
  const settings = withSettings({ trigger: "agent-settled" });
  const state = new TitleState();
  assert.deepEqual(decideOnSettled({ settings, state, currentName: undefined, exchangeCount: 1 }), { run: true, kind: "first" });
  assert.deepEqual(decideOnSettled({ settings, state, currentName: "Named", exchangeCount: 2 }), { run: true, kind: "update" });
});

test("a placeholder is replaced by the first answer, whatever every says", () => {
  const settings = withSettings({ trigger: "agent-settled", every: 5 });
  const state = new TitleState();
  state.rememberTitle("Placeholder", true);
  assert.deepEqual(decideOnSettled({ settings, state, currentName: "Placeholder", exchangeCount: 1 }), { run: true, kind: "first" });
});

/**
 * A subagent notification or a tracker comment settles the agent again with
 * no new prompt. The subject of the session did not change, so neither may
 * the title.
 */
test("a settled run with no new prompt leaves the title alone", () => {
  const settings = withSettings({ trigger: "agent-settled" });
  const state = new TitleState();
  assert.equal(decideOnSettled({ settings, state, currentName: "Named", exchangeCount: 2 }).run, true);
  state.rememberSettledRun(2);
  assert.equal(decideOnSettled({ settings, state, currentName: "Named", exchangeCount: 2 }).run, false);
  assert.equal(decideOnSettled({ settings, state, currentName: "Named", exchangeCount: 3 }).run, true);
});

test("every counts prompts, so a prompt count that stands still runs once", () => {
  const settings = withSettings({ trigger: "agent-settled", every: 2 });
  const state = new TitleState();
  const runs = [1, 2, 2, 2, 3, 4].map((exchangeCount) => {
    const decision = decideOnSettled({ settings, state, currentName: "Named", exchangeCount });
    if (decision.run) state.rememberSettledRun(exchangeCount);
    return decision.run;
  });
  assert.deepEqual(runs, [false, true, false, false, false, true]);
});

test("a resumed session with a real title waits for a new prompt", () => {
  const settings = withSettings({ trigger: "agent-settled" });
  const state = new TitleState();
  state.restore(readState([stateEntry({ autoTitle: "Written earlier" })]), 4);
  assert.equal(decideOnSettled({ settings, state, currentName: "Written earlier", exchangeCount: 4 }).run, false);
  assert.equal(decideOnSettled({ settings, state, currentName: "Written earlier", exchangeCount: 5 }).run, true);
});

test("a resumed session that still has its placeholder gets its first title", () => {
  const settings = withSettings({ trigger: "agent-settled" });
  const state = new TitleState();
  const restored = readState([stateEntry({ autoTitle: "Placeholder", provisional: true })]);
  assert.equal(restored.provisional, true);
  state.restore(restored, 1);
  assert.deepEqual(decideOnSettled({ settings, state, currentName: "Placeholder", exchangeCount: 1 }), { run: true, kind: "first" });
});

test("a real title after a placeholder ends the placeholder", () => {
  const restored = readState([stateEntry({ autoTitle: "Placeholder", provisional: true }), stateEntry({ autoTitle: "Real title" })]);
  assert.equal(restored.lastAutoTitle, "Real title");
  assert.equal(restored.provisional, false);
});

test("every-message writes a first title, then asks whether the title still fits", () => {
  const settings = withSettings({ trigger: "every-message" });
  const state = new TitleState();
  assert.deepEqual(decideOnPrompt({ settings, state, currentName: undefined, exchangeCount: 1, watched: true }), { run: true, kind: "first" });
  assert.deepEqual(decideOnPrompt({ settings, state, currentName: "Named", exchangeCount: 2, watched: true }), { run: true, kind: "update" });
});

test("agent-settled honours every", () => {
  const settings = withSettings({ trigger: "agent-settled", every: 3 });
  const state = new TitleState();
  const results = [1, 2, 3].map((exchangeCount) =>
    decideOnSettled({ settings, state, currentName: undefined, exchangeCount }).run,
  );
  assert.deepEqual(results, [false, false, true]);
});

test("a prompt trigger does not fire on a settled run", () => {
  const settings = withSettings({ trigger: "every-message" });
  const state = new TitleState();
  assert.equal(decideOnSettled({ settings, state, currentName: undefined, exchangeCount: 1 }).run, false);
});

test("manual never runs on its own", () => {
  const settings = withSettings({ trigger: "manual" });
  const state = new TitleState();
  assert.equal(decideOnPrompt({ settings, state, currentName: undefined, exchangeCount: 1, watched: true }).run, false);
  assert.equal(decideOnSettled({ settings, state, currentName: undefined, exchangeCount: 1 }).run, false);
  // The user asked for a title, so the model may not answer that the old one fits.
  assert.deepEqual(decideOnManual({ settings, state }), { run: true, kind: "first" });
});

test("a disabled extension refuses every trigger", () => {
  const settings = withSettings({ enabled: false, trigger: "every-message" });
  const state = new TitleState();
  assert.equal(decideOnPrompt({ settings, state, currentName: undefined, exchangeCount: 1, watched: true }).run, false);
  assert.equal(decideOnSettled({ settings, state, currentName: undefined, exchangeCount: 1 }).run, false);
  assert.equal(decideOnManual({ settings, state }).run, false);
});

test("a locked session stops automatic titles but not /title", () => {
  const settings = withSettings({ trigger: "every-message" });
  const state = new TitleState();
  state.setLocked(true);
  const prompt = decideOnPrompt({ settings, state, currentName: undefined, exchangeCount: 1, watched: true });
  assert.equal(prompt.run, false);
  assert.match(prompt.run ? "" : prompt.reason ?? "", /renamed by hand/);
  assert.equal(decideOnManual({ settings, state }).run, true);
});

test("a running request blocks a second one", () => {
  const settings = withSettings({ trigger: "every-message" });
  const state = new TitleState();
  assert.equal(state.tryStart(), true);
  assert.equal(state.tryStart(), false);
  assert.equal(decideOnPrompt({ settings, state, currentName: undefined, exchangeCount: 1, watched: true }).run, false);
  assert.equal(decideOnManual({ settings, state }).run, false);
  state.finish();
  assert.equal(state.tryStart(), true);
});

test("a title this extension set is not read as a rename", () => {
  const state = new TitleState();
  state.rememberTitle("Fix login redirect", false);
  assert.equal(state.isForeignName("Fix login redirect"), false);
  assert.equal(state.isForeignName("Renamed by hand"), true);
});

test("a cleared name is not read as a rename", () => {
  const state = new TitleState();
  assert.equal(state.isForeignName(undefined), false);
  assert.equal(state.isForeignName(""), false);
});

test("reset clears the remembered title, the lock, the running flag, and the prompt count", () => {
  const settings = withSettings({ trigger: "first-message" });
  const state = new TitleState();
  state.setLocked(true);
  state.tryStart();
  state.rememberTitle("old", true);
  state.rememberSettledRun(7);
  state.reset();
  assert.equal(state.isProvisional(), false);
  assert.equal(state.getSettledPromptCount(), 0);
  assert.equal(state.isLocked(), false);
  assert.equal(state.isRunning(), false);
  assert.equal(state.isForeignName("old"), true);
  assert.equal(decideOnPrompt({ settings, state, currentName: undefined, exchangeCount: 1, watched: true }).run, true);
});
