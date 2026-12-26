# Architecture

## Overview

The mod is one hook module, `hooks/register.tsx`, listed in
`hooks/hooks.json`. Its one hook, `ui.render` on the `ToolResult` component
(the block Claude Code draws under a standalone tool row), handles each result
like this:

1. An errored result, or one with `isExpanded === true`, goes to `next(e)`:
   Claude Code draws it as usual. Wherever a result goes to `next(e)`, a
   screened Bash diff goes without its lines (decision 14).
2. `Edit` / `Write`: unless the result was held for review (`staged`), the mod
   builds a fold from a valid `structuredPatch` with added or removed lines,
   or from a new file's content. It draws one row, such as
   `▸ Added 2 lines, removed 2 lines` or `▸ Wrote 3 lines`, and does not call
   `next`. Open, the same row reads `▾ …` and a `Code` element under it draws
   the diff (`format: 'diff'`, syntax colours from `path`) or the new file's
   content numbered from line 1.
3. `Bash`: the mod reads `bashEditDiff` only when every part of it has the
   shape it knows (files, paths, hunks, lines, counts) and the result is
   neither marked interrupted nor `skipped`; otherwise the result goes to
   `next(e)`.
4. It then looks up the call's command in the session's transcripts. Rows
   drawn at the same time share one lookup, a pass at a time (`lookUp`): the
   newest 64 entries of the main transcript (`$.session.messages()`), the
   whole of it for a call they miss, then, for a call still missing, the
   transcripts of the agents its Agent calls name (`agentId`,
   `$.session.messages({ agentId })`): the newest agent first, and the agents
   a subagent spawned right after it, through its transcript, until no call
   is missing. A pass serves the rows waiting as it starts; a row drawn
   meanwhile waits for the next pass, which reads the main transcript again.
   Commands are cached by `tool_use_id`. A call no transcript holds is
   remembered as such, unless a read in that pass failed: then the next draw
   looks again. A refused read, a failed one and a call not found each leave
   a line in the debug log. A command it cannot find, or one with a git step
   that can move the working tree, sends the result to `next(e)` as well.
5. For the rest, the mod first builds everything it draws: one row per file,
   `▸ Updated src/run.py +17 -5` (`Created` / `Deleted` / `Updated`, the path
   bold and relative to `$.session.cwd()` when under it, `+N` in the theme
   colour `success` and `-M` in `error`, each only when above 0), the open
   diffs, and the notes below them. A screened diff's rows are the same
   without `▸` and open nothing. Only then does it call `next()` with the
   result minus `bashEditDiff`, so Claude Code draws stdout and the rest as
   usual, and the mod's rows follow.
6. The notes: up to three changed files Claude Code names without a diff
   (`changedFiles` not among `files`), `… N more files` for the others,
   `(part of the diff is unavailable)` when `unavailable` is set, and Claude
   Code's own note when `shared` is set: another command ran in the repository
   at the same time; for a screened diff,
   `(the lines are withheld: Claude Code screened this diff)`.
7. Every text the mod hands to `Code` or `Text` from a diff, a path or a new
   file passes through `visible`, which draws any control character but tab
   and newline as its Unicode control picture (`␛`, `␍`), a C1 control as
   `�`. For a file's lines (`visibleLines`) a carriage return that ends a line
   is dropped first, as a Windows line end.

Open or closed lives in the `$.state` family `collapse-diffs.isOpen`, declared
in `types/index.d.ts`. Drawing reads a member, which subscribes the row; a
press flips it with `update`. The member id is the `tool_use_id` for an `Edit`
or `Write` and `<tool_use_id>/<index>` for a file under a Bash result.

All rows the mod draws sit in one box indented by `UNDER_MARK = 2`, so `▸`
stands where Claude Code draws its `⎿`. An open diff and the notes are
indented by a further `UNDER_TEXT = 2`, under the text after `▸ `.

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

### 3. Fail open, and decide before handing anything on

- Every case the mod does not recognise goes to `next(e)` and is drawn as
  without the mod: another tool, an `output` that is not an object, a
  `bashEditDiff` of another shape, a Bash call whose command is unknown. A
  screened diff among them goes without its lines (decision 14).
- **Why the whole shape is checked first:** once the mod has called `next`
  with the result minus `bashEditDiff`, a failure in its own rows would leave
  the output drawn with no diff at all, and Claude Code keeps that last `next`
  result. So the mod checks every part of the field before it folds, and
  builds everything it draws before it calls `next`.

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

- **Why:** the line that was clicked is the line that changes, and no extra row
  appears above the diff.
- **Rejected:** a separate `▾ hide diff` row above the shown diff.

### 7. Claude Code's own wording, in English

- **Why:** `Added 2 lines, removed 2 lines`, `Wrote 3 lines`,
  `Updated src/run.py +17 -5`, so the transcript reads the same with the mod.
  Singular and plural follow the count, and only the parts that occur are
  named. The notes on an unavailable part and on a concurrent command are
  Claude Code's words too.
- **The exceptions:** `… N more files` is the mod's own; Claude Code's line
  reads `… +N files changed`. So is
  `(the lines are withheld: Claude Code screened this diff)` (decision 14).
- **Rejected:** a first sketch in its own style, `✎ src/foo.ts +12 −3` with a
  `[ show diff ]` button.

### 8. Indentation `UNDER_MARK = 2`, found empirically

- The value was read off a screenshot of Claude Code's result rows; no API
  reports where `⎿` stands.

### 9. `$.state`, not module variables or `$.store`

- **Why:** module variables start over when the mod's code reloads; `$.state`
  is held by the host for the session and, per Claude Code's types, survives a
  hot reload. `$.store` would persist across sessions, and a new session
  should start collapsed. (The command cache is a module variable on purpose:
  after a reload the transcripts are simply read again.)

### 10. Leave to Claude Code what folding would hide

- **Staged:** a collapsed `▸ Added 2 lines` on a result held for review would
  read like a successful edit, though the file is unchanged.
- **Interrupted:** a cut-off run's diff is partial. A static read of 2.1.332
  suggests such a result carries no file diff at all, so this check is a
  safeguard.
- **A patch with no hunks or no added or removed lines:** there is no change
  to sum up.
- A screened Bash diff is not left to Claude Code as it is; see decision 14.
- **Rejected:** folding them like any other result, which an earlier version
  did.

### 11. Read a Bash call's command from the transcripts

- **Why:** Claude Code shows a git step that can move the working tree
  (`checkout`, `switch`, `stash`, `pull`, `merge`, `rebase`, `reset`,
  `restore`, `clean`, `cherry-pick`, `revert`) as a bare list of files with a
  warning that the changes may be the step's, not edits. It decides that from
  the command, which a `ToolResult` does not carry, so the mod cannot draw the
  warning itself and leaves such a result to Claude Code. The main transcript
  (`$.session.messages()`) holds each of the main conversation's calls by
  `tool_use_id` (per Claude Code's types also in a resumed session, not
  checked live), and a call no transcript holds is left alone.
- **A subagent's calls** are in its own transcript, which the main one does
  not hold: each Agent call there names its agent (`toolUses[].agentId`, per
  Claude Code's types known while the session tracks the run and, from the
  stored record, once the call is answered), and
  `$.session.messages({ agentId })` reads it. A `ToolResult` does not say
  which agent's transcript is in view, so the mod reads agents newest first,
  as a call just made is most likely the newest agent's, and stops once no
  call is missing. The whole main transcript sets that order: the newest 64
  entries, read first, would put the agents they name ahead of every older
  one. A subagent's own Agent calls name the agents it spawned, which are
  read right after it; a refused read (`{ deny }`) is passed over.
- **A pass at a time:** a pass serves the rows waiting as it starts, and a
  row drawn while it runs waits for the next. A call made after a pass read
  its transcript would otherwise be missed by that pass and remembered as
  found nowhere.
- **How:** `simpleCommands` splits the command into simple commands at `;`,
  `&`, `|`, parentheses and newlines outside quotes, removes the quotes, and
  joins lines a backslash continues. `movesTree` skips each one's openers
  (runners such as `sudo` and `env`, shell keywords such as `then`, `do`, `{`
  and `!`), assignments and git's own options, and checks the git subcommand.
  `git commit -m "clean up"` or `npm run clean` is no hit;
  `git -C "my dir" stash` is one.
- A static read of 2.1.332 suggests that a command which is nothing but such a
  git step gets no file diff at all, so the check matters where the step is
  combined with other commands.
- **Rejected:**
  - a hook on `tool.call`, which per Claude Code's types turns off a Bash
    call's move to the background and its live output;
  - recording the command from `PostToolUse` in `$.state`, which an earlier
    version did: after a resume, a mid-session enable or a refused write there
    was no record, and the mod folded such a step without the warning;
  - `gitOperation`, which reports merges and rebases only;
  - finding agents through `$.agent.list()`, which per Claude Code's types
    drops a finished subagent some time after it ends;
  - folding a Bash call whose command no transcript holds, which would fold a
    subagent's git step without Claude Code's warning.

### 12. Control characters drawn as symbols

- **Why:** `Code` and `Text` take tab and newline as their only control
  characters. Any other, such as the escape of a colour code in a test
  snapshot or the carriage return in macOS's `Icon\r`, makes the surface
  refuse the whole row, which would take every row of that result with it.
- **Rejected:** dropping them, which would change what the diff or the name
  says. Only a carriage return that ends a line of a file is dropped, as a
  Windows line end.

### 13. A refused read lasts, a failed one does not; each is logged

- **Refused** (`{ deny }`): passed over, and a call then found nowhere is
  remembered as such. Per Claude Code's types an agent's refusal lasts: not
  one of this session's agents, one in another process, a finished one with
  no transcript saved. Looking again on every redraw would read every
  transcript each time for nothing.
- **Failed** (the read throws: a time limit, an abort, an engine error): it
  says nothing of the calls that transcript holds, so the pass remembers no
  miss and the next draw looks again. The other transcripts are still read,
  and the calls the pass was for stop waiting either way, so a failure holds
  up no later lookup.
- **Logged:** each refusal with its reason, each failure, and each pass that
  ends with calls not found go to the debug log
  (`$.ui.log(…, { to: 'debug' })`, lines that start `collapse-diffs:`). Every
  way a lookup gives up ends the same on screen, a diff drawn in full; the
  log tells them apart.
- **Rejected:** remembering no miss after a refusal as well; a lookup reads
  many transcripts, and a lasting refusal would make every redraw read them
  all again.

### 14. A screened Bash diff: its files, never its lines

- **What:** Bash diffs carry a `screened` field (first seen in 2.1.337;
  2.1.333 diffs lack it). Per a host-protocol note in Claude Code's 2.1.351
  binary, a host shows only the changed files' names, not their lines, where
  it is not `false`. The mod draws such a diff's rows without `▸`, opens none
  of them, draws no `Code`, and adds a note that the lines are withheld. The
  `+N -M` counts stay: they say how much changed, not what.
- **Why the mod draws it:** whether Claude Code's own drawing in the terminal
  heeds the flag is unknown (see open questions). Handed to Claude Code as it
  is, the diff would show all its lines at once should it not heed the flag;
  the mod's usual fold would show them on a press. Drawing the names alone
  withholds the lines either way.
- **Handed on without its lines:** where a screened diff still goes to
  Claude Code — a git step that moves the tree, a call whose command the mod
  cannot find or whose read failed, a view that draws results in full, an
  interrupted or skipped call, a diff of another shape — it goes as a copy:
  each file with its name and its `created` / `deleted` marks, its hunks
  emptied, and nothing else, so lines in a field of another name stay out
  too; the diff without `screened`, as nothing is left to withhold and
  Bash's output schema, which a rewrite is checked against, lacks it. One
  function prepares every `next(e)` of the hook, and the hook's `.catch`
  hands on the same copy when the hook throws or overruns, which Claude Code
  would otherwise do with the result as it came.
- **Any value but `false`:** the field is not in Claude Code's types, only
  named in the comment on `bashEditDiff`, for "the copy sent to clients". A
  value of another shape cannot be read as "not screened", so it counts as
  screened: an exception to decision 3, as failing open here would show
  lines a host withholds.
- **Rejected:** handing a screened diff to Claude Code as it is, as a skipped
  one is; folding it as any other, whose rows open onto the lines; counting
  only `screened === true`.

## Non-goals

- Diffs a command prints itself, such as `git diff` output in stdout.
- Diffs in permission dialogs: the mod hooks `ToolResult` alone.
- Results of tools other than `Edit`, `Write` and `Bash`.

## Known limits

- `bashEditDiff` is `@internal` in Claude Code's types. A rename or a new
  shape shows Bash diffs in full again (a screened one of a new shape
  without its lines); a rename also makes `npm run typecheck` fail, which is
  the signal to follow it.
- `TREE_MOVING` copies Claude Code's list of git subcommands as of 2.1.351
  (as its binary holds it; `git stash` checked live), and `movesTree` reads a
  command more simply than Claude Code's shell parser:
  it does not look inside `$(…)`, here-documents or `bash -c '…'`. A miss
  folds such a step without Claude Code's warning; a false hit only leaves a
  result unfolded.
- Some Bash calls have no command the mod can read, so their diff is drawn
  in full (a screened one without its lines, decision 14): one outside the
  newest 4096 entries of its transcript or left
  behind a compaction; one by an agent whose own Agent call is; one by an
  agent no Agent call names (per Claude Code's types, a fork that no tool
  call starts); and one by an agent whose transcript the session cannot read
  (per Claude Code's types, a workflow run's, or a finished one with none
  saved).
- A subagent's call the cache does not hold costs a read of the main
  transcript, the newest 64 entries and then the whole, and of each agent from
  the newest down to the one that made it: in a session with many agents,
  many reads. Rows drawn together share them; a later call, such as a running
  subagent's next one, costs them again. Each read caches every command in
  it.
- The commands are cached until the mod's code reloads; a reload reads the
  transcripts again.
- A row whose lookup had a failed read is drawn in full (a screened one
  without its lines), and stays so until
  Claude Code draws it again: per Claude Code's types it keeps a
  `ui.render` answer, and the mod does not ask for a redraw, which would
  repeat a failure that lasts on every row.
- A pass runs on the `$` of a row waiting for it, whose `$` calls a
  `ui.render` hook may hold for 30 seconds in all (per Claude Code's types).
  A row waits only for the pass that serves it, but meanwhile spends its own
  hook budget when that pass runs on another row's `$`, as no `$` call of its
  own is in flight. A long pass, in a session with many agents, can therefore
  time rows out; they are drawn in full.
- Removing `bashEditDiff` also removes what Claude Code draws only beside the
  diffs, such as its one-time note that the file list is a convenience view.
  For a command with no output of its own, Claude Code may then draw
  `(No output)` above the mod's rows.
- Changed files beyond the three named are only counted; they have no diff to
  open. An empty created or deleted file opens an empty diff.
- A shown diff or new file is drawn whole, not shortened as Claude Code's
  compact view shortens it. Per Claude Code's types a tree draws at most
  100,000 characters, cuts the rest with a note, and drops rows that no longer
  fit while such a diff is open.
- A change from Windows to Unix line ends shows as removed and added lines
  that read the same, since a line-ending carriage return is dropped.
  Bidirectional and zero-width characters are drawn as they are.
- Where a surface does not report `isExpanded`, the mod collapses.
- `UNDER_MARK` is an observed value. If Claude Code moves its result mark, the
  mod's rows no longer line up under it.
- A path is made relative only when it starts with the working directory
  followed by `/`.
- The test kit never paints a surface; how the rows look is checked live only.
- Of the host-protocol note's three conditions for withholding a diff's
  lines, the mod sees only `screened`, which a `ToolResult`'s `output`
  carries (seen live in 2.1.351). The other two, `rewritten_by_plugin` and
  `screened_by_plugin`, sit in `tool_result_meta`, which a `ToolResult` does
  not carry; a diff withheld for either of them alone folds and opens as any
  other.
- `screened` is not in Claude Code's types, so a change to it fails no
  check. Renamed or dropped, a screened diff folds and opens as any other.
  Reshaped, any value but `false` counts as screened, so every diff then
  draws without its lines, under a note that says Claude Code screened it.
- What Claude Code draws for a screened diff handed on as a copy was seen in
  2.1.351's ctrl+o transcript alone: each file's absolute path and Claude
  Code's note that the list is a convenience view, without counts or lines.
  The test kit checks no rewrite against Bash's output schema; a copy that
  did not fit would, per Claude Code's types, draw nothing.
- A tree of the mod's own that the surface refuses is drawn as Claude Code
  draws the result, outside the mod's reach. A screened diff's rows hold
  names passed through `visible` and counts alone, so this is unlikely.

## Open questions (unverified)

- Whether Claude Code sets `isExpanded` under `--verbose` in real use. For the
  `ctrl+o` transcript it does (seen live in 2.1.351).
- Clicks and looks outside the fullscreen layout, and on the desktop (test kit
  only), VS Code and mobile surfaces.
- What a resumed session shows, and whether its transcript holds every
  earlier Bash call's input.
- Whether a subagent's transcript holds each Bash call's input and names the
  agents it spawned, and whether a resumed session's Agent calls still name
  their agents and their transcripts can still be read, as the types say.
  That a subagent's results reach the mod as `ToolResult` in its
  transcript's view was seen live: its `Edit` and `Write` results fold.
- Whether real staged results look like the test fixtures, and whether real
  interrupted results carry no file list, as a static read of 2.1.332
  suggests.
- Per Claude Code's types, an expanded `ToolGroup` draws its rows' output
  inline, without a `ToolResult`. Whether an `Edit` or a file-changing Bash
  call ever lands in a group is open.
- Whether Windows paths reach the mod with `\` separators.
- Whether Claude Code's own drawing in the terminal heeds `screened`. A
  `ToolResult`'s `output` carries the field, though Claude Code's types name
  it only for "the copy sent to clients" (seen live in 2.1.351: `screened`
  beside `files`, `moreFiles` and `changedFiles`). No Bash diff seen so far
  had it set to anything but `false`, so the screened rows were seen live
  only in a throwaway copy whose `isScreened` returns `true`.
- Whether the terminal draws the diff of a failed Bash command. Claude
  Code's binary names one, carrying `screened` too, on a message of its own;
  it is not in a `ToolResult`'s `output`, so the mod can neither fold nor
  withhold it.
