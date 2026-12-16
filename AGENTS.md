# AGENTS.md

`@lazco/pi-session-title` is a pi extension that names each session with a short title from a model.
It reads one settings file, `session-title.json` in the pi agent directory, and adds the `/title` command.
The user picks the title model and the trigger, the moment when a title is written.

## Commands

| Command | What it does |
| --- | --- |
| `bun install` | Install the dependencies. |
| `bun run check` | Type-check. |
| `bun run test` | Run the unit and end-to-end tests under node. |
| `npm run release -- <bump>` | Cut a release. See **Release** below. |

The package ships TypeScript source, so there is no build step.

## Layout

All source sits under `src/`.

| File | What it holds |
| --- | --- |
| `index.ts` | the pi events, the `/title` command, and the terminal window title |
| `config.ts` | the settings: their shape, defaults, and validation, and the file store that never overwrites a broken file |
| `state.ts` | the rename lock, the placeholder flag, the prompt count, and the decision whether a trigger runs |
| `conversation.ts` | the user and assistant text that the title model reads, capped by `maxInputChars` |
| `generate.ts` | the built-in prompts, the model choice, the model call, and the parser that refuses a reply that is not a title |
| `template.ts` | the `{{name}}` fill of the prompts and the window title format |
| `width.ts` | the title width in terminal columns, and the cut to that width |

The README is the page for users.
`docs/settings.md` and `docs/how-it-works.md` hold the details that the README links to.
Update them with every change that a user can see.

## Testing

Each module in `src/` has a test file in `test/`.
`test/extension.test.ts` drives `index.ts` with a fake pi.
`test/e2e.test.ts` runs the pi CLI from `node_modules` against a local HTTP server that acts as the provider.

Every change to the behavior also needs a manual run in Pi-Bolt inside tmux.
Load the extension with `pi-bolt --no-extensions -e <path to src/index.ts>`, and once with all installed extensions.

## Dependencies

Read `docs/packages.md` in the installed `@earendil-works/pi-coding-agent` before you add a dependency.

- A package that pi bundles goes in `peerDependencies` with a `"*"` range. Never bundle one.
- Any other runtime dependency goes in `dependencies`.

## Release

`npm version` owns the version number.
Never edit the `version` field in `package.json` by hand.

Every release has a `CHANGELOG.md` entry, and the GitHub release shows that entry.
Cut a release from `main` in this order:

1. Add a `## [<version>] - <YYYY-MM-DD>` section at the top of `CHANGELOG.md`, below the intro.
2. Add a `[<version>]: <compare-url>` link at the bottom of `CHANGELOG.md`.
3. Commit the entry and push `main`.
4. Run the release command:

```bash
npm run release -- <bump>
```

`<bump>` is `patch`, `minor`, `major`, `prepatch`, `preminor`, `premajor`, `prerelease`, or an exact version such as `<MAJOR>.<MINOR>.<PATCH>`.
Add `--dry-run` to run every check and print the plan without a change.

The script refuses to start unless the branch is `main`, the working tree is clean, `main` agrees with its upstream, and `npm run check` and `npm run test` pass.
It then runs `npm version <bump>`, refuses a version that has no `CHANGELOG.md` section or is already on npm, and pushes `main` and the `v<version>` tag.
If a step after the bump fails, it resets to the starting commit and deletes only the tag that this run created.

A push of a `v*` tag starts `release-npm.yml`.
The workflow refuses a tag that `main` does not hold.
It then reads the `CHANGELOG.md` section for the version, installs, type-checks, tests, reads `NPM_TOKEN` from Infisical, and publishes with provenance.
Last, it creates the GitHub release with the `CHANGELOG.md` section, followed by the notes that GitHub generates.
A missing section stops the workflow before the publish.
A version with a `-` goes to the `next` dist-tag. A normal version goes to `latest`.

The workflow needs this one-time setup:

1. The Infisical project `lazco-pi-session-title`, env `prod`, path `/ci`, with `NPM_TOKEN`.
2. The repo variable `INFISICAL_CI_IDENTITY_ID`.
3. The Infisical machine identity, bound to this repo.

### Pick the bump

- `patch` for a fix only.
- `minor` for new user-facing behavior, such as a new setting or command.
- `major` for a change that breaks a user setup.

### Write the changelog entry

- Write only changes that a user can see. Leave out CI, tests, and refactors.
- Group the items under `### Added`, `### Changed`, `### Fixed`, `### Removed`, or `### Docs`.
- Put each full sentence on its own line.
