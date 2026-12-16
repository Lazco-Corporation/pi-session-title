# How titles are written

This page explains when the extension writes a title, when it keeps a title, and when it leaves your session name alone.
For the settings file, see [settings.md](settings.md).

## Triggers

| Trigger | When the title model runs |
|---|---|
| `agent-settled` | After each answer finishes. The title can use the answer, not only the prompt. This is the default. |
| `first-message` | Once, on the first prompt of a new session. A session that already has a name is skipped. |
| `every-message` | On each prompt, before the answer. |
| `manual` | Only when you run `/title`. |

`every-message` and `agent-settled` also use `every`.
With `"every": 3`, the title model runs on prompt 3, 6, 9, and so on.
The count comes from the session file, so it continues after `pi -c` and `/resume`.

With `agent-settled`, two more rules apply:

- **A placeholder comes first.** In the terminal, a session with no name gets a title from the prompt alone, before the answer. The first answer replaces it, whatever `every` says. Print mode and JSON mode write no placeholder.
- **Only your prompts count.** A run that a subagent notification or another extension starts does not change the title.

In the terminal, the title is written in the background, so the agent starts at once.
In print mode and JSON mode, pi waits for the title before it exits.
The model call stops after 30 seconds.

## Title updates

A session that already has a title does not get a new one on each run.
The model is asked if the title still fits, and it can answer that it does.
Then nothing is written.

The model writes a new title only in these cases:

- The session became a larger job than the title names.
- Most of the session is now about a different subject.
- The title is vague, or it does not match the session.

Follow-up questions, fixes, tests, reviews, and releases of the same work keep the title.

To write a new title yourself, run `/title`.
`/title` does not ask if the old title fits.

## The rename lock

The extension replaces only a name that it wrote itself.
When you rename a session with `/name` or `pi --name`, automatic titles stop for that session.
A session that had a name before you installed the extension is locked in the same way.

The lock is saved in the session file, so it stays after `/resume`.

- To write one title on a locked session, run `/title`.
- To turn automatic titles on again, run `/title unlock`.
- To turn the lock off for all sessions, set `"lockOnUserRename": false`.

## What the title model gets

The extension sends the user and assistant text of the session to the title model, up to `maxInputChars` characters.
Tool calls, tool results, reasoning, and images are not sent.
