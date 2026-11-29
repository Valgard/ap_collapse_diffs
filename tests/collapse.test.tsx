import { expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const SURFACES = ['terminal', 'desktop'] as const

const EDIT = {
  filePath: '/repo/src/run.py',
  oldString: 'old one\nold two',
  newString: 'new one\nnew two',
  originalFile: 'ctx\nold one\nold two\nctx\n',
  structuredPatch: [
    {
      oldStart: 1,
      oldLines: 4,
      newStart: 1,
      newLines: 4,
      lines: [' ctx', '-old one', '-old two', '+new one', '+new two', ' ctx'],
    },
  ],
  userModified: false,
  replaceAll: false,
}

const WRITE_CREATE = {
  type: 'create',
  filePath: '/repo/notes.md',
  content: 'one\ntwo\nthree\n',
  structuredPatch: [],
  originalFile: null,
}

const BASH_WITH_DIFF = {
  stdout: 'lint-ok',
  stderr: '',
  interrupted: false,
  bashEditDiff: {
    files: [
      {
        filePath: '/repo/src/run.py',
        hunks: [
          {
            oldStart: 1,
            oldLines: 1,
            newStart: 1,
            newLines: 2,
            lines: ['-a', '+b', '+c'],
          },
        ],
      },
      {
        filePath: '/repo/tests/test_run.py',
        created: true,
        hunks: [
          {
            oldStart: 0,
            oldLines: 0,
            newStart: 1,
            newLines: 1,
            lines: ['+x'],
          },
        ],
      },
    ],
    moreFiles: 0,
  },
}

const BASH_PLAIN = { stdout: 'lint-ok', stderr: '', interrupted: false }

// Stands for Claude Code's own drawing of a tool result, beneath the mod: it
// says which tool it drew and whether a Bash diff was still handed to it.
const engine = (on: On) => {
  on('ui.render', { component: 'ToolResult' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    const output = e.props.output
    const hasDiff =
      typeof output === 'object' && output !== null && 'bashEditDiff' in output

    return (
      <Text>
        engine {e.props.tool}
        {hasDiff ? ' with diff' : ''}
      </Text>
    )
  })
  on('session.cwd', () => ({ value: '/repo' }))
}

const result = (
  tool: string,
  output: unknown,
  extra: { isErrored?: boolean; isExpanded?: boolean } = {},
) =>
  ({
    plugin: 'collapse-diffs',
    component: 'ToolResult',
    requestId: `toolu_${tool}`,
    props: {
      tool_use_id: `toolu_${tool}`,
      tool,
      output,
      isErrored: extra.isErrored ?? false,
      ...(extra.isExpanded === undefined
        ? {}
        : { isExpanded: extra.isExpanded }),
    },
  }) as const

test('an Edit result shows one line in place of its diff', async ($, on) => {
  engine(on)

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...result('Edit', EDIT), surface })

    expect((await ui.find({ key: 'toggle' }))?.text).toMatch(
      /Added 2 lines, removed 2 lines/,
    )
    expect(await ui.find({ type: 'Text', text: /engine/ })).toBeUndefined()
    await ui.unmount()
  }
})

test('a press shows the diff, and a second press hides it again', async ($, on) => {
  engine(on)

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({
      ...result('Edit', EDIT),
      requestId: `toolu_press_${surface}`,
      surface,
    })

    // The line itself turns ▸ into ▾, the diff drawn by the mod under it, as
    // under a Bash result: Claude Code's own drawing would repeat the line.
    await ui.press({ key: 'toggle' })
    expect((await ui.find({ key: 'toggle' }))?.text).toMatch(
      /^▾ Added 2 lines, removed 2 lines/,
    )
    expect(
      (await ui.findAll({ type: 'Code' })).map(code => code.props.source),
    ).toEqual([
      '@@ -1,4 +1,4 @@\n ctx\n-old one\n-old two\n+new one\n+new two\n ctx',
    ])
    expect(await ui.find({ type: 'Text', text: /engine/ })).toBeUndefined()

    await ui.press({ key: 'toggle' })
    expect((await ui.find({ key: 'toggle' }))?.text).toMatch(/^▸ /)
    expect(await ui.findAll({ type: 'Code' })).toEqual([])
    await ui.unmount()
  }
})

test('the full view (ctrl+o) draws the result untouched', async ($, on) => {
  engine(on)

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({
      ...result('Edit', EDIT, { isExpanded: true }),
      surface,
    })

    expect((await ui.find({ type: 'Text', text: /engine/ }))?.text).toBe(
      'engine Edit',
    )
    expect(await ui.find({ key: 'toggle' })).toBeUndefined()
    await ui.unmount()
  }
})

test('an errored result is drawn untouched', async ($, on) => {
  engine(on)

  const ui = await $.ui.mount({
    ...result('Edit', 'String to replace not found in file.', {
      isErrored: true,
    }),
    surface: 'terminal',
  })

  expect((await ui.find({ type: 'Text', text: /engine/ }))?.text).toBe(
    'engine Edit',
  )
  await ui.unmount()
})

test('a new file from Write shows its line count in place of its content', async ($, on) => {
  engine(on)

  const ui = await $.ui.mount({
    ...result('Write', WRITE_CREATE),
    surface: 'terminal',
  })

  expect((await ui.find({ key: 'toggle' }))?.text).toMatch(/Wrote 3 lines/)
  expect(await ui.find({ type: 'Text', text: /engine/ })).toBeUndefined()
  await ui.unmount()
})

test('a Bash result keeps its output and folds each changed file to a line', async ($, on) => {
  engine(on)

  for (const surface of SURFACES) {
    // Its own instance per surface: a press keeps the diff open for that call.
    const ui = await $.ui.mount({
      ...result('Bash', BASH_WITH_DIFF),
      requestId: `toolu_bash_${surface}`,
      surface,
    })

    expect((await ui.find({ type: 'Text', text: /engine/ }))?.text).toBe(
      'engine Bash',
    )
    expect((await ui.find({ key: 'file-0' }))?.text).toMatch(
      /Updated src\/run\.py \+2 -1/,
    )
    expect((await ui.find({ key: 'file-1' }))?.text).toMatch(
      /Created tests\/test_run\.py \+1/,
    )

    await ui.press({ key: 'file-0' })
    // The file's diff is drawn by the mod under its row; Claude Code's own
    // drawing still gets no diff, so the command's output is not repeated.
    expect((await ui.find({ type: 'Text', text: /engine/ }))?.text).toBe(
      'engine Bash',
    )
    expect((await ui.find({ key: 'file-0' }))?.text).toMatch(/^▾ Updated/)
    expect((await ui.findAll({ type: 'Code' })).length).toBe(1)
    await ui.unmount()
  }
})

const shownDiffs = async (ui: {
  findAll: (q: {
    type: string
  }) => Promise<{ props: Record<string, unknown> }[]>
}) => (await ui.findAll({ type: 'Code' })).map(code => code.props.source)

test('a press opens the diff of the file pressed and no other', async ($, on) => {
  engine(on)

  const ui = await $.ui.mount({
    ...result('Bash', BASH_WITH_DIFF),
    requestId: 'toolu_only_one',
    surface: 'terminal',
  })
  await ui.press({ key: 'file-1' })

  expect(await shownDiffs(ui)).toEqual(['@@ -0,0 +1,1 @@\n+x'])
  expect((await ui.find({ key: 'file-0' }))?.text).toMatch(/^▸ /)
  expect((await ui.find({ key: 'file-1' }))?.text).toMatch(/^▾ /)
  await ui.unmount()
})

test('a Bash result without file changes is drawn untouched', async ($, on) => {
  engine(on)

  const ui = await $.ui.mount({
    ...result('Bash', BASH_PLAIN),
    surface: 'terminal',
  })

  expect((await ui.find({ type: 'Text', text: /engine/ }))?.text).toBe(
    'engine Bash',
  )
  expect(await ui.find({ type: 'Button' })).toBeUndefined()
  await ui.unmount()
})

test('other tools are drawn untouched', async ($, on) => {
  engine(on)

  const ui = await $.ui.mount({
    ...result('Read', {
      type: 'text',
      file: { filePath: '/repo/a', content: 'a' },
    }),
    surface: 'terminal',
  })

  expect((await ui.find({ type: 'Text', text: /engine/ }))?.text).toBe(
    'engine Read',
  )
  await ui.unmount()
})

const WRITE_UPDATE = {
  type: 'update',
  filePath: '/repo/notes.md',
  content: 'one\nzwei\n',
  structuredPatch: [
    {
      oldStart: 1,
      oldLines: 2,
      newStart: 1,
      newLines: 2,
      lines: [' one', '-two', '+zwei'],
    },
  ],
  originalFile: 'one\ntwo\n',
}

type DiffFile = (typeof BASH_WITH_DIFF)['bashEditDiff']['files'][number]

const bashWith = (
  files: readonly object[],
  diff: { moreFiles?: number; shared?: true } = {},
  extra: { interrupted?: boolean } = {},
) => ({
  ...BASH_WITH_DIFF,
  interrupted: extra.interrupted ?? false,
  bashEditDiff: { files, moreFiles: diff.moreFiles ?? 0, ...diff },
})

const firstFile = BASH_WITH_DIFF.bashEditDiff.files[0] as DiffFile

test('a Bash call cut off by Esc is drawn untouched', async ($, on) => {
  engine(on)

  const ui = await $.ui.mount({
    ...result('Bash', bashWith([firstFile], {}, { interrupted: true })),
    surface: 'terminal',
  })

  expect((await ui.find({ type: 'Text', text: /engine/ }))?.text).toBe(
    'engine Bash with diff',
  )
  expect(await ui.find({ type: 'Button' })).toBeUndefined()
  await ui.unmount()
})

test('an Edit or Write held for review and not written is drawn untouched', async ($, on) => {
  engine(on)

  for (const [tool, output] of [
    ['Edit', EDIT],
    ['Write', WRITE_UPDATE],
  ] as const) {
    const ui = await $.ui.mount({
      ...result(tool, { ...output, staged: true }),
      surface: 'terminal',
    })

    expect((await ui.find({ type: 'Text', text: /engine/ }))?.text).toBe(
      `engine ${tool}`,
    )
    expect(await ui.find({ key: 'toggle' })).toBeUndefined()
    await ui.unmount()
  }
})

test('a patch of context lines alone is drawn untouched', async ($, on) => {
  engine(on)

  const contextOnly = {
    ...EDIT,
    structuredPatch: [
      {
        oldStart: 1,
        oldLines: 2,
        newStart: 1,
        newLines: 2,
        lines: [' a', ' b'],
      },
    ],
  }
  const ui = await $.ui.mount({
    ...result('Edit', contextOnly),
    surface: 'terminal',
  })

  expect((await ui.find({ type: 'Text', text: /engine/ }))?.text).toBe(
    'engine Edit',
  )
  await ui.unmount()
})

test('a shown new file shows its content, numbered from line 1', async ($, on) => {
  engine(on)

  const ui = await $.ui.mount({
    ...result('Write', WRITE_CREATE),
    surface: 'terminal',
  })
  await ui.press({ key: 'toggle' })

  expect((await ui.find({ key: 'toggle' }))?.text).toMatch(/^▾ Wrote 3 lines/)
  const [code, ...rest] = await ui.findAll({ type: 'Code' })
  expect(rest).toEqual([])
  expect(code?.props).toMatchObject({
    source: 'one\ntwo\nthree',
    path: '/repo/notes.md',
    startLine: 1,
  })
  await ui.unmount()
})

test('files past the listed ones are counted in the right number', async ($, on) => {
  engine(on)

  for (const [moreFiles, words] of [
    [1, /… 1 more file$/],
    [2, /… 2 more files$/],
  ] as const) {
    const ui = await $.ui.mount({
      ...result('Bash', bashWith([firstFile], { moreFiles })),
      requestId: `toolu_more_${moreFiles}`,
      surface: 'terminal',
    })

    expect((await ui.find({ type: 'Text', text: /more file/ }))?.text).toMatch(
      words,
    )
    await ui.unmount()
  }
})

test('an existing file rewritten by Write folds like an Edit', async ($, on) => {
  engine(on)

  const ui = await $.ui.mount({
    ...result('Write', WRITE_UPDATE),
    surface: 'terminal',
  })

  expect((await ui.find({ key: 'toggle' }))?.text).toMatch(
    /Added 1 line, removed 1 line/,
  )
  await ui.unmount()
})

test('a file a command deleted reads as Deleted with its removed lines', async ($, on) => {
  engine(on)

  const deleted = {
    filePath: '/repo/gone.txt',
    deleted: true,
    hunks: [
      {
        oldStart: 1,
        oldLines: 2,
        newStart: 0,
        newLines: 0,
        lines: ['-a', '-b'],
      },
    ],
  }
  const ui = await $.ui.mount({
    ...result('Bash', bashWith([deleted])),
    surface: 'terminal',
  })

  expect((await ui.find({ key: 'file-0' }))?.text).toMatch(
    /Deleted gone\.txt -2$/,
  )
  await ui.unmount()
})

test('a path outside the working directory stays absolute', async ($, on) => {
  engine(on)

  const ui = await $.ui.mount({
    ...result(
      'Bash',
      bashWith([{ ...firstFile, filePath: '/elsewhere/x.py' }]),
    ),
    surface: 'terminal',
  })

  expect((await ui.find({ key: 'file-0' }))?.text).toMatch(
    /Updated \/elsewhere\/x\.py/,
  )
  await ui.unmount()
})

test('a diff a git step may have made keeps its note', async ($, on) => {
  engine(on)

  const ui = await $.ui.mount({
    ...result('Bash', bashWith([firstFile], { shared: true })),
    surface: 'terminal',
  })

  expect(await ui.find({ type: 'Text', text: /git step/ })).toBeDefined()
  await ui.unmount()
})

test('a second press on a file hides its diff again', async ($, on) => {
  engine(on)

  const ui = await $.ui.mount({
    ...result('Bash', BASH_WITH_DIFF),
    surface: 'terminal',
  })
  await ui.press({ key: 'file-0' })
  await ui.press({ key: 'file-1' })
  await ui.press({ key: 'file-0' })

  expect(await shownDiffs(ui)).toEqual(['@@ -0,0 +1,1 @@\n+x'])
  expect((await ui.find({ key: 'file-0' }))?.text).toMatch(/^▸ /)
  await ui.unmount()
})

// Claude Code draws its result rows behind a `⎿` two cells in from the tool
// row's bullet; the mod's own rows sit there too, `▸` where `⎿` would be.
test('the rows the mod draws sit under the tool row, where ⎿ would', async ($, on) => {
  engine(on)

  for (const [name, mount, press] of [
    ['folded Edit', result('Edit', EDIT), undefined],
    ['shown Edit', result('Edit', EDIT), 'toggle'],
    ['folded Bash', result('Bash', BASH_WITH_DIFF), undefined],
    ['shown Bash', result('Bash', BASH_WITH_DIFF), 'file-0'],
  ] as const) {
    const ui = await $.ui.mount({
      ...mount,
      requestId: `toolu_indent_${name}`,
      surface: 'terminal',
    })
    if (press !== undefined) await ui.press({ key: press })

    expect([name, (await ui.find({ key: 'fold' }))?.props.paddingLeft]).toEqual(
      [name, 2],
    )
    await ui.unmount()
  }
})
