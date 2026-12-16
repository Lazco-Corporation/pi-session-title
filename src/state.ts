import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { RequestKind, Settings } from "./config.ts";

/**
 * The bookkeeping that decides whether a trigger actually runs.
 *
 * Four things live here: how many prompts have passed, whether the user has
 * taken the name over, whether the current title is only a placeholder, and
 * whether a request is already in flight.
 */

/** Custom session entry type. It carries this extension's state across runs. */
export const STATE_ENTRY_TYPE = "session-title:state";

export interface StateEntryData {
  /** Written whenever this extension sets a title. */
  autoTitle?: string;
  /** True when that title is a placeholder written before the first answer. */
  provisional?: boolean;
  /** Written whenever the lock is decided on purpose. */
  locked?: boolean;
}

export interface RestoredState {
  locked: boolean;
  /**
   * True when the session holds a lock decision that was made on purpose.
   *
   * An explicit decision, such as `/title unlock`, must survive a restart. Any
   * guess made from the session name has to yield to it.
   */
  explicit: boolean;
  /** The last title this extension wrote, so a rename by the user stands out. */
  lastAutoTitle: string | undefined;
  /** True when that title is still the placeholder. */
  provisional: boolean;
}

/**
 * Fold this extension's own entries back into memory.
 *
 * The newest entry of each kind wins, so `/title unlock` after a `/name`
 * leaves the session unlocked when it is opened again.
 */
export function readState(entries: readonly SessionEntry[]): RestoredState {
  let locked = false;
  let explicit = false;
  let lastAutoTitle: string | undefined;
  let provisional = false;
  for (const entry of entries) {
    if (entry.type !== "custom" || entry.customType !== STATE_ENTRY_TYPE) continue;
    const data = entry.data as StateEntryData | undefined;
    if (typeof data?.locked === "boolean") {
      locked = data.locked;
      explicit = true;
    }
    if (typeof data?.autoTitle === "string") {
      lastAutoTitle = data.autoTitle;
      provisional = data.provisional === true;
    }
  }
  return { locked, explicit, lastAutoTitle, provisional };
}

export class TitleState {
  /** The last title this extension set. Used to spot a rename by the user. */
  private lastAutoTitle: string | undefined;
  private provisional = false;
  private locked = false;
  private running = false;
  /** The prompt count when a settled run last asked for a title. */
  private settledPromptCount = 0;

  reset(): void {
    this.lastAutoTitle = undefined;
    this.provisional = false;
    this.locked = false;
    this.running = false;
    this.settledPromptCount = 0;
  }

  /**
   * Take over the state of a session that an earlier process left.
   *
   * A session that already has a real title counts as checked up to its last
   * prompt. A run that a notification starts after a resume then leaves the
   * title alone, the same way it does in the process that wrote the title.
   */
  restore(restored: RestoredState, promptCount: number): void {
    this.locked = restored.locked;
    this.lastAutoTitle = restored.lastAutoTitle;
    this.provisional = restored.provisional;
    this.settledPromptCount = restored.lastAutoTitle !== undefined && !restored.provisional ? promptCount : 0;
  }

  isLocked(): boolean {
    return this.locked;
  }

  setLocked(locked: boolean): void {
    this.locked = locked;
  }

  isRunning(): boolean {
    return this.running;
  }

  /** Claim the single generation slot. False means one is already running. */
  tryStart(): boolean {
    if (this.running) return false;
    this.running = true;
    return true;
  }

  finish(): void {
    this.running = false;
  }

  rememberTitle(title: string, provisional: boolean): void {
    this.lastAutoTitle = title;
    this.provisional = provisional;
  }

  /** True while the title is the placeholder that the first answer has to replace. */
  isProvisional(): boolean {
    return this.provisional;
  }

  getSettledPromptCount(): number {
    return this.settledPromptCount;
  }

  rememberSettledRun(promptCount: number): void {
    this.settledPromptCount = promptCount;
  }

  /**
   * Decide whether a name change came from the user.
   *
   * Pi reports every name change the same way, whether it came from `/name` or
   * from this extension. Comparing against the last title this extension set
   * is what separates the two.
   */
  isForeignName(name: string | undefined): boolean {
    if (name === undefined || name.length === 0) return false;
    return name !== this.lastAutoTitle;
  }
}

export interface DecisionInput {
  settings: Settings;
  state: TitleState;
  currentName: string | undefined;
  /**
   * Which exchange this is, counted from the session file.
   *
   * `before_agent_start` adds one for the prompt that has not been stored
   * yet, so both triggers agree on what the current exchange number is.
   */
  exchangeCount: number;
}

export interface PromptDecisionInput extends DecisionInput {
  /**
   * True when a person can see the session list while the agent works.
   * Only then is a placeholder worth a model call.
   */
  watched: boolean;
}

export type Decision =
  | { run: true; kind: RequestKind }
  | { run: false; reason?: string };

const BUSY: Decision = { run: false, reason: "A title is already being written." };
const LOCKED: Decision = { run: false, reason: "This session was renamed by hand. Use /title to override." };

function hasName(name: string | undefined): boolean {
  return name !== undefined && name.length > 0;
}

/** Should a new prompt start a title? Called from `before_agent_start`. */
export function decideOnPrompt(input: PromptDecisionInput): Decision {
  const { settings, state, currentName, exchangeCount, watched } = input;
  if (!settings.enabled) return { run: false, reason: "The extension is turned off." };
  if (settings.trigger === "manual") return { run: false };
  if (state.isLocked()) return LOCKED;
  if (state.isRunning()) return BUSY;

  if (settings.trigger === "agent-settled") {
    // The real title waits for the answer, and a long first task can take many
    // minutes. A placeholder keeps the session from sitting unnamed until then.
    if (watched && !hasName(currentName)) return { run: true, kind: "provisional" };
    return { run: false };
  }

  if (settings.trigger === "first-message") {
    // A resumed session that already has a name keeps it.
    if (hasName(currentName) || exchangeCount !== 1) return { run: false };
    return { run: true, kind: "first" };
  }

  if (exchangeCount % settings.every !== 0) return { run: false };
  return { run: true, kind: hasName(currentName) ? "update" : "first" };
}

/** Should a settled agent run start a title? Called from `agent_settled`. */
export function decideOnSettled(input: DecisionInput): Decision {
  const { settings, state, currentName, exchangeCount } = input;
  if (!settings.enabled) return { run: false, reason: "The extension is turned off." };
  if (settings.trigger !== "agent-settled") return { run: false };
  if (state.isLocked()) return LOCKED;
  if (state.isRunning()) return BUSY;

  // A run that a notification started brings no new request from the user,
  // so the subject of the session cannot have changed.
  if (exchangeCount <= state.getSettledPromptCount()) return { run: false };

  // A placeholder was written without the answer, so the first answer
  // replaces it, whatever `every` says.
  if (state.isProvisional()) return { run: true, kind: "first" };

  if (exchangeCount % settings.every !== 0) return { run: false };
  return { run: true, kind: hasName(currentName) ? "update" : "first" };
}

/**
 * Should `/title` run?
 *
 * It ignores the trigger, the lock, and the exchange count, because the user
 * asked for it directly. A request already in flight still stops it.
 *
 * The user asked for a title, so the model writes one. It does not get to
 * answer that the old title still fits.
 */
export function decideOnManual(input: Pick<DecisionInput, "settings" | "state">): Decision {
  const { settings, state } = input;
  if (!settings.enabled) return { run: false, reason: "The extension is turned off. Set enabled to true." };
  if (state.isRunning()) return BUSY;
  return { run: true, kind: "first" };
}
