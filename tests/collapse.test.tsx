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

// The command of each Bash call `result()` made, as the transcript holds it.
const COMMANDS = new Map<string, string>()

// Stands for Claude Code's own drawing of a tool result, beneath the mod: it
// says which tool it drew and whether a Bash diff was still handed to it, and
// keeps the last output it was handed in `seen`, so a test can check it whole.
// It also answers the session's cwd, and its messages with the Bash calls.
const engine = (on: On) => {
  const seen: { output?: unknown; reads: number } = { reads: 0 }
  on('ui.render', { component: 'ToolResult' }, ($, e) => {
    const { Text } = $.ui.resolve(e)
    const output = e.props.output
    seen.output = output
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
  on('session.messages', () => {
    seen.reads += 1

    return {
      value: [
        {
          role: 'assistant',
          text: '',
          toolUses: [...COMMANDS].map(([tool_use_id, command]) => ({
            tool_use_id,
            tool: 'Bash',
            input: { command },
          })),
        },
      ],
    }
  })

  return seen
}

// A tool result to mount, its call's id fresh each time; a Bash call's command
// goes into the transcript the stand-in answers with.
let calls = 0
const result = (
  tool: string,
  output: unknown,
  extra: { isErrored?: boolean; isExpanded?: boolean; command?: string } = {},
) => {
  calls += 1
  const id = `toolu_${tool}_${calls}`
  if (tool === 'Bash') COMMANDS.set(id, extra.command ?? 'npm run format')

  return {
    plugin: 'collapse-diffs',
    component: 'ToolResult',
    requestId: id,
    props: {
      tool_use_id: id,
      tool,
      output,
      isErrored: extra.isErrored ?? false,
      ...(extra.isExpanded === undefined
        ? {}
        : { isExpanded: extra.isExpanded }),
    },
  } as const
}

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

test('a result Claude Code draws in full is drawn untouched', async ($, on) => {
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

  // An output the mod would fold, were the result not an error.
  const ui = await $.ui.mount({
    ...result('Edit', EDIT, { isErrored: true }),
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
  const seen = engine(on)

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
    // Claude Code gets the command's result whole, the diff field alone left out.
    expect(seen.output).toEqual(BASH_PLAIN)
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

  // An output an Edit would fold to a line: only the tool's name differs.
  const ui = await $.ui.mount({
    ...result('Read', EDIT),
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

test('an interrupted Bash call is drawn untouched', async ($, on) => {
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

// `shared`: another command ran in the repository at the same time, so these
// changes may be its; Claude Code's own words for it.
test('a diff another command may share keeps Claude Code’s note', async ($, on) => {
  engine(on)

  const ui = await $.ui.mount({
    ...result('Bash', bashWith([firstFile], { shared: true })),
    surface: 'terminal',
  })

  expect((await ui.find({ type: 'Text', text: /another/ }))?.text).toMatch(
    /\(another command ran in this repository at the same time; a change made by either may show under either result\)$/,
  )
  expect(await ui.find({ type: 'Text', text: /git step/ })).toBeUndefined()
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

// Pins the prop only; how it lines up was checked live.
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

// `bashEditDiff` is internal to Claude Code: a release may change its inner
// shape. The mod must then step aside before it hands Claude Code anything,
// or the diffs vanish from the transcript.
test('a Bash diff of a shape the mod does not know is drawn untouched', async ($, on) => {
  engine(on)

  for (const [name, diff] of [
    [
      'hunks null',
      { files: [{ filePath: '/repo/a', hunks: null }], moreFiles: 0 },
    ],
    ['path a number', { files: [{ filePath: 42, hunks: [] }], moreFiles: 0 }],
    [
      'lines not strings',
      {
        files: [
          {
            filePath: '/repo/a',
            hunks: [
              {
                oldStart: 1,
                oldLines: 1,
                newStart: 1,
                newLines: 1,
                lines: [1],
              },
            ],
          },
        ],
        moreFiles: 0,
      },
    ],
    ['no file count', { files: [firstFile] }],
    ['skipped', { files: [firstFile], moreFiles: 0, skipped: true }],
  ] as const) {
    const ui = await $.ui.mount({
      ...result('Bash', { ...BASH_PLAIN, bashEditDiff: diff }),
      requestId: `toolu_shape_${name}`,
      surface: 'terminal',
    })

    expect([
      name,
      (await ui.find({ type: 'Text', text: /engine/ }))?.text,
    ]).toEqual([name, 'engine Bash with diff'])
    expect([name, await ui.find({ type: 'Button' })]).toEqual([name, undefined])
    await ui.unmount()
  }
})

// `Code` takes tab and newline as its only control characters; any other,
// such as the escape of a colour code, would make the surface refuse the row.
test('control characters in a shown diff are drawn as visible symbols', async ($, on) => {
  engine(on)

  const coloured = {
    ...EDIT,
    structuredPatch: [
      {
        oldStart: 1,
        oldLines: 1,
        newStart: 1,
        newLines: 2,
        lines: [
          '-plain\r',
          '+\x1b[31mred\x1b[0m\r',
          '+page\fbreak\x00',
          '+mid\rline\x7f\x85',
        ],
      },
    ],
  }
  const ui = await $.ui.mount({
    ...result('Edit', coloured),
    surface: 'terminal',
  })
  await ui.press({ key: 'toggle' })

  expect(await shownDiffs(ui)).toEqual([
    '@@ -1,1 +1,2 @@\n-plain\n+␛[31mred␛[0m\n+page␌break␀\n+mid␍line␡�',
  ])
  await ui.unmount()
})

// A control character in a file's name would make the surface refuse the open
// diff, and with it every row of the result; a name keeps even a final CR
// (macOS's `Icon\r`), shown as `␍`.
test('a file name with control characters is shown with visible symbols', async ($, on) => {
  engine(on)

  const odd = { ...firstFile, filePath: '/repo/Icon\r' }
  const ui = await $.ui.mount({
    ...result(
      'Bash',
      bashWith([odd, { ...firstFile, filePath: '/repo/\x1bx' }]),
    ),
    surface: 'terminal',
  })
  await ui.press({ key: 'file-0' })
  await ui.press({ key: 'file-1' })

  expect((await ui.find({ key: 'file-0' }))?.text).toMatch(/Updated Icon␍ /)
  expect(
    (await ui.findAll({ type: 'Code' })).map(code => code.props.path),
  ).toEqual(['/repo/Icon␍', '/repo/␛x'])
  await ui.unmount()
})

test('a new file with Windows line ends shows its content without them', async ($, on) => {
  engine(on)

  const ui = await $.ui.mount({
    ...result('Write', { ...WRITE_CREATE, content: 'one\r\ntwo\r\n' }),
    surface: 'terminal',
  })
  await ui.press({ key: 'toggle' })

  expect((await ui.find({ key: 'toggle' }))?.text).toMatch(/Wrote 2 lines/)
  expect(await shownDiffs(ui)).toEqual(['one\ntwo'])
  await ui.unmount()
})

// Claude Code shows a git step that can move the working tree (checkout,
// stash, reset, …) as a bare list of files with its own warning; the mod
// reads the call's command from the transcript and leaves such a result be.
test('a Bash call with a git step that moves the tree is drawn untouched', async ($, on) => {
  engine(on)

  for (const [command, isFolded] of [
    ['git checkout main', false],
    ['cd repo && git -C . stash pop', false],
    ['git \\\n  stash pop', false],
    ['sudo git reset --hard', false],
    ['(git rebase main)', false],
    ['npm run format', true],
    ['npm run clean', true],
    ['npm run format && git commit -m "clean up"', true],
    ['git log --grep=revert', true],
    // Shell keywords open a command as runners do; quotes hold one word.
    ['for f in a.py; do git checkout "$f"; done', false],
    ['if test -f x; then git stash; fi', false],
    ['{ git stash; }', false],
    ['! git stash', false],
    ['git -C "/path with space" checkout main', false],
    ["git -c 'user.name=A B' revert HEAD", false],
    ["git commit -m 'a; git stash'", true],
  ] as const) {
    const ui = await $.ui.mount({
      ...result('Bash', BASH_WITH_DIFF, { command }),
      surface: 'terminal',
    })

    expect([
      command,
      (await ui.find({ type: 'Text', text: /engine/ }))?.text,
      (await ui.find({ key: 'file-0' })) !== undefined,
    ]).toEqual([
      command,
      isFolded ? 'engine Bash' : 'engine Bash with diff',
      isFolded,
    ])
    await ui.unmount()
  }
})

// A call the transcript does not hold (left behind a compaction, say) has no
// command to judge: it is drawn as Claude Code draws it.
test('a Bash call whose command is unknown is drawn untouched', async ($, on) => {
  engine(on)

  const mounted = result('Bash', BASH_WITH_DIFF)
  COMMANDS.delete(mounted.props.tool_use_id)
  const ui = await $.ui.mount({ ...mounted, surface: 'terminal' })

  expect((await ui.find({ type: 'Text', text: /engine/ }))?.text).toBe(
    'engine Bash with diff',
  )
  expect(await ui.find({ type: 'Button' })).toBeUndefined()
  await ui.unmount()
})

// One read learns every Bash command the transcript holds, so the results
// drawn after it need no read of their own.
test('one read of the transcript serves every Bash result', async ($, on) => {
  const seen = engine(on)

  const mounts = [1, 2, 3].map(() => result('Bash', BASH_WITH_DIFF))
  for (const mounted of mounts) {
    const ui = await $.ui.mount({ ...mounted, surface: 'terminal' })
    expect(await ui.find({ key: 'file-0' })).toBeDefined()
    await ui.unmount()
  }

  expect(seen.reads).toBe(1)
})

// A command the transcript does not hold stays unknown: it is not read for
// again on every redraw.
test('a command the transcript lacks is not read for again', async ($, on) => {
  const seen = engine(on)

  const mounted = result('Bash', BASH_WITH_DIFF)
  COMMANDS.delete(mounted.props.tool_use_id)
  const first = await $.ui.mount({ ...mounted, surface: 'terminal' })
  await first.unmount()
  const readsAfterFirst = seen.reads
  const second = await $.ui.mount({ ...mounted, surface: 'terminal' })
  await second.unmount()

  expect(readsAfterFirst).toBeGreaterThan(0)
  expect(seen.reads).toBe(readsAfterFirst)
})

test('files Claude Code names without a diff are listed, and a missing part is said', async ($, on) => {
  engine(on)

  const ui = await $.ui.mount({
    ...result('Bash', {
      ...BASH_PLAIN,
      bashEditDiff: {
        files: [firstFile],
        moreFiles: 4,
        unavailable: true,
        changedFiles: [
          '/repo/src/run.py',
          '/repo/package-lock.json',
          '/repo/.env',
          '/repo/logo.png',
          '/repo/big.bin',
        ],
      },
    }),
    surface: 'terminal',
  })

  // The notes under the file rows start under the rows' text.
  const notes = (await ui.findAll({ type: 'Text' }))
    .map(text => text.text)
    .filter(text => text.startsWith('  '))
  expect(notes).toEqual([
    '  package-lock.json',
    '  .env',
    '  logo.png',
    '  … 1 more file',
    '  (part of the diff is unavailable)',
  ])
  await ui.unmount()
})

test('a patch of several hunks counts and shows them all', async ($, on) => {
  engine(on)

  const twoHunks = {
    ...EDIT,
    structuredPatch: [
      {
        oldStart: 1,
        oldLines: 1,
        newStart: 1,
        newLines: 1,
        lines: ['-a', '+b'],
      },
      {
        oldStart: 9,
        oldLines: 1,
        newStart: 9,
        newLines: 2,
        lines: [' c', '+d'],
      },
    ],
  }
  const ui = await $.ui.mount({
    ...result('Edit', twoHunks),
    surface: 'terminal',
  })

  expect((await ui.find({ key: 'toggle' }))?.text).toMatch(
    /Added 2 lines, removed 1 line$/,
  )
  await ui.press({ key: 'toggle' })
  expect(await shownDiffs(ui)).toEqual([
    '@@ -1,1 +1,1 @@\n-a\n+b\n@@ -9,1 +9,2 @@\n c\n+d',
  ])
  await ui.unmount()
})

test('each Edit opens on its own', async ($, on) => {
  engine(on)

  const first = await $.ui.mount({
    ...result('Edit', EDIT),
    requestId: 'toolu_edit_first',
    surface: 'terminal',
  })
  const second = await $.ui.mount({
    ...result('Edit', EDIT),
    requestId: 'toolu_edit_second',
    surface: 'terminal',
  })
  await first.press({ key: 'toggle' })

  expect((await first.find({ key: 'toggle' }))?.text).toMatch(/^▾ /)
  expect((await second.find({ key: 'toggle' }))?.text).toMatch(/^▸ /)
  expect(await second.findAll({ type: 'Code' })).toEqual([])
  await first.unmount()
  await second.unmount()
})
