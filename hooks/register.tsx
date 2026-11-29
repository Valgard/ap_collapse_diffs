import { memberOf, read, update } from 'claude-code'
import type { BuiltinToolResults, Register } from 'claude-code'

// Per tool result, keyed by its tool_use_id: whether its diff is shown.
const isOpen = { plugin: 'collapse-diffs', key: 'isOpen' } as const

type Hunk = { readonly lines: readonly string[] }
type BashDiff = NonNullable<BuiltinToolResults['Bash']['bashEditDiff']>
// One hunk, as Edit's and Write's `structuredPatch` and Bash's diff carry it.
type PatchHunk = BashDiff['files'][number]['hunks'][number]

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
// under it: the patch as a diff, or a new file's content numbered from 1.
type Fold = { text: string; path: string; source: string; isDiff: boolean }

// Undefined where the result shows nothing to fold, was held for review and
// not written (`staged`: the file is unchanged, which must stay visible), or
// has a shape this mod does not know.
const foldOf = (tool: string, output: unknown): Fold | undefined => {
  if (!isRecord(output) || output.staged === true) return undefined
  if (tool !== 'Edit' && tool !== 'Write') return undefined
  const path = output.filePath
  if (typeof path !== 'string') return undefined

  if (tool === 'Write' && output.type === 'create') {
    if (typeof output.content !== 'string') return undefined
    const source = output.content.replace(/\n$/, '')
    const count = source === '' ? 0 : source.split('\n').length

    return {
      text: `Wrote ${counted(count, 'line')}`,
      path,
      source,
      isDiff: false,
    }
  }

  const patch = output.structuredPatch
  if (!Array.isArray(patch) || patch.length === 0) return undefined
  const hunks = patch as PatchHunk[]
  const text = changeSummary(hunks)

  return text === undefined
    ? undefined
    : { text, path, source: unifiedDiff(hunks), isDiff: true }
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
// The width of `▸ `: a shown diff starts under the row's text.
const UNDER_TEXT = 2

// A file's hunks as the unified diff `Code` draws under `format: 'diff'`.
function unifiedDiff(hunks: readonly PatchHunk[]) {
  return hunks
    .map(hunk =>
      [
        `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
        ...hunk.lines,
      ].join('\n'),
    )
    .join('\n')
}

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

    const { Box, Button, Code, Text } = $.ui.resolve(e)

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
    // Only a Bash result with file diffs is left here.
    if (bashDiff === undefined) return next(e)

    // The command's own output stays; only the diff part is left out. Claude
    // Code draws a command's diffs only all together, so the mod draws each
    // file's under its own row: a press shows that file's diff alone.
    const { bashEditDiff, ...withoutDiff } =
      output as BuiltinToolResults['Bash']
    const cwd = await $.session.cwd()
    // One member per changed file, keyed `<tool_use_id>/<index>`.
    const fileKey = (index: number) => ({
      requestId: `${e.requestId}/${index}`,
    })
    const shown = await Promise.all(
      bashDiff.files.map((_, index) =>
        read($, memberOf(isOpen, fileKey(index))),
      ),
    )

    return (
      <Box flexDirection="column">
        {await next({ ...e, props: { ...e.props, output: withoutDiff } })}
        <Box key="fold" flexDirection="column" paddingLeft={UNDER_MARK}>
          {bashDiff.files.map((file, index) => {
            const { added, removed } = countLines(file.hunks)
            const isShown = shown[index] === true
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
                  onPress={() =>
                    update(
                      $,
                      memberOf(isOpen, fileKey(index)),
                      isShownNow => !isShownNow,
                    )
                  }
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
                      path={file.filePath}
                    />
                  </Box>
                )}
              </Box>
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
