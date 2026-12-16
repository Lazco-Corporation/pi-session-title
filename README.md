<div align="center">

# pi-session-title

Pi extension: name each session with a short title from a model you choose, at the time you choose.

[![npm](https://img.shields.io/npm/v/@lazco/pi-session-title)](https://www.npmjs.com/package/@lazco/pi-session-title) [![License](https://img.shields.io/npm/l/@lazco/pi-session-title)](LICENSE)

[Installation](#installation) · [Usage](#usage) · [Settings](#settings) · [Limitations](#limitations)

</div>

[pi](https://github.com/earendil-works/pi) is a coding agent for the terminal.
Without a name, a session shows in the `/resume` list by its first message.
This extension asks a model for a title, such as `Fix login redirect loop`, and sets it as the session name.

## Highlights

- **Titles that stay.** A title changes only when the subject of the session changes, not on each prompt. See [Title updates](docs/how-it-works.md#title-updates).
- **Any model.** Use a small, fast model for titles, or keep the model of the session. See [Choose a model](docs/settings.md#choose-a-model).
- **4 triggers.** Write the title after each answer, on the first prompt, on each N prompts, or only on request. See [Triggers](#triggers).
- **Your names stay.** A name that you set with `/name` or `pi --name` is never replaced. See [The rename lock](docs/how-it-works.md#the-rename-lock).
- **Width in columns.** A CJK character counts as 2 columns, so a Chinese, Japanese, or Korean title fits the list too. See [Title width](docs/settings.md#title-width).
- **No wait.** In the terminal, the title is written in the background, and the model call stops after 30 seconds.

## Installation

You need Node.js 22.19 or newer and pi 0.86.0 or newer.
The extension is tested with pi 1.7.0.

```sh
pi install npm:@lazco/pi-session-title
```

To try it for one run without installing it, run `pi -e npm:@lazco/pi-session-title`.

To check the install, run `pi list`.
The list shows `npm:@lazco/pi-session-title`.

## Usage

Start pi and send a prompt.

1. The session gets a placeholder title from your prompt at once.
2. When the agent finishes its answer, the real title replaces the placeholder.
3. Run `/resume` to see the title in the session list.

To write a new title now, run this inside pi:

```text
/title
```

Pi shows the result:

```text
Session title: Fix login redirect loop
```

| Command | What it does |
|---|---|
| `/title` | Write a new title now. Works also when the session is locked or `trigger` is `manual`. |
| `/title unlock` | Turn automatic titles on again for this session. |
| `/title reload` | Read the settings file again. |
| `/title path` | Show the path of the settings file. |

## Settings

The settings file is `~/.pi/agent/session-title.json`.
The extension writes it with the defaults on the first run.
Run `/title path` to see the exact path.
After you edit the file, run `/title reload`, or start a new session.

Every field is optional.
This example uses a small model and checks the title after each third prompt:

```json
{
  "model": "anthropic/claude-haiku-4-5",
  "trigger": "agent-settled",
  "every": 3
}
```

| Field | Default | What it does |
|---|---|---|
| `enabled` | `true` | Set to `false` to turn the extension off without removing it. |
| `model` | `null` | The title model, as `"provider/modelId"`. `null` uses the session model. |
| `trigger` | `"agent-settled"` | When a title is written. See [Triggers](#triggers). |
| `every` | `1` | Run once per N prompts, from 1 to 100. |
| `language` | your language | The language of the title, in your own words. |
| `maxTitleWidth` | `48` | Cap on the title, in terminal columns. |
| `setTerminalTitle` | `false` | Also write the title into the terminal window. |

See [docs/settings.md](docs/settings.md) for all fields, custom prompts, reasoning levels, and the format of the window title.

If the file has an error, pi shows one warning and uses the defaults.
The extension never overwrites a file with an error.

### Triggers

| Trigger | When the title model runs |
|---|---|
| `agent-settled` | After each answer. The title can use the answer, not only the prompt. This is the default. |
| `first-message` | Once, on the first prompt of a new session. |
| `every-message` | On each prompt, before the answer. |
| `manual` | Only when you run `/title`. |

`agent-settled` and `every-message` also use `every`.
With `"every": 3`, the title model runs on prompt 3, 6, 9, and so on.
See [How titles are written](docs/how-it-works.md) for the details.

## Limitations

- **Your text goes to the title model.** Up to `maxInputChars` of user and assistant text goes to the provider of the title model. Tool calls, tool results, and images are not sent.
- **One extra model call per check.** Each check of the title costs one request to the title model, also when the title stays.
- **A title can stay behind the work.** The model decides if a title still fits, and it can keep a title that you would change. Run `/title` to write a new one.
- **Width is an estimate for rare characters.** The count is exact for CJK, kana, Hangul, full-width forms, and emoji. Combining marks of some scripts and some symbols can count 1 column wrong.
- **`first-message` names new sessions only.** An old session with no name does not get one automatically. Run `/title` for it.
- **One global settings file.** There are no settings for each project.
- **First window title stays with pi.** A new session shows pi's own window title until the placeholder title arrives.
- **One title at a time.** A trigger that fires while a title is being written is skipped, not queued.

## Contributing

To report a bug or ask a question, open an issue on [GitHub](https://github.com/Lazco-Corporation/pi-session-title/issues).
The build, test, and release steps are in [AGENTS.md](AGENTS.md).

## License

[AGPL-3.0-or-later](LICENSE)
