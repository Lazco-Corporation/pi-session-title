# Changelog

All releases of `@lazco/pi-session-title` are in this file.
The newest release is at the top.

## [0.1.0] - 2026-12-16

### Added

- A model writes a short title for each session, and pi shows it in the `/resume` list.
- 4 triggers: after each answer, on the first prompt, on each N prompts, or only on `/title`.
  The default `agent-settled` writes a placeholder from the first prompt at once, and the first answer replaces it.
- A session that has a title keeps it until its subject changes.
  The model answers `KEEP` when the title still fits.
- `model` picks the title model, so a small, fast model can write the titles.
  A model that is missing or has no authentication falls back to the session model.
- `maxTitleWidth` caps the title in terminal columns, so a CJK character counts as 2.
- `thinking` sets a reasoning level for the placeholder, the first title, and the update check.
- `prompt` replaces the built-in prompts, with variables such as `{{conversation}}` and `{{currentTitle}}`.
- A name that you set with `/name` or `pi --name` locks the session, and automatic titles stop there.
- `setTerminalTitle` and `terminalTitleFormat` write the title into the terminal window.
- `/title` writes a title now, `/title unlock` lifts the lock, `/title reload` reads the settings again, and `/title path` shows the settings file.

[0.1.0]: https://github.com/Lazco-Corporation/pi-session-title/releases/tag/v0.1.0
