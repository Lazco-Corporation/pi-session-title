# Settings

The settings file is `~/.pi/agent/session-title.json`.
Run `/title path` inside pi to see the exact path.
After you edit the file, run `/title reload`, or start a new session.

## Fields

Every field is optional.
A field that you leave out keeps its default.
A number outside its range is moved to the nearest limit.

| Field | Default | What it does |
|---|---|---|
| `enabled` | `true` | Set to `false` to turn the extension off without removing it. |
| `model` | `null` | The title model, as `"provider/modelId"`. `null` uses the session model. See [Choose a model](#choose-a-model). |
| `trigger` | `"agent-settled"` | When a title is written. See [Triggers](how-it-works.md#triggers). |
| `every` | `1` | Run once per N prompts, from 1 to 100. Used by `every-message` and `agent-settled`. |
| `language` | see below | The language of the title, in your own words. |
| `lockOnUserRename` | `true` | Stop automatic titles after you rename the session. See [The rename lock](how-it-works.md#the-rename-lock). |
| `maxInputChars` | `4000` | Cap on the conversation text sent to the model, from 200 to 200000. |
| `maxTitleWidth` | `48` | Cap on the title in terminal columns, from 8 to 200. See [Title width](#title-width). |
| `maxOutputTokens` | `128` | Cap on the title reply of the model, from 8 to 4000. Room for reasoning is added on top. |
| `thinking` | see [Reasoning](#reasoning) | How much the model may reason, for each kind of request. |
| `setTerminalTitle` | `false` | Write the title into the terminal window. See [Terminal window title](#terminal-window-title). |
| `terminalTitleFormat` | `"{{title}}"` | The format of the window title. |
| `prompt` | built-in prompts | Your own prompts. See [Custom prompts](#custom-prompts). |

The default `language` is `"Use the user's primary language, keeping technical terms where useful."`
Write any preference, such as `"Traditional Chinese, keep English technical terms"`.

If the file has an error, pi shows one warning and uses the defaults.
The extension never overwrites a file with an error.
Fix the error and run `/title reload`.

## Choose a model

A title is a small job, so a small, fast model is enough.
Set `model` to the provider, a slash, and the model ID:

```json
{
  "model": "anthropic/claude-haiku-4-5"
}
```

Run `/model` in pi to see the IDs that you can use.

If the model does not exist or has no authentication set up, the extension uses the session model.
`/title` tells you when this happens.

## Title width

`maxTitleWidth` counts terminal columns, not characters.
A Chinese, Japanese, or Korean character and an emoji take 2 columns.
A Latin letter, a digit, and a space take 1 column.

The model is told the limit.
A title that is still too wide is cut and ends with `…`.

Set the limit to the room that your session list has.
For example, a list that shows 32 columns before it cuts a name needs this setting:

```json
{
  "maxTitleWidth": 30
}
```

## Reasoning

`thinking` holds one reasoning level for each kind of request:

```json
{
  "thinking": {
    "provisional": "off",
    "first": "medium",
    "update": "medium"
  }
}
```

| Kind | Default | When it is used |
|---|---|---|
| `provisional` | `off` | The placeholder title, written from the prompt alone |
| `first` | `medium` | The first real title, and each `/title` |
| `update` | `medium` | The check if a title still fits |

The levels are `off`, `minimal`, `low`, `medium`, `high`, `xhigh`, and `max`.
A kind that you leave out keeps its default.
Pi sends the level to the provider in the form that the API of the model uses.
A model that does not reason ignores this field.

Reasoning and the title share one token limit.
When a request reasons, the extension adds room for it on top of `maxOutputTokens`.

The defaults come from tests on recorded sessions:

- With `update` on `off`, the model kept a title that no longer fit about 3 times as often as with `medium`. It also more often replied with an explanation in place of a title.
- With `first` on `off`, about 1 title in 5 was wider than the limit.
- With `first` on `low`, about 3 replies in 100 were refused, because the model added its length check to the reply.
- A higher level makes the title arrive later. With a small model, `off` took about 1 second, and `low` and `medium` took about 3 seconds.
- The placeholder is replaced within one answer, so `provisional` stays on `off` to show it at once.

## Custom prompts

`prompt` holds two prompts.
`first` writes a title for a session that has none. It also writes the placeholder and each `/title`.
`update` runs when the session already has a title.
A prompt that is `null` or left out uses the built-in prompt.

```json
{
  "prompt": {
    "first": "Name this session in 4 words or less.\n{{conversation}}",
    "update": "Reply KEEP if \"{{currentTitle}}\" fits, or a new title.\n{{conversation}}"
  }
}
```

When the reply to `update` is the word `KEEP`, the title stays.
An `update` prompt that never asks for `KEEP` writes a new title on each run.

| Variable | Value |
|---|---|
| `{{conversation}}` | The user and assistant text, capped by `maxInputChars` |
| `{{firstMessage}}` | Your first prompt |
| `{{currentTitle}}` | The current title, or `(none)` |
| `{{cwd}}` | The working directory |
| `{{language}}` | The `language` setting |
| `{{maxTitleWidth}}` | The `maxTitleWidth` setting |

A variable name that does not exist stays in the text as it is, so you can see the typo.

The extension removes quotes, a `Title:` or `New:` prefix, a Markdown heading mark, and a trailing period from the reply.
Your prompt does not have to ask for that.

A reply that is not a title is refused, and the session keeps its title.
These replies are refused:

- A reply of more than one line.
- A reply that holds a full sentence.
- A reply more than 2 times wider than `maxTitleWidth`.

## Terminal window title

Pi writes `π - <name> - <folder>` into the terminal window title, and has no setting to change it.
Set `setTerminalTitle` to `true` to write your own format over it:

```json
{
  "setTerminalTitle": true,
  "terminalTitleFormat": "{{title}} · {{folder}}"
}
```

| Variable | Value |
|---|---|
| `{{title}}` | The session name, or the folder name when the session has no name yet |
| `{{folder}}` | The name of the working directory |
| `{{cwd}}` | The full path of the working directory |

| Format | Window title |
|---|---|
| `"{{title}}"` | `Fix login redirect loop` |
| `"{{title}} · {{folder}}"` | `Fix login redirect loop · my-app` |
| `"π - {{title}} - {{folder}}"` | `π - Fix login redirect loop - my-app` |

This works only in the interactive terminal mode.
A new session shows pi's own window title until the placeholder title arrives.
