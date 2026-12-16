import { basename } from "node:path";
import { type ExtensionAPI, type ExtensionContext, getAgentDir } from "@earendil-works/pi-coding-agent";
import { type RequestKind, type Settings, SettingsStore } from "./config.ts";
import { collectTurns, countUserMessages, firstUserText, renderConversation, type Turn } from "./conversation.ts";
import { generateTitle } from "./generate.ts";
import { decideOnManual, decideOnPrompt, decideOnSettled, readState, STATE_ENTRY_TYPE, TitleState } from "./state.ts";
import { fillTemplate } from "./template.ts";

/**
 * Names a pi session with a model.
 *
 * The reference extension this replaces read environment variables, always
 * used the session model, and ran once. This one reads a settings file, lets
 * the user name a cheap model for the job, and lets the user say when it runs.
 */

export default function (pi: ExtensionAPI) {
  const store = new SettingsStore(getAgentDir());
  let settings: Settings = store.load().settings;
  const state = new TitleState();
  /** Set once per session so a broken settings file is reported one time. */
  let warnedAboutSettings = false;

  const warnAboutSettings = (context: ExtensionContext): void => {
    if (warnedAboutSettings) return;
    const error = store.getError();
    if (!error) return;
    warnedAboutSettings = true;
    if (context.hasUI) {
      context.ui.notify(`Session title: ${error}. Defaults are in use, and ${store.getPath()} was left alone.`, "warning");
    }
  };

  /**
   * Write the terminal window title.
   *
   * Pi writes `π - <name> - <folder>` itself and has no setting to stop it, so
   * owning the title means writing over it. That works because pi updates the
   * title synchronously inside `setSessionName` and only then hands the event
   * to extensions, which puts every call here after pi's own write.
   *
   * The one moment pi keeps is the first paint of a brand new session, where
   * it writes last. There is no name to show at that point anyway.
   */
  const applyTerminalTitle = (context: ExtensionContext): void => {
    if (!settings.setTerminalTitle || context.mode !== "tui") return;
    const folder = basename(context.cwd);
    const title = fillTemplate(settings.terminalTitleFormat, {
      title: pi.getSessionName() ?? folder,
      folder,
      cwd: context.cwd,
    });
    if (title.length > 0) context.ui.setTitle(title);
  };

  /**
   * Build the transcript for the title.
   *
   * `before_agent_start` fires before the new prompt reaches the session, so
   * the caller passes it in and it is appended by hand. Without this the first
   * title would be written from an empty conversation.
   */
  const buildVariables = (context: ExtensionContext, pendingPrompt?: string) => {
    const turns: Turn[] = collectTurns(context.sessionManager.getBranch());
    if (pendingPrompt !== undefined && pendingPrompt.trim().length > 0) {
      turns.push({ role: "user", text: pendingPrompt.trim() });
    }
    return {
      conversation: renderConversation(turns, settings.maxInputChars),
      firstMessage: firstUserText(turns),
      currentTitle: pi.getSessionName() ?? "(none)",
      cwd: context.cwd,
    };
  };

  /**
   * Ask for a title and record the answer.
   *
   * `announce` is true only for `/title`, where the user is waiting to hear
   * what happened. Automatic runs stay quiet so they never interrupt.
   */
  const run = async (context: ExtensionContext, kind: RequestKind, pendingPrompt: string | undefined, announce: boolean): Promise<void> => {
    try {
      const variables = buildVariables(context, pendingPrompt);
      if (variables.conversation.length === 0) {
        if (announce && context.hasUI) context.ui.notify("There is nothing to write a title from yet.", "warning");
        return;
      }

      const result = await generateTitle({ settings, context, variables, kind });

      // A request that did not complete is a setup problem, so the user hears
      // about it. A reply that was not a title corrects itself on the next
      // run, so only a user who is waiting hears about that one.
      const worthTelling = announce || result.outcome === "failed";
      if (result.warning && context.hasUI && worthTelling) {
        context.ui.notify(`Session title: ${result.warning}`, "warning");
      }
      if (result.outcome !== "title") return;

      const provisional = kind === "provisional";
      const renamed = result.title !== pi.getSessionName();
      // A title that did not change writes nothing. The entry is still needed
      // when a placeholder turns out to be the real title.
      if (renamed || provisional !== state.isProvisional()) {
        // Remembered before the call, so the event this triggers is not read as
        // a rename by the user. The entry carries that fact into the next run.
        state.rememberTitle(result.title, provisional);
        pi.appendEntry(STATE_ENTRY_TYPE, provisional ? { autoTitle: result.title, provisional: true } : { autoTitle: result.title });
      }
      if (renamed) {
        pi.setSessionName(result.title);
        applyTerminalTitle(context);
      }
      if (announce && context.hasUI) context.ui.notify(`Session title: ${result.title}`, "info");
    } catch (error) {
      if (announce && context.hasUI) {
        context.ui.notify(`Session title failed: ${error instanceof Error ? error.message : String(error)}`, "warning");
      }
    } finally {
      state.finish();
    }
  };

  /**
   * Run an automatic title, waiting only where waiting is the only way.
   *
   * An interactive session must not pay for the title, so the work is left to
   * run on its own and the agent starts at once. Print and JSON mode have no
   * such loop to protect: pi exits as soon as the handlers return, and a
   * detached call is killed mid-flight, which leaves the session unnamed.
   */
  const runAutomatic = async (context: ExtensionContext, kind: RequestKind, pendingPrompt: string | undefined): Promise<void> => {
    if (context.hasUI) {
      void run(context, kind, pendingPrompt, false);
      return;
    }
    await run(context, kind, pendingPrompt, false);
  };

  pi.on("session_start", (_event, context) => {
    state.reset();
    warnedAboutSettings = false;
    // A settings file edited between sessions takes effect without a restart.
    settings = store.load().settings;

    const restored = readState(context.sessionManager.getEntries());
    state.restore(restored, countUserMessages(context.sessionManager.getBranch()));

    // A name this extension did not write belongs to the user. It can arrive
    // from `--name`, from an older pi, or from a `/name` that landed before
    // this extension was listening, and none of those raise an event here.
    // An explicit `/title unlock` outranks this guess.
    if (!restored.explicit && settings.lockOnUserRename && state.isForeignName(pi.getSessionName())) {
      state.setLocked(true);
    }

    applyTerminalTitle(context);
    warnAboutSettings(context);
  });

  pi.on("before_agent_start", async (event, context) => {
    // A run that an extension message started has no prompt from the user to name.
    if (event.messageType === "custom") return;
    // The prompt is not in the session yet, so it is added to the count here.
    const exchangeCount = countUserMessages(context.sessionManager.getBranch()) + 1;
    const decision = decideOnPrompt({ settings, state, currentName: pi.getSessionName(), exchangeCount, watched: context.hasUI });
    if (!decision.run) return;
    if (!state.tryStart()) return;
    await runAutomatic(context, decision.kind, event.prompt);
  });

  pi.on("agent_settled", async (_event, context) => {
    // `/resume` and `/fork` let pi repaint the title after this extension has
    // already run, so the end of a turn is where that drift is corrected.
    applyTerminalTitle(context);

    const exchangeCount = countUserMessages(context.sessionManager.getBranch());
    const decision = decideOnSettled({ settings, state, currentName: pi.getSessionName(), exchangeCount });
    if (!decision.run) return;
    if (!state.tryStart()) return;
    state.rememberSettledRun(exchangeCount);
    await runAutomatic(context, decision.kind, undefined);
  });

  pi.on("session_info_changed", (event, context) => {
    // Pi has just written its own title for this change. This runs after it,
    // so a rename by the user keeps the chosen format too.
    applyTerminalTitle(context);

    if (!settings.lockOnUserRename) return;
    if (!state.isForeignName(event.name)) return;
    // The name was set by something other than this extension, so the user
    // owns it now. The entry keeps that true after a resume.
    state.setLocked(true);
    pi.appendEntry(STATE_ENTRY_TYPE, { locked: true });
  });

  pi.registerCommand("title", {
    description: "Write the session title now (/title, /title unlock, /title reload, /title path)",
    handler: async (args, context) => {
      const argument = args.trim().toLowerCase();

      if (argument === "path") {
        context.ui.notify(store.getPath(), "info");
        return;
      }

      if (argument === "reload") {
        const result = store.load();
        settings = result.settings;
        warnedAboutSettings = false;
        context.ui.notify(
          result.error ? `Reloaded with defaults: ${result.error}` : `Settings reloaded. Trigger: ${settings.trigger}.`,
          result.error ? "warning" : "info",
        );
        return;
      }

      if (argument === "unlock") {
        state.setLocked(false);
        pi.appendEntry(STATE_ENTRY_TYPE, { locked: false });
        context.ui.notify("Automatic titles are on again for this session.", "info");
        return;
      }

      if (argument.length > 0) {
        // A typed argument meant something. Writing a title instead would hide
        // the mistake and look like the argument was accepted.
        context.ui.notify(`Unknown argument "${argument}". Use /title, /title unlock, /title reload, or /title path.`, "warning");
        return;
      }

      warnAboutSettings(context);
      const decision = decideOnManual({ settings, state });
      if (!decision.run) {
        context.ui.notify(decision.reason ?? "A title cannot be written right now.", "warning");
        return;
      }
      if (!state.tryStart()) {
        context.ui.notify("A title is already being written.", "warning");
        return;
      }
      // The user asked and is waiting, so this one is awaited and announced.
      await run(context, decision.kind, undefined, true);
    },
    getArgumentCompletions: (argumentPrefix) => {
      const options = [
        { value: "unlock", label: "unlock", description: "Turn automatic titles back on for this session" },
        { value: "reload", label: "reload", description: "Read the settings file again" },
        { value: "path", label: "path", description: "Show where the settings file lives" },
      ];
      const prefix = argumentPrefix.trim().toLowerCase();
      return options.filter((option) => option.value.startsWith(prefix));
    },
  });
}
