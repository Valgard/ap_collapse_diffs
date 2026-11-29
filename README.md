# collapse-diffs

A Claude Code mod that keeps the transcript readable: the diffs Claude Code
draws under tool results are collapsed to one line each, and a click shows
them.

## What it collapses

| Tool result                         | Collapsed to                                                                  |
| ----------------------------------- | ----------------------------------------------------------------------------- |
| `Edit`, `Write` on an existing file | `▸ Added 2 lines, removed 2 lines`                                            |
| `Write` creating a file             | `▸ Wrote 120 lines`                                                           |
| `Bash` that changed files           | its own output stays; each changed file becomes `▸ Updated src/run.py +17 -5` |

- Click a collapsed line to show the diff; `▾ hide diff` above it collapses it again.
  Under a Bash result each file opens on its own: a click on its line turns
  `▸` into `▾` and shows that file's diff below it; a second click hides it.
- What is shown stays shown for the rest of the session; a new session starts
  with everything collapsed.
- The full view (`ctrl+o`) always shows everything, as without the mod.
- Errors, refusals and interrupted calls are drawn as Claude Code draws them.

## How it works

A `ui.render` hook on the `ToolResult` component. For `Edit` and `Write` it
draws its own line in place of the result; for `Bash` it hands Claude Code the
result without its `bashEditDiff` field, so the command's output is drawn as
usual, and adds one line per changed file. `bashEditDiff` is marked internal in
Claude Code's types: should a release rename it, Bash diffs are simply shown
again.

## Development

```sh
npm install
npm test            # claude plugin test .
npm run validate    # claude plugin validate .
npm run typecheck   # needs .claude-plugin/types, which Claude Code writes when it loads the mod
npm run lint
npm run format
npm run knip
```
