# collapse-diffs

A Claude Code mod that keeps the transcript readable: the diffs Claude Code
draws under `Edit`, `Write` and `Bash` results are collapsed to one line per
file, and a click shows them. Large diffs push the conversation off the screen:
a single Bash call that edits a few files can fill the terminal, and Claude's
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
  working directory when the file is inside it. Below the files the mod keeps
  what Claude Code says about the rest: up to three more changed files it has
  no diff for, a dim `… N more files` for the others, when part of the diff is
  unavailable, and when another command ran in the repository at the same
  time.
- A Bash diff whose `screened` field is set shows its files and never their
  lines: no row opens, and a dim line says the lines are withheld. Where such
  a diff still goes to Claude Code (below), it goes without its lines. A
  host-protocol note in Claude Code's binary says an app that drives Claude
  Code shows such a diff's file names alone. Whether Claude Code's terminal
  does, and whether the field reaches the mod at all, is not yet confirmed
  (see [open questions](docs/architecture.md#open-questions-unverified)).
- Control characters in a shown diff or a file name, such as the escape of a
  colour code, are drawn as visible symbols (`␛`); Windows line ends in a
  file's lines are dropped.
- Where Claude Code draws a result in full, which its types name as the
  `ctrl+o` transcript and `--verbose`, the mod steps aside; not yet confirmed
  live (see [open questions](docs/architecture.md#open-questions-unverified)).
- Drawn as Claude Code draws them:
  - errors (per Claude Code's types, a refusal at the permission dialog counts
    as one);
  - a Bash call marked interrupted, and one whose git step can move the working
    tree (`git checkout`, `stash`, `reset` and the like), which Claude Code
    shows as a bare list of files with its own warning; also a Bash call whose
    command no transcript the mod can read holds (left behind a compaction,
    say), so the mod cannot tell;
  - an `Edit` or `Write` held for review and not written (`staged`), and a
    patch with no hunks or without added or removed lines;
  - a Bash call that changed no file, a result whose shape the mod does not
    know, and every other tool.
- Not collapsed, by design: diffs a command prints itself (`git diff` output in
  stdout) and diffs in permission dialogs.
- What is shown stays shown for the rest of the session; a new session starts
  with everything collapsed (a resumed session: see the open questions).
- When a Bash diff stays drawn in full because the mod could not read its
  command, Claude Code's debug log says why, in lines that start
  `collapse-diffs:`: a transcript read refused or failed, or a call not found.

## How it works

A `ui.render` hook on Claude Code's `ToolResult` component. For `Edit` and
`Write` it draws its own line in place of the result. For `Bash` it checks the
`bashEditDiff` field whole, then hands Claude Code the result without it, so
the command's output is drawn as usual, and adds one line per changed file. A
shown diff is drawn by the mod with a `Code` element in diff format; whether it
is shown is a `$.state` value per result, and per file under Bash. The command
behind a Bash result, which the result does not carry, is read from the
session's transcript, or for a subagent's call from that agent's.

`bashEditDiff` is marked internal in Claude Code's types. Should a release
rename it or change its shape, Bash diffs are shown in full again (a screened
one of a new shape without its lines), and a rename also makes
`npm run typecheck` fail until the mod follows it. Decisions, known
limits and open questions: [docs/architecture.md](docs/architecture.md).

## Development

The dev tools need Node.js and npm.

```sh
npm install
npm test               # claude plugin test .
```

`npm test` and `npm run validate` work on a fresh clone; `npm run typecheck`
needs `.claude-plugin/types/`, which Claude Code writes when it first loads the
mod. Every script, the layout, the loader rules, the test patterns and the
workflow: [docs/development.md](docs/development.md).
