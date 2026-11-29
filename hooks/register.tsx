import { memberOf, read, update } from 'claude-code'
import type { BuiltinToolResults, Register } from 'claude-code'

// Per tool result, keyed by its tool_use_id: whether its diff is shown.
const isOpen = { plugin: 'collapse-diffs', key: 'isOpen' } as const

type Hunk = { readonly lines: readonly string[] }
type BashDiff = NonNullable<BuiltinToolResults['Bash']['bashEditDiff']>

const countLines = (hunks: readonly Hunk[]) => {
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
const changeSummary = (hunks: readonly Hunk[]) => {
  const { added, removed } = countLines(hunks)
  const parts = [
    ...(added > 0 ? [`added ${counted(added, 'line')}`] : []),
    ...(removed > 0 ? [`removed ${counted(removed, 'line')}`] : []),
  ]
  if (parts.length === 0) return undefined
  const text = parts.join(', ')

  return text.charAt(0).toUpperCase() + text.slice(1)
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

// What an Edit or Write result folds to: its one line, and what a click shows
// (a diff, or a new file's content).
type Fold = { text: string; shows: 'diff' | 'content' }

// Undefined where the result shows nothing to fold, was held for review and
// not written (`staged`: the file is unchanged, which must stay visible), or
// has a shape this mod does not know.
const foldOf = (tool: string, output: unknown): Fold | undefined => {
  if (!isRecord(output) || output.staged === true) return undefined
  const patch = output.structuredPatch
  const diff =
    Array.isArray(patch) && patch.length > 0
      ? changeSummary(patch as Hunk[])
      : undefined

  if (tool === 'Write' && output.type === 'create') {
    if (typeof output.content !== 'string') return undefined
    const content = output.content
    const count =
      content === '' ? 0 : content.replace(/\n$/, '').split('\n').length

    return { text: `Wrote ${counted(count, 'line')}`, shows: 'content' }
  }
  if ((tool === 'Edit' || tool === 'Write') && diff !== undefined) {
    return { text: diff, shows: 'diff' }
  }

  return undefined
}

// The file diffs Claude Code draws under a Bash call that changed files; not
// for a call an abort cut off, which is drawn as Claude Code draws it.
const bashDiffOf = (output: unknown): BashDiff | undefined => {
  if (!isRecord(output) || output.interrupted === true) return undefined
  const diff = output.bashEditDiff as BashDiff | undefined

  return Array.isArray(diff?.files) && diff.files.length > 0 ? diff : undefined
}

// Claude Code draws a result's rows behind `⎿`, two cells in from the tool
// row's bullet; the mod's rows start there, so `▸` stands where `⎿` would.
const UNDER_MARK = 2

const relative = (path: string, cwd: string) =>
  path.startsWith(`${cwd}/`) ? path.slice(cwd.length + 1) : path

export const register: Register = on => {
  on('ui.render', { component: 'ToolResult' }, async ($, e, next) => {
    const { tool, output, isErrored, isExpanded } = e.props
    // An error reads as Claude Code writes it; the full view (ctrl+o) shows all.
    if (isErrored || isExpanded === true) return next(e)

    const bashDiff = tool === 'Bash' ? bashDiffOf(output) : undefined
    const fold = foldOf(tool, output)
    if (bashDiff === undefined && fold === undefined) return next(e)

    const { Box, Button, Text } = $.ui.resolve(e)
    const open = memberOf(isOpen, e)
    const toggle = () => update($, open, shown => !shown)

    if ((await read($, open)) === true) {
      return (
        <Box flexDirection="column">
          <Box key="fold" paddingLeft={UNDER_MARK}>
            <Button key="toggle" plain dimColor onPress={toggle}>
              ▾ hide {fold?.shows ?? 'diff'}
            </Button>
          </Box>
          {await next(e)}
        </Box>
      )
    }

    if (fold !== undefined) {
      return (
        <Box key="fold" paddingLeft={UNDER_MARK}>
          <Button key="toggle" plain onPress={toggle}>
            <Text dimColor>▸ </Text>
            {fold.text}
          </Button>
        </Box>
      )
    }
    // Only a Bash result with file diffs is left here.
    if (bashDiff === undefined) return next(e)

    // The command's own output stays; only the diff part is left out.
    const { bashEditDiff, ...withoutDiff } =
      output as BuiltinToolResults['Bash']
    const cwd = await $.session.cwd()

    return (
      <Box flexDirection="column">
        {await next({ ...e, props: { ...e.props, output: withoutDiff } })}
        <Box key="fold" flexDirection="column" paddingLeft={UNDER_MARK}>
          {bashDiff.files.map((file, index) => {
            const { added, removed } = countLines(file.hunks)
            const verb = file.created
              ? 'Created'
              : file.deleted
                ? 'Deleted'
                : 'Updated'

            return (
              <Button key={`file-${index}`} plain onPress={toggle}>
                <Text dimColor>▸ </Text>
                {verb} <Text bold>{relative(file.filePath, cwd)}</Text>
                {added > 0 && <Text color="success"> +{added}</Text>}
                {removed > 0 && <Text color="error"> -{removed}</Text>}
              </Button>
            )
          })}
          {/* Under the text after `▸`, as Claude Code's own "… +3 lines". */}
          {bashDiff.moreFiles > 0 && (
            <Text dimColor>
              {`  … ${counted(bashDiff.moreFiles, 'more file')}`}
            </Text>
          )}
          {bashDiff.shared === true && (
            <Text dimColor>
              {'  (a git step in this command can move the working tree)'}
            </Text>
          )}
        </Box>
      </Box>
    )
  })
}
