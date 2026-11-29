import { memberOf, read, update } from 'claude-code'
import type { BuiltinToolResults, Register } from 'claude-code'

// Whether a diff is shown: one member per Edit or Write result (its
// tool_use_id) and per changed file under a Bash result (`<tool_use_id>/<n>`).
const isOpen = { plugin: 'collapse-diffs', key: 'isOpen' } as const

type BashDiff = NonNullable<BuiltinToolResults['Bash']['bashEditDiff']>
// One hunk, as Edit's and Write's `structuredPatch` carry it; Bash's diff
// carries the same, which `unifiedDiff(file.hunks)` holds the types to.
type PatchHunk = BuiltinToolResults['Edit']['structuredPatch'][number]

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(item => typeof item === 'string')

const isPatchHunk = (value: unknown): value is PatchHunk =>
  isRecord(value) &&
  typeof value.oldStart === 'number' &&
  typeof value.oldLines === 'number' &&
  typeof value.newStart === 'number' &&
  typeof value.newLines === 'number' &&
  isStrings(value.lines)

const isPatch = (value: unknown): value is PatchHunk[] =>
  Array.isArray(value) && value.every(isPatchHunk)

const countLines = (hunks: readonly PatchHunk[]) => {
  let added = 0
  let removed = 0
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.startsWith('+')) added += 1
      else if (line.startsWith('-')) removed += 1
    }
  }

  return { added, removed }
}

const counted = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`

// Claude Code's own wording: "Added 2 lines, removed 2 lines"; undefined for a
// patch of context lines alone, which has no change to sum up.
const changeSummary = (hunks: readonly PatchHunk[]) => {
  const { added, removed } = countLines(hunks)
  const parts = [
    ...(added > 0 ? [`added ${counted(added, 'line')}`] : []),
    ...(removed > 0 ? [`removed ${counted(removed, 'line')}`] : []),
  ]
  if (parts.length === 0) return undefined
  const text = parts.join(', ')

  return text.charAt(0).toUpperCase() + text.slice(1)
}

// `Code` and `Text` take tab and newline as their only control characters;
// any other (the escape of a colour code, a form feed, a carriage return)
// makes the surface refuse the whole row. `visible` draws each as its Unicode
// control picture (ESC as `␛`, CR as `␍`), a C1 control as `�`.
const CONTROL = new RegExp(
  '[\\u0000-\\u0008\\u000b-\\u001f\\u007f-\\u009f]',
  'g',
)
const visible = (text: string) =>
  text.replace(CONTROL, character => {
    const code = character.charCodeAt(0)
    if (code < 0x20) return String.fromCharCode(0x2400 + code)

    return code === 0x7f ? '␡' : '�'
  })
// The same for a file's lines, where a carriage return that ends a line is a
// Windows line end and is dropped first. A name keeps its own: macOS names a
// folder's custom icon file `Icon\r`.
const visibleLines = (text: string) => visible(text.replace(/\r(?=\n|$)/g, ''))

// A file's hunks as the unified diff `Code` draws under `format: 'diff'`.
const unifiedDiff = (hunks: readonly PatchHunk[]) =>
  hunks
    .map(hunk =>
      [
        `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
        ...hunk.lines.map(visibleLines),
      ].join('\n'),
    )
    .join('\n')

// What an Edit or Write result folds to: its one line, and what a click shows
// under it: the patch as a diff, or a new file's content numbered from 1.
type Fold = { text: string; path: string; source: string; isDiff: boolean }

// Undefined where the result shows nothing to fold, was held for review and
// not written (`staged`: the file is unchanged, which must stay visible), or
// has a shape this mod does not know.
const foldOf = (tool: string, output: unknown): Fold | undefined => {
  if (!isRecord(output) || output.staged === true) return undefined
  if (tool !== 'Edit' && tool !== 'Write') return undefined
  if (typeof output.filePath !== 'string') return undefined
  const path = visible(output.filePath)

  if (tool === 'Write' && output.type === 'create') {
    if (typeof output.content !== 'string') return undefined
    // A final newline ends the last line rather than starting an empty one:
    // 'a\nb\n' is two lines, and `Code` draws no blank last row.
    const source = visibleLines(output.content).replace(/\n$/, '')
    const count = source === '' ? 0 : source.split('\n').length

    return {
      text: `Wrote ${counted(count, 'line')}`,
      path,
      source,
      isDiff: false,
    }
  }

  const patch = output.structuredPatch
  if (!isPatch(patch) || patch.length === 0) return undefined
  const text = changeSummary(patch)

  return text === undefined
    ? undefined
    : { text, path, source: unifiedDiff(patch), isDiff: true }
}

// The file diffs Claude Code draws under a Bash call that changed files, when
// every part of them has the shape this mod reads. `bashEditDiff` is internal
// to Claude Code, so a release may change it; any other shape is drawn by
// Claude Code itself, as is a diff it skipped and a result marked interrupted:
// a cut-off run's diff is partial (in 2.1.332 such a result carries no file
// diff at all, so that check is a safeguard).
const bashDiffOf = (output: unknown): BashDiff | undefined => {
  if (!isRecord(output) || output.interrupted === true) return undefined
  const diff = output.bashEditDiff
  if (!isRecord(diff) || diff.skipped === true) return undefined
  const { files, moreFiles, changedFiles } = diff
  const isKnown =
    Array.isArray(files) &&
    files.length > 0 &&
    files.every(
      file =>
        isRecord(file) &&
        typeof file.filePath === 'string' &&
        isPatch(file.hunks),
    ) &&
    typeof moreFiles === 'number' &&
    (changedFiles === undefined || isStrings(changedFiles))

  return isKnown ? (diff as BashDiff) : undefined
}

// The git subcommands after which Claude Code lists the changed files without
// their diffs and warns they may be the step's, not edits (its list as of
// 2.1.332).
const TREE_MOVING = new Set([
  'checkout',
  'switch',
  'stash',
  'pull',
  'merge',
  'rebase',
  'reset',
  'restore',
  'clean',
  'cherry-pick',
  'revert',
])
// Words that run the command after them.
const RUNNERS = new Set(['sudo', 'command', 'env', 'exec', 'nohup', 'time'])
// git's own options that take the next word as their value.
const GIT_VALUED = new Set(['-C', '-c', '--git-dir', '--work-tree'])

// Whether any shell segment of a command runs such a git step: lines joined
// where a backslash continues them, segments split at `;`, `&`, `|`, newlines
// and parentheses, then runners, assignments and git's own options skipped.
const movesTree = (command: string) =>
  command
    .replace(/\\\r?\n/g, ' ')
    .split(/[;&|\n()]/)
    .some(segment => {
      const words = segment.trim().split(/\s+/)
      const word = (at: number) => words[at] ?? ''
      let at = 0
      while (RUNNERS.has(word(at)) || /^\w+=/.test(word(at))) at += 1
      if (!/(^|\/)git$/.test(word(at))) return false
      at += 1
      while (word(at).startsWith('-')) at += GIT_VALUED.has(word(at)) ? 2 : 1

      return TREE_MOVING.has(word(at))
    })

// Bash commands by tool_use_id, as the transcript holds them. A module
// variable: after a reload the transcript is simply read again.
const commands = new Map<string, string>()

// Claude Code draws a result's rows behind `⎿`, two cells in from the tool
// row's bullet; the mod's rows start there, so `▸` stands where `⎿` would.
const UNDER_MARK = 2
// The width of `▸ `: a shown diff and the notes start under the row's text.
const UNDER_TEXT = 2
// How many changed files without a diff Claude Code names before it counts.
const NAMED_UNLISTED = 3

const relative = (path: string, cwd: string) =>
  visible(path.startsWith(`${cwd}/`) ? path.slice(cwd.length + 1) : path)

export const register: Register = on => {
  on('ui.render', { component: 'ToolResult' }, async ($, e, next) => {
    const { tool, output, isErrored, isExpanded, tool_use_id } = e.props
    // An error reads as Claude Code writes it. `isExpanded` marks a view that
    // draws results in full (per Claude Code's types: the ctrl+o transcript,
    // `--verbose`).
    if (isErrored || isExpanded === true) return next(e)

    const { Box, Button, Code, Text } = $.ui.resolve(e)
    const fold = foldOf(tool, output)

    // An Edit or Write: one file. Its line turns ▸ into ▾ and the mod draws
    // the diff under it, as under a Bash result; Claude Code's own drawing
    // would repeat the line above its diff.
    if (fold !== undefined) {
      const open = memberOf(isOpen, e)
      const isShown = (await read($, open)) === true

      return (
        <Box key="fold" flexDirection="column" paddingLeft={UNDER_MARK}>
          <Button
            key="toggle"
            plain
            onPress={() => update($, open, isShownNow => !isShownNow)}
          >
            <Text dimColor>{isShown ? '▾ ' : '▸ '}</Text>
            {fold.text}
          </Button>
          {isShown && (
            <Box paddingLeft={UNDER_TEXT}>
              {fold.isDiff ? (
                <Code format="diff" source={fold.source} path={fold.path} />
              ) : (
                <Code source={fold.source} path={fold.path} startLine={1} />
              )}
            </Box>
          )}
        </Box>
      )
    }

    const bashDiff = tool === 'Bash' ? bashDiffOf(output) : undefined
    if (bashDiff === undefined) return next(e)

    // A git step that can move the working tree: Claude Code draws such a
    // call as a bare list of files with its own warning, which only it can
    // draw. The command is not among a result's props; the transcript holds
    // it. A call it does not hold (left behind a compaction) is left alone.
    if (!commands.has(tool_use_id)) {
      for (const message of await $.session.messages()) {
        for (const use of message.toolUses) {
          if (use.tool === 'Bash' && typeof use.input.command === 'string') {
            commands.set(use.tool_use_id, use.input.command)
          }
        }
      }
    }
    const command = commands.get(tool_use_id)
    if (command === undefined || movesTree(command)) return next(e)

    // Claude Code draws a command's diffs only all together, so the mod draws
    // each file's under its own row: a press shows that file's diff alone.
    // Everything that reads the diff runs before `next`: once Claude Code has
    // drawn the output without it, a failure here would leave no diff at all.
    const cwd = await $.session.cwd()
    const rows = await Promise.all(
      bashDiff.files.map(async (file, index) => {
        // One member per changed file: `memberOf` keys by `requestId`, so a
        // stand-in `{ requestId }` names the file's member.
        const open = memberOf(isOpen, { requestId: `${e.requestId}/${index}` })
        const isShown = (await read($, open)) === true
        const { added, removed } = countLines(file.hunks)
        const verb = file.created
          ? 'Created'
          : file.deleted
            ? 'Deleted'
            : 'Updated'

        return (
          <Box flexDirection="column">
            <Button
              key={`file-${index}`}
              plain
              onPress={() => update($, open, isShownNow => !isShownNow)}
            >
              <Text dimColor>{isShown ? '▾ ' : '▸ '}</Text>
              {verb} <Text bold>{relative(file.filePath, cwd)}</Text>
              {added > 0 && <Text color="success"> +{added}</Text>}
              {removed > 0 && <Text color="error"> -{removed}</Text>}
            </Button>
            {isShown && (
              <Box paddingLeft={UNDER_TEXT}>
                <Code
                  format="diff"
                  source={unifiedDiff(file.hunks)}
                  path={visible(file.filePath)}
                />
              </Box>
            )}
          </Box>
        )
      }),
    )
    // Changed files Claude Code has no diff for: it names the first few and
    // counts the rest, and says when part of the diff could not be made.
    const listed = new Set(bashDiff.files.map(file => file.filePath))
    const unlisted = (bashDiff.changedFiles ?? [])
      .filter(path => !listed.has(path))
      .slice(0, NAMED_UNLISTED)
    const uncounted = Math.max(0, bashDiff.moreFiles - unlisted.length)
    const indent = ' '.repeat(UNDER_TEXT)
    const notes = [
      ...unlisted.map(path => `${indent}${relative(path, cwd)}`),
      ...(uncounted > 0
        ? [`${indent}… ${counted(uncounted, 'more file')}`]
        : []),
      ...(bashDiff.unavailable === true
        ? [`${indent}(part of the diff is unavailable)`]
        : []),
      // Claude Code's words for `shared`: another command ran meanwhile.
      ...(bashDiff.shared === true
        ? [
            `${indent}(another command ran in this repository at the same time; a change made by either may show under either result)`,
          ]
        : []),
    ].map(note => <Text dimColor>{note}</Text>)

    // The command's own output stays; only the diff part is left out.
    const { bashEditDiff, ...withoutDiff } =
      output as BuiltinToolResults['Bash']
    const drawn = await next({
      ...e,
      props: { ...e.props, output: withoutDiff },
    })

    return (
      <Box flexDirection="column">
        {drawn}
        <Box key="fold" flexDirection="column" paddingLeft={UNDER_MARK}>
          {rows}
          {notes}
        </Box>
      </Box>
    )
  })
}
