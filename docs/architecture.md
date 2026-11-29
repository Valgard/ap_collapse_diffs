# Architecture

## Overview

The mod is one hook module, `hooks/register.tsx`, listed in
`hooks/hooks.json`. It hooks `ui.render` on the `ToolResult` component, the
block Claude Code draws under a standalone tool row, and handles each result
like this:

1. An errored result, or one with `isExpanded === true`, goes to `next(e)`:
   Claude Code draws it as usual.
2. For `Bash` the mod looks for a `bashEditDiff` with at least one file on a
   call that was not interrupted. For an `Edit` or `Write` that was not held
   for review (`staged`) it builds a fold: the one-line summary, the file
   path, and what a click shows (the `structuredPatch` as unified-diff hunks,
   or a new file's content). If neither applies, the result goes to `next(e)`.
3. `Edit` / `Write`: the mod draws one row, `▸ Added 2 lines, removed 2 lines`
   or `▸ Wrote 3 lines`, and does not call `next`. Open, the same row reads
   `▾ …` and a `Code` element under it draws the diff (`format: 'diff'`, syntax
   colours from `path`) or the new file's content numbered from line 1.
4. `Bash`: the mod calls `next()` with the result minus `bashEditDiff`, so
   Claude Code draws stdout and the rest as usual, and adds one row per file
   under it: `▸ Updated src/run.py +17 -5` (`Created` / `Deleted` / `Updated`,
   the path bold and relative to `$.session.cwd()` when under it, `+N` in the
   theme colour `success` and `-M` in `error`, each only when above 0). A press
   opens that file's diff alone, again drawn with `Code`. A dim
   `… N more files` follows when `moreFiles > 0`, and a dim
   `(a git step in this command can move the working tree)` when `shared` is
   set.
5. Open or closed lives in the `$.state` family `collapse-diffs.isOpen`,
   declared in `types/index.d.ts`. Drawing reads the member, a press flips it
   with `update`. The member id is the `tool_use_id` for an `Edit` or `Write`
   and `<tool_use_id>/<index>` for a file under a Bash result.

All rows the mod draws sit in one box indented by `UNDER_MARK = 2`, so `▸`
stands where Claude Code draws its `⎿`. An open diff is indented by a further
`UNDER_TEXT = 2`, under the text after `▸ `; the `…` and git-step notes start
under that text too.

## Decisions

### 1. Hook `ToolResult`, not `ToolUse`

- **Why:** the tool row (`Update(path)`, `Bash(…)`) stays as Claude Code draws
  it, and for `Bash` the mod can call `next` with a rewritten `output`, so the
  command's own output is still Claude Code's drawing.
- **Rejected:** `ToolUse`, which is the whole row together with its result.

### 2. Filter the structured `bashEditDiff` field

- **Why:** the diffs that crowd the transcript are Claude Code's own, and
  Claude Code attaches them to a Bash result as structured data. Leaving that
  field out removes exactly them.
- **Rejected:** recognising diff text or diff commands (`git diff`, `diff -u`)
  in stdout. Text detection risks swallowing ordinary output.

### 3. Fail open

- Every case the mod does not recognise goes to `next(e)` and is drawn as
  without the mod: another tool, an `output` that is not an object, a shape
  without the fields the mod reads.

### 4. The mod draws open diffs itself, with `Code`

- **Why:** Claude Code draws a Bash call's diffs only all together, with the
  command's output above them; for `Edit` and `Write` its drawing would repeat
  the summary line above its diff. Drawing with `Code` (`format: 'diff'`) gives
  one look across all three tools.
- **Rejected:** letting Claude Code draw the open state: under Bash a click
  then showed every file's diff at once, and under `Edit` / `Write` a separate
  row sat above Claude Code's own drawing.

### 5. State per file under Bash, per call for `Edit` / `Write`

- **Why:** a click on a file's line should open exactly that one diff. An
  `Edit` or `Write` changes one file, so one member per call is enough.
- **Rejected:** one toggle per Bash call that opened every file at once.

### 6. `▸` / `▾` on the same line for every tool

- **Why:** one behaviour across all three tools, a choice made for
  consistency.
- **Rejected:** a separate `▾ hide diff` row above the shown diff.

### 7. Claude Code's own wording, in English

- **Why:** `Added 2 lines, removed 2 lines`, `Wrote 3 lines`,
  `Updated src/run.py +17 -5`, so the transcript reads the same with the mod.
  Singular and plural follow the count, and only the parts that occur are
  named. The git-step note is the mod's own wording.
- **Rejected:** a first sketch in its own style, `✎ src/foo.ts +12 −3` with a
  `[ show diff ]` button.

### 8. Indentation `UNDER_MARK = 2`, found empirically

- The value was read off a screenshot of Claude Code's result rows; no API
  reports where `⎿` stands.

### 9. `$.state`, not module variables or `$.store`

- **Why:** module variables start over when the mod's code reloads; `$.state`
  is held by the host for the session and, per Claude Code's types, survives a
  hot reload. `$.store` would persist across sessions, and a new session
  should start collapsed.

### 10. Pass interrupted, staged and change-free results through

- **Why:** the mod must not hide signals. A collapsed `▸ Added 2 lines` on a
  staged result would read like a successful edit, though the file is
  unchanged. The same holds for a Bash call that was interrupted, and a patch
  of context lines alone has no change to sum up.
- **Rejected:** folding them like any other result, which an earlier version
  did.

## Non-goals

- Diffs a command prints itself, such as `git diff` output in stdout.
- Diffs in permission dialogs: the mod hooks `ToolResult` alone.
- Results of tools other than `Edit`, `Write` and `Bash`.

## Known limits

- `bashEditDiff` is `@internal` in Claude Code's types. A rename shows Bash
  diffs in full again, and `npm run typecheck` fails, which is the signal to
  follow it. Should the hook throw on a changed inner shape, Claude Code's
  types say the engine then draws its own result.
- Files counted in `moreFiles` have no diff to open. `unavailable`, `skipped`
  and `changedFiles` are not read.
- Where a surface does not report `isExpanded`, the mod collapses.
- `UNDER_MARK` is an observed value. If Claude Code moves its result mark, the
  mod's rows no longer line up under it.
- The test kit never paints a surface; how the rows look is checked live only.

## Open questions (unverified)

- Whether Claude Code sets `isExpanded` for the `ctrl+o` transcript and
  `--verbose` in real use. Only the test kit and the types back this.
- Clicks and looks outside the fullscreen layout, and on the desktop (test kit
  only), VS Code and mobile surfaces.
- What a resumed session shows.
- Whether real staged and interrupted results look like the test fixtures.
- Per Claude Code's types, an expanded `ToolGroup` draws its rows' output
  inline, without a `ToolResult`. Whether an `Edit` or a file-changing Bash
  call ever lands in a group is open.
- Windows path separators are not handled: a path is made relative only when
  it starts with the working directory followed by `/`.
