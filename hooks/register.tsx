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

const lines = (n: number) => `${n} line${n === 1 ? '' : 's'}`

// Claude Code's own wording: "Added 2 lines, removed 2 lines".
const changeSummary = (hunks: readonly Hunk[]) => {
  const { added, removed } = countLines(hunks)
  const parts = [
    ...(added > 0 ? [`added ${lines(added)}`] : []),
    ...(removed > 0 ? [`removed ${lines(removed)}`] : []),
  ]
  const text = parts.join(', ')

  return text.charAt(0).toUpperCase() + text.slice(1)
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

// The one line an Edit or Write result folds to; undefined where it shows no
// diff or content to fold (or its shape is not the one this mod knows).
const summaryOf = (tool: string, output: unknown): string | undefined => {
  if (!isRecord(output)) return undefined
  const patch = output.structuredPatch
  const hasPatch = Array.isArray(patch) && patch.length > 0

  if (tool === 'Edit') {
    return hasPatch ? changeSummary(patch as Hunk[]) : undefined
  }
  if (tool === 'Write') {
    if (output.type === 'create' && typeof output.content === 'string') {
      const content = output.content
      const count =
        content === '' ? 0 : content.replace(/\n$/, '').split('\n').length

      return `Wrote ${lines(count)}`
    }

    return hasPatch ? changeSummary(patch as Hunk[]) : undefined
  }

  return undefined
}

// The file diffs Claude Code draws under a Bash call that changed files.
const bashDiffOf = (output: unknown): BashDiff | undefined => {
  if (!isRecord(output)) return undefined
  const diff = output.bashEditDiff as BashDiff | undefined

  return Array.isArray(diff?.files) && diff.files.length > 0 ? diff : undefined
}

const relative = (path: string, cwd: string) =>
  path.startsWith(`${cwd}/`) ? path.slice(cwd.length + 1) : path

export const register: Register = on => {
  on('ui.render', { component: 'ToolResult' }, async ($, e, next) => {
    const { tool, output, isErrored, isExpanded } = e.props
    // An error reads as Claude Code writes it; the full view (ctrl+o) shows all.
    if (isErrored || isExpanded === true) return next(e)

    const bashDiff = tool === 'Bash' ? bashDiffOf(output) : undefined
    const summary = summaryOf(tool, output)
    if (bashDiff === undefined && summary === undefined) return next(e)

    const { Box, Button, Text } = $.ui.resolve(e)
    const open = memberOf(isOpen, e)
    const toggle = () => update($, open, shown => !shown)

    if ((await read($, open)) === true) {
      return (
        <Box flexDirection="column">
          <Button key="toggle" plain dimColor onPress={toggle}>
            ▾ hide diff
          </Button>
          {await next(e)}
        </Box>
      )
    }

    if (bashDiff === undefined) {
      return (
        <Button key="toggle" plain onPress={toggle}>
          <Text dimColor>▸ </Text>
          {summary}
        </Button>
      )
    }

    // The command's own output stays; only the diff part is left out.
    const { bashEditDiff, ...withoutDiff } =
      output as BuiltinToolResults['Bash']
    const cwd = await $.session.cwd()

    return (
      <Box flexDirection="column">
        {await next({ ...e, props: { ...e.props, output: withoutDiff } })}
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
        {bashDiff.moreFiles > 0 && (
          <Text dimColor> … {bashDiff.moreFiles} more files</Text>
        )}
        {bashEditDiff?.shared === true && (
          <Text dimColor>
            {' '}
            (a git step in this command can move the working tree)
          </Text>
        )}
      </Box>
    )
  })
}
