import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/**
 * The settings file: its shape, its defaults, and how it is read and written.
 *
 * Validation is written by hand rather than taken from a schema library. The
 * file holds about ten fields, and the extension loads on every process start,
 * so a library would add more parse work than the file is worth.
 */

/** When a title is generated. */
export type Trigger = "first-message" | "every-message" | "agent-settled" | "manual";

/** How hard the title model may think. `off` keeps the reply short and cheap. */
export type Thinking = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

/**
 * What a title request is for.
 *
 * - `provisional`: a placeholder written from the prompt alone, before the answer exists.
 * - `first`: the first real title, or a title the user asked for with `/title`.
 * - `update`: the session has a title, and the model decides whether it still fits.
 */
export type RequestKind = "provisional" | "first" | "update";

/**
 * One thinking level for each kind of request.
 *
 * The kinds do not need the same effort. A placeholder is replaced within one
 * answer, so thinking about it only delays it. A real title has to follow the
 * title rules, and deciding whether an old title still fits is a judgment. A
 * model that does not think gets both wrong.
 */
export type ThinkingSettings = Record<RequestKind, Thinking>;

/** The prompt for a new title and the prompt for an update. `null` means the built-in prompt. */
export interface PromptSettings {
  first: string | null;
  update: string | null;
}

export interface Settings {
  /** Turn the whole extension off without removing it. */
  enabled: boolean;
  /** `"provider/modelId"`, or null to use the model the session already runs. */
  model: string | null;
  trigger: Trigger;
  language: string;
  /** Run once per N events. Only used by `every-message` and `agent-settled`. */
  every: number;
  /** Stop automatic titles for a session after the user renames it with `/name`. */
  lockOnUserRename: boolean;
  /** Cap on the conversation text handed to the model. */
  maxInputChars: number;
  /** Cap on the finished title, in terminal columns. A CJK character takes two. */
  maxTitleWidth: number;
  /** Cap on the title reply from the model. Room for thinking is added on top. */
  maxOutputTokens: number;
  thinking: ThinkingSettings;
  /** Also write the title into the terminal window title. TUI mode only. */
  setTerminalTitle: boolean;
  /**
   * How that window title reads.
   *
   * Pi writes `π - <name> - <folder>` and offers no way to turn it off, so
   * taking the title over means writing the whole string, prefix included.
   * Variables: `{{title}}`, `{{folder}}`, `{{cwd}}`.
   */
  terminalTitleFormat: string;
  prompt: PromptSettings;
}

export const TRIGGERS: readonly Trigger[] = ["first-message", "every-message", "agent-settled", "manual"];
const THINKING_LEVELS: readonly Thinking[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

export const SETTINGS_FILE = "session-title.json";

export function defaultSettings(): Settings {
  return {
    enabled: true,
    model: null,
    trigger: "agent-settled",
    language: "Use the user's primary language, keeping technical terms where useful.",
    every: 1,
    lockOnUserRename: true,
    maxInputChars: 4000,
    maxTitleWidth: 48,
    maxOutputTokens: 128,
    thinking: { provisional: "off", first: "medium", update: "medium" },
    setTerminalTitle: false,
    terminalTitleFormat: "{{title}}",
    prompt: { first: null, update: null },
  };
}

export class ValidationError extends Error {}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function boolField(value: unknown, field: string, fallback: boolean): boolean {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "boolean") throw new ValidationError(`${field} must be true or false`);
  return value;
}

function clampedInteger(value: unknown, field: string, min: number, max: number, fallback: number): number {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ValidationError(`${field} must be a number`);
  }
  return Math.min(max, Math.max(min, Math.floor(value)));
}

function nullableString(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new ValidationError(`${field} must be text or null`);
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Text that must end up non-empty, because something has to be displayed. */
function textField(value: unknown, field: string, fallback: string): string {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "string") throw new ValidationError(`${field} must be text`);
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

function oneOf<T extends string>(value: unknown, field: string, allowed: readonly T[], fallback: T): T {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new ValidationError(`${field} must be one of ${allowed.join(", ")}`);
  }
  return value as T;
}

function thinkingField(value: unknown, fallback: ThinkingSettings): ThinkingSettings {
  if (value === undefined || value === null) return fallback;
  if (!isPlainObject(value)) {
    throw new ValidationError('thinking must be an object such as { "provisional": "off", "first": "medium", "update": "medium" }');
  }
  return {
    provisional: oneOf(value.provisional, "thinking.provisional", THINKING_LEVELS, fallback.provisional),
    first: oneOf(value.first, "thinking.first", THINKING_LEVELS, fallback.first),
    update: oneOf(value.update, "thinking.update", THINKING_LEVELS, fallback.update),
  };
}

function promptField(value: unknown): PromptSettings {
  if (value === undefined || value === null) return { first: null, update: null };
  if (!isPlainObject(value)) {
    throw new ValidationError('prompt must be an object such as { "first": "...", "update": "..." }');
  }
  return {
    first: nullableString(value.first, "prompt.first"),
    update: nullableString(value.update, "prompt.update"),
  };
}

/**
 * The model field carries a provider and a model id.
 *
 * It is checked here, at load, so a typo is reported against the settings file
 * rather than surfacing later as a silent fall back to the session model.
 */
function modelField(value: unknown): string | null {
  const raw = nullableString(value, "model");
  if (raw === null) return null;
  const slash = raw.indexOf("/");
  if (slash <= 0 || slash === raw.length - 1) {
    throw new ValidationError('model must look like "provider/modelId", for example "anthropic/claude-haiku-4-5"');
  }
  return raw;
}

export function parseSettings(input: unknown): Settings {
  if (!isPlainObject(input)) throw new ValidationError("the file must hold a JSON object");
  const fallback = defaultSettings();
  return {
    enabled: boolField(input.enabled, "enabled", fallback.enabled),
    model: modelField(input.model),
    trigger: oneOf(input.trigger, "trigger", TRIGGERS, fallback.trigger),
    language: textField(input.language, "language", fallback.language),
    every: clampedInteger(input.every, "every", 1, 100, fallback.every),
    lockOnUserRename: boolField(input.lockOnUserRename, "lockOnUserRename", fallback.lockOnUserRename),
    maxInputChars: clampedInteger(input.maxInputChars, "maxInputChars", 200, 200_000, fallback.maxInputChars),
    maxTitleWidth: clampedInteger(input.maxTitleWidth, "maxTitleWidth", 8, 200, fallback.maxTitleWidth),
    maxOutputTokens: clampedInteger(input.maxOutputTokens, "maxOutputTokens", 8, 4000, fallback.maxOutputTokens),
    thinking: thinkingField(input.thinking, fallback.thinking),
    setTerminalTitle: boolField(input.setTerminalTitle, "setTerminalTitle", fallback.setTerminalTitle),
    terminalTitleFormat: textField(input.terminalTitleFormat, "terminalTitleFormat", fallback.terminalTitleFormat),
    prompt: promptField(input.prompt),
  };
}

/** Split `"provider/modelId"`. The id may itself hold slashes. */
export function splitModelRef(reference: string): { provider: string; modelId: string } | undefined {
  const slash = reference.indexOf("/");
  if (slash <= 0 || slash === reference.length - 1) return undefined;
  return { provider: reference.slice(0, slash), modelId: reference.slice(slash + 1) };
}

export interface LoadResult {
  settings: Settings;
  /** Why the file on disk could not be used, when that happened. */
  error?: string;
}

/**
 * Reads and writes the settings file.
 *
 * One rule shapes this class: a file that fails to load is never overwritten.
 * A hand-edited file with a typo must survive the run that found the typo.
 */
export class SettingsStore {
  private readonly path: string;
  private cached: Settings | undefined;
  private loadError: string | undefined;

  constructor(agentDir: string) {
    this.path = join(agentDir, SETTINGS_FILE);
  }

  getPath(): string {
    return this.path;
  }

  getError(): string | undefined {
    return this.loadError;
  }

  get(): Settings {
    if (!this.cached) this.load();
    return this.cached ?? defaultSettings();
  }

  load(): LoadResult {
    if (!existsSync(this.path)) {
      const settings = defaultSettings();
      this.cached = settings;
      this.loadError = undefined;
      // The first run leaves a file behind so the user has something to edit.
      try {
        this.writeFile(settings);
      } catch {
        // A read-only home directory must not stop title generation.
      }
      return { settings };
    }

    let raw: string;
    try {
      raw = readFileSync(this.path, "utf8");
    } catch {
      return this.failed("the settings file could not be read");
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw.replace(/^\uFEFF/, ""));
    } catch {
      return this.failed("the settings file is not valid JSON");
    }

    try {
      const settings = parseSettings(parsedJson);
      this.cached = settings;
      this.loadError = undefined;
      return { settings };
    } catch (error) {
      const detail = error instanceof ValidationError ? error.message : "the settings file has an unexpected shape";
      return this.failed(detail);
    }
  }

  private failed(message: string): LoadResult {
    const settings = defaultSettings();
    this.cached = settings;
    this.loadError = message;
    return { settings, error: message };
  }

  /**
   * Write through a temporary file and rename it into place.
   *
   * A rename is atomic on one file system, so a reader never sees half a file.
   * When the target is a symlink the write follows it, which keeps a dotfile
   * setup working.
   */
  private writeFile(settings: Settings): void {
    const target = resolveWriteTarget(this.path);
    const directory = dirname(target);
    mkdirSync(directory, { recursive: true });
    const temporary = join(directory, `.${SETTINGS_FILE}.${process.pid}.${Date.now()}.tmp`);
    writeFileSync(temporary, `${JSON.stringify(settings, null, 2)}\n`, "utf8");
    renameSync(temporary, target);
  }
}

/**
 * Find the real file a write must land in.
 *
 * `existsSync` looks through a link, so a link whose target does not exist yet
 * reads as missing. A rename onto the link would then replace the link with a
 * plain file. Reading the link by hand keeps it.
 */
function resolveWriteTarget(path: string): string {
  let current = path;
  // A link may point at another link. A small bound stops a link loop.
  for (let hop = 0; hop < 8; hop++) {
    let isLink: boolean;
    try {
      isLink = lstatSync(current).isSymbolicLink();
    } catch {
      return current;
    }
    if (!isLink) {
      try {
        return realpathSync(current);
      } catch {
        return current;
      }
    }
    current = resolve(dirname(current), readlinkSync(current));
  }
  return current;
}
