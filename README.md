# collapse-diffs

A Claude Code mod that keeps the transcript readable: the diffs Claude Code
draws under `Edit`, `Write` and `Bash` results are collapsed to one line each,
and a click shows them. Large diffs push the conversation off the screen: a
single Bash call that edits a few files can fill the terminal, and Claude's
explanations between the calls get lost.

## Install

Requires Claude Code with the mod API, which is early access and may change
between releases; the mod is developed against 2.1.332. Load it from a clone
for one session:

```sh
claude --plugin-dir <path-to-collapse-diffs>
```

To load it in every session, put the clone's absolute path in
`CLAUDE_CODE_PLUGIN_DIRS` (several paths joined by the platform's path-list
separator), either in the environment Claude Code starts in or in the `env`
block of your user settings.

## What it collapses

| Tool result                            | Collapsed to                                                      |
| -------------------------------------- | ----------------------------------------------------------------- |
| `Edit`, or `Write` on an existing file | `▸ Added 2 lines, removed 2 lines`                                |
| `Write` creating a file                | `▸ Wrote 120 lines`                                               |
| `Bash` that changed files              | its output stays; each file becomes `▸ Updated src/run.py +17 -5` |

- A click on a collapsed line turns its `▸` into `▾` on the same line and shows
  the diff below it, or a new file's content with line numbers. A second click
  hides it again.
- Under a Bash result each changed file has its own line and opens on its own.
  It reads `Created`, `Deleted` or `Updated`, with the path relative to the
  working directory when the file is inside it. A dim `… N more files` counts
  files Claude Code reports without a diff, and a dim note marks a command
  whose git step can move the working tree.
- Where Claude Code draws a result in full, which its types name as the
  `ctrl+o` transcript and `--verbose`, the mod steps aside; not yet confirmed
  live (see [open questions](docs/architecture.md#open-questions-unverified)).
- Drawn as Claude Code draws them: errors (a refusal at the permission dialog
  counts as one), an interrupted Bash call, an `Edit` or `Write` held for
  review and not written (`staged`), a patch without added or removed lines, a
  Bash call that changed no file, and every other tool.
- Not collapsed, by design: diffs a command prints itself (`git diff` output in
  stdout) and diffs in permission dialogs.
- What is shown stays shown for the rest of the session; a new session starts
  with everything collapsed.

## How it works

A `ui.render` hook on Claude Code's `ToolResult` component. For `Edit` and
`Write` it draws its own line in place of the result. For `Bash` it hands
Claude Code the result without its `bashEditDiff` field, so the command's
output is drawn as usual, and adds one line per changed file. A shown diff is
drawn by the mod with a `Code` element in diff format; whether it is shown is
a `$.state` value per result, and per file under Bash.

`bashEditDiff` is marked internal in Claude Code's types: should a release
rename it, Bash diffs are shown in full again, and `npm run typecheck` fails
until the mod follows the rename. Decisions, known limits and open questions:
[docs/architecture.md](docs/architecture.md).

## Development

The dev tools need Node.js and npm.

```sh
npm install
npm test               # claude plugin test .
npm run validate       # claude plugin validate .
npm run typecheck      # tsc -p .
npm run lint           # eslint .
npm run format         # prettier --write .
npm run format:check   # prettier --check .
npm run knip           # unused files, exports and dependencies
```

`npm run typecheck` needs `.claude-plugin/types/`, which Claude Code writes
when it first loads the mod; `npm test` and `npm run validate` work without
it. Layout, loader rules, test patterns and workflow:
[docs/development.md](docs/development.md).
