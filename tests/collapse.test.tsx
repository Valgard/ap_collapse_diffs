import { expect, mock, test } from 'claude-code/testing'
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

// One tool call as a transcript holds it; an Agent call names its agent.
type Use = {
  tool_use_id: string
  tool: string
  input: Record<string, unknown>
  agentId?: string
}

// The main conversation's calls, in the order made: each Bash call `result()`
// made there and each Agent call `agent()` made there.
const MAIN = new Map<string, Use>()

// Each subagent `agent()` made: its own transcript's calls in the order made,
// whether a read of it is refused (`{ deny }`) or fails (throws), and what its
// reads wait on (`held`).
type Agent = {
  calls: Map<string, Use>
  isRefused?: boolean
  isFailing?: boolean
  held?: Promise<void>
}
const AGENTS = new Map<string, Agent>()

// The calls of the main conversation's transcript, or of an agent's.
const transcriptOf = (agentId: string | undefined) => {
  if (agentId === undefined) return MAIN
  const found = AGENTS.get(agentId)
  if (found === undefined) throw new Error(`no agent ${agentId}`)

  return found.calls
}

// A subagent with a fresh id, spawned by the main conversation or by
// `parent`: the Agent call naming it joins that transcript now.
let agents = 0
const agent = (options: Omit<Agent, 'calls'> & { parent?: string } = {}) => {
  agents += 1
  const id = `agent_${agents}`
  const { parent, ...rest } = options
  const spawn = `toolu_spawn_${id}`
  transcriptOf(parent).set(spawn, {
    tool_use_id: spawn,
    tool: 'Agent',
    input: { prompt: 'work' },
    agentId: id,
  })
  AGENTS.set(id, { ...rest, calls: new Map() })

  return id
}

// A promise a test opens when it chooses, for an agent's reads to wait on.
const gate = () => {
  let open = () => {}
  const promise = new Promise<void>(resolve => {
    open = resolve
  })

  return { promise, open }
}

// Stands for Claude Code's own drawing of a tool result, beneath the mod: it
// says which tool it drew and whether a Bash diff was still handed to it, and
// keeps the last output it was handed in `seen`, so a test can check it whole.
// It also answers the session's cwd, and its messages: the main conversation's
// or, with `agentId`, an agent's, one row per call, the newest `last` alone
// when `last` is given. The lines the mod logs are kept in `seen.logs`. Each
// test starts with empty transcripts: an agent another test left failing or
// held would fail or hold this test's lookups. With `isCwdFailing`, a read of
// the cwd throws, so the mod's hook fails.
const engine = (on: On, options: { isCwdFailing?: boolean } = {}) => {
  MAIN.clear()
  AGENTS.clear()
  const seen: {
    output?: unknown
    reads: number
    agentReads: string[]
    logs: { text: string; to: string }[]
  } = { reads: 0, agentReads: [], logs: [] }
  on('ui.log', ($, e) => {
    seen.logs.push({ text: e.text, to: e.to })

    return { value: undefined }
  })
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
  on('session.cwd', () => {
    if (options.isCwdFailing === true) throw new Error('cannot read the cwd')

    return { value: '/repo' }
  })
  on('session.messages', async ($, e) => {
    seen.reads += 1
    const { agentId, last } = e
    if (agentId !== undefined) {
      seen.agentReads.push(agentId)
      const spawned = AGENTS.get(agentId)
      if (spawned === undefined || spawned.isRefused === true) {
        return { value: { deny: `no transcript for ${agentId}` } }
      }
      await spawned.held
      if (spawned.isFailing === true) {
        throw new Error(`cannot read ${agentId}`)
      }
    }

    const rows = [...transcriptOf(agentId).values()].map(use => ({
      role: 'assistant' as const,
      text: '',
      toolUses: [use],
    }))

    return { value: last === undefined ? rows : rows.slice(-last) }
  })

  return seen
}

// A tool result to mount, its call's id fresh each time; a Bash call goes into
// the transcript the stand-in answers with: the main conversation's, or with
// `agent` that agent's.
let calls = 0
const result = (
  tool: string,
  output: unknown,
  extra: {
    isErrored?: boolean
    isExpanded?: boolean
    command?: string
    agent?: string
  } = {},
) => {
  calls += 1
  const id = `toolu_${tool}_${calls}`
  if (tool === 'Bash') {
    transcriptOf(extra.agent).set(id, {
      tool_use_id: id,
      tool: 'Bash',
      input: { command: extra.command ?? 'npm run format' },
    })
  }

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

// Calls made since: 64 newer entries push whatever came before them out of a
// read of the newest 64.
const pushOutOfRecent = () => {
  for (let n = 0; n < 64; n += 1) result('Bash', BASH_PLAIN)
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

// A Bash result whose diff carries `screened` with the given value.
const screenedBash = (screened: unknown) => ({
  ...BASH_PLAIN,
  bashEditDiff: { files: [firstFile], moreFiles: 0, screened },
})

// One hunk of the given lines, for a fixture whose line text can be sought.
const hunk = (lines: string[]) => ({
  oldStart: 1,
  oldLines: 1,
  newStart: 1,
  newLines: 1,
  lines,
})

// `screened`: per a host-protocol note in Claude Code's binary, a host shows
// such a diff's file names alone. The mod draws them, and never the lines:
// no row opens, and no `Code` is drawn. A value of another shape counts.
test('a screened Bash diff shows its files and never their lines', async ($, on) => {
  engine(on)

  for (const screened of [true, 'yes', null, 0]) {
    const ui = await $.ui.mount({
      ...result('Bash', screenedBash(screened)),
      requestId: `toolu_screened_${String(screened)}`,
      surface: 'terminal',
    })

    expect([screened, (await ui.find({ key: 'file-0' }))?.text]).toEqual([
      screened,
      expect.stringMatching(/^ {2}Updated src\/run\.py \+2 -1$/),
    ])
    expect([screened, await ui.find({ type: 'Button' })]).toEqual([
      screened,
      undefined,
    ])
    expect([screened, await ui.findAll({ type: 'Code' })]).toEqual([
      screened,
      [],
    ])
    expect(
      (await ui.find({ type: 'Text', text: /lines are withheld/ }))?.text,
    ).toMatch(
      /^ {2}\(the lines are withheld: Claude Code screened this diff\)$/,
    )
    expect((await ui.find({ type: 'Text', text: /engine/ }))?.text).toBe(
      'engine Bash',
    )
    await ui.unmount()
  }
})

// The value the Bash diffs seen so far carry, from 2.1.337 on.
test('a Bash diff marked not screened folds and opens like any other', async ($, on) => {
  engine(on)

  const ui = await $.ui.mount({
    ...result('Bash', screenedBash(false)),
    surface: 'terminal',
  })
  await ui.press({ key: 'file-0' })

  expect((await ui.find({ key: 'file-0' }))?.text).toMatch(/^▾ Updated/)
  expect(await shownDiffs(ui)).toEqual(['@@ -1,1 +1,2 @@\n-a\n+b\n+c'])
  expect(await ui.find({ type: 'Text', text: /withheld/ })).toBeUndefined()
  await ui.unmount()
})

// Each file keeps its verb, path and counts, and every note stays; no line
// of the diff shows anywhere, and Claude Code draws the output without it.
test('a screened diff names each file and every note, and no line', async ($, on) => {
  const seen = engine(on)

  for (const surface of SURFACES) {
    const ui = await $.ui.mount({
      ...result('Bash', {
        ...BASH_PLAIN,
        bashEditDiff: {
          files: [
            {
              filePath: '/repo/src/run.py',
              hunks: [hunk(['-OLD_LINE', '+NEW_LINE'])],
            },
            {
              filePath: '/repo/new.txt',
              created: true,
              hunks: [hunk(['+ADDED_LINE'])],
            },
            {
              filePath: '/repo/gone\r',
              deleted: true,
              hunks: [hunk(['-GONE_LINE'])],
            },
          ],
          moreFiles: 2,
          changedFiles: ['/repo/src/run.py', '/repo/.env'],
          unavailable: true,
          shared: true,
          screened: true,
        },
      }),
      requestId: `toolu_screened_many_${surface}`,
      surface,
    })

    const rows = await Promise.all(
      ['file-0', 'file-1', 'file-2'].map(
        async key => (await ui.find({ key }))?.text,
      ),
    )
    expect([surface, rows]).toEqual([
      surface,
      [
        '  Updated src/run.py +1 -1',
        '  Created new.txt +1',
        '  Deleted gone␍ -1',
      ],
    ])
    const texts = await ui.findAll({ type: 'Text' })
    const notes = texts
      .filter(text => text.props.dimColor === true)
      .map(text => text.text)
    expect([surface, notes]).toEqual([
      surface,
      [
        '  .env',
        '  … 1 more file',
        '  (part of the diff is unavailable)',
        '  (another command ran in this repository at the same time; a change made by either may show under either result)',
        '  (the lines are withheld: Claude Code screened this diff)',
      ],
    ])
    expect([
      surface,
      texts.filter(text => text.text.includes('_LINE')),
    ]).toEqual([surface, []])
    expect([surface, seen.output]).toEqual([surface, BASH_PLAIN])
    await ui.unmount()
  }
})

// What a screened diff goes to Claude Code as: each file's name and marks,
// its hunks emptied, and the diff's declared fields, `screened` left out.
const handedOn = (files: object[], diff: object = {}) => ({
  files: files.map(file => ({ ...file, hunks: [] })),
  moreFiles: 0,
  ...diff,
})
const secret = hunk(['+SECRET_LINE'])

// Wherever a screened diff still goes to Claude Code, it goes without its
// lines, should Claude Code's own drawing not heed `screened`: a git step,
// which Claude Code draws as a bare list of files with its own warning; a
// call whose command no transcript holds, or whose read failed; a view that
// draws results in full (ctrl+o, `--verbose`); a call marked interrupted or
// skipped; a diff of another shape, whose lines may sit in a field the mod
// does not know.
test('a screened diff handed to Claude Code goes without its lines', async ($, on) => {
  const seen = engine(on)

  const named = [{ filePath: firstFile.filePath }]
  const shaped = (diff: object) => ({
    ...BASH_PLAIN,
    bashEditDiff: { moreFiles: 0, screened: true, ...diff },
  })
  const cases: [string, object, Parameters<typeof result>[2], object][] = [
    ['git step', screenedBash(true), { command: 'git stash' }, handedOn(named)],
    ['not held', screenedBash(true), {}, handedOn(named)],
    [
      'read failed',
      screenedBash(true),
      { agent: agent({ isFailing: true }) },
      handedOn(named),
    ],
    ['full view', screenedBash(true), { isExpanded: true }, handedOn(named)],
    [
      'interrupted',
      { ...screenedBash(true), interrupted: true },
      {},
      handedOn(named),
    ],
    [
      'skipped',
      shaped({ files: [firstFile], skipped: true }),
      {},
      handedOn(named, { skipped: true }),
    ],
    [
      'hunks null',
      shaped({ files: [{ filePath: '/repo/a', created: true, hunks: null }] }),
      {},
      handedOn([{ filePath: '/repo/a', created: true }]),
    ],
    [
      'lines in a field the mod does not know',
      shaped({ files: [{ filePath: '/repo/a', patch: [secret] }] }),
      {},
      handedOn([{ filePath: '/repo/a' }]),
    ],
    ['files an object', shaped({ files: { a: secret } }), {}, handedOn([])],
    [
      'a file a bare string',
      shaped({ files: ['+SECRET_LINE'] }),
      {},
      handedOn([]),
    ],
  ]
  for (const [name, output, extra, diff] of cases) {
    const mounted = result('Bash', output, extra)
    if (name === 'not held') MAIN.delete(mounted.props.tool_use_id)
    const ui = await $.ui.mount({ ...mounted, surface: 'terminal' })

    expect([
      name,
      (await ui.find({ type: 'Text', text: /engine/ }))?.text,
    ]).toEqual([name, 'engine Bash with diff'])
    expect([name, seen.output]).toEqual([
      name,
      { ...output, bashEditDiff: diff },
    ])
    expect([name, JSON.stringify(seen.output).includes('SECRET')]).toEqual([
      name,
      false,
    ])
    await ui.unmount()
  }
})

// A hook that throws or overruns is handed on by Claude Code itself, with the
// result as it came, unless the hook's own handler answers first.
test('a screened diff goes without its lines when the mod fails', async ($, on) => {
  const seen = engine(on, { isCwdFailing: true })

  const ui = await $.ui.mount({
    ...result('Bash', screenedBash(true)),
    surface: 'terminal',
  })

  expect((await ui.find({ type: 'Text', text: /engine/ }))?.text).toBe(
    'engine Bash with diff',
  )
  expect(seen.output).toEqual({
    ...screenedBash(true),
    bashEditDiff: handedOn([{ filePath: firstFile.filePath }]),
  })
  await ui.unmount()
})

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
  const seen = engine(on)

  const mounted = result('Bash', BASH_WITH_DIFF)
  MAIN.delete(mounted.props.tool_use_id)
  const ui = await $.ui.mount({ ...mounted, surface: 'terminal' })

  expect((await ui.find({ type: 'Text', text: /engine/ }))?.text).toBe(
    'engine Bash with diff',
  )
  expect(await ui.find({ type: 'Button' })).toBeUndefined()
  // A diff not screened goes to Claude Code whole, its lines kept.
  expect(seen.output).toEqual(BASH_WITH_DIFF)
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

// A command no transcript holds stays unknown: it is not read for again on
// every redraw, though agents were read for it, one of them refused.
test('a command no transcript holds is not read for again', async ($, on) => {
  const seen = engine(on)

  agent()
  agent({ isRefused: true })
  const mounted = result('Bash', BASH_WITH_DIFF)
  MAIN.delete(mounted.props.tool_use_id)
  const first = await $.ui.mount({ ...mounted, surface: 'terminal' })
  await first.unmount()
  const readsAfterFirst = seen.reads
  const second = await $.ui.mount({ ...mounted, surface: 'terminal' })
  await second.unmount()

  expect(readsAfterFirst).toBeGreaterThan(0)
  expect(seen.reads).toBe(readsAfterFirst)
})

// A subagent's calls are in its own transcript, not the main conversation's;
// the Agent call that spawned it names it in the main one.
test('a Bash result from a subagent folds, its command read from that agent', async ($, on) => {
  engine(on)

  const ui = await $.ui.mount({
    ...result('Bash', BASH_WITH_DIFF, { agent: agent() }),
    surface: 'terminal',
  })

  expect((await ui.find({ type: 'Text', text: /engine/ }))?.text).toBe(
    'engine Bash',
  )
  expect((await ui.find({ key: 'file-0' }))?.text).toMatch(
    /Updated src\/run\.py \+2 -1/,
  )
  await ui.unmount()
})

// The agent's other call, a plain one, folds: the git step is left alone for
// what it is, not because the agent's transcript went unread.
test('a git step that moves the tree in a subagent is drawn untouched', async ($, on) => {
  engine(on)

  const holder = agent()
  for (const [command, isFolded] of [
    ['git stash', false],
    ['npm run format', true],
  ] as const) {
    const ui = await $.ui.mount({
      ...result('Bash', BASH_WITH_DIFF, { agent: holder, command }),
      surface: 'terminal',
    })

    expect([command, (await ui.find({ key: 'file-0' })) !== undefined]).toEqual(
      [command, isFolded],
    )
    await ui.unmount()
  }
})

// An agent a subagent spawned is named in its parent's transcript alone.
test('an agent spawned inside a subagent is found through its parent', async ($, on) => {
  const seen = engine(on)

  const parent = agent()
  const child = agent({ parent })
  const ui = await $.ui.mount({
    ...result('Bash', BASH_WITH_DIFF, { agent: child }),
    surface: 'terminal',
  })

  expect((await ui.find({ key: 'file-0' }))?.text).toMatch(/^▸ Updated/)
  expect(seen.agentReads).toEqual([parent, child])
  await ui.unmount()
})

// `{ deny }`: the session reads no transcript for that agent.
test('an agent whose transcript is refused is passed over', async ($, on) => {
  const seen = engine(on)

  const holder = agent()
  const refused = agent({ isRefused: true })
  const ui = await $.ui.mount({
    ...result('Bash', BASH_WITH_DIFF, { agent: holder }),
    surface: 'terminal',
  })

  expect((await ui.find({ key: 'file-0' }))?.text).toMatch(/^▸ Updated/)
  expect(seen.agentReads).toEqual([refused, holder])
  await ui.unmount()
})

// A session may have run many agents: the newest is read first, since a call
// just made is most likely its, and none after the call is found. Older
// agents' Agent calls lie beyond the newest 64 entries, as in a long session.
test('agents are read newest first, and only until the call is found', async ($, on) => {
  const seen = engine(on)

  agent()
  pushOutOfRecent()
  const newer = agent()
  const ui = await $.ui.mount({
    ...result('Bash', BASH_WITH_DIFF, { agent: newer }),
    surface: 'terminal',
  })

  expect(await ui.find({ key: 'file-0' })).toBeDefined()
  expect(seen.agentReads).toEqual([newer])
  await ui.unmount()
})

// The whole transcript names an agent the newest 64 entries no longer hold.
test('an agent spawned before the newest 64 entries is found', async ($, on) => {
  const seen = engine(on)

  const older = agent()
  const mounted = result('Bash', BASH_WITH_DIFF, { agent: older })
  pushOutOfRecent()
  const ui = await $.ui.mount({ ...mounted, surface: 'terminal' })

  expect(await ui.find({ key: 'file-0' })).toBeDefined()
  expect(seen.agentReads).toEqual([older])
  await ui.unmount()
})

test('a call the main transcript holds reads no agent transcript', async ($, on) => {
  const seen = engine(on)

  agent()
  const ui = await $.ui.mount({
    ...result('Bash', BASH_WITH_DIFF),
    surface: 'terminal',
  })

  expect(await ui.find({ key: 'file-0' })).toBeDefined()
  expect(seen.agentReads).toEqual([])
  expect(seen.reads).toBe(1)
  await ui.unmount()
})

test('rows drawn together fold, a main and a subagent call alike', async ($, on) => {
  engine(on)

  const holder = agent()
  const mounts = await Promise.all([
    $.ui.mount({ ...result('Bash', BASH_WITH_DIFF), surface: 'terminal' }),
    $.ui.mount({
      ...result('Bash', BASH_WITH_DIFF, { agent: holder }),
      surface: 'terminal',
    }),
  ])

  for (const ui of mounts) {
    expect(await ui.find({ key: 'file-0' })).toBeDefined()
    await ui.unmount()
  }
})

// Rows drawn while a lookup reads agents, for calls made after that lookup
// read the main transcript: they get a lookup of their own, not a miss, and
// it serves each of them, a main and a subagent call alike.
test('rows drawn while a lookup runs fold all the same', async ($, on) => {
  engine(on)
  const clock = mock.clock(on)

  const held = gate()
  const holder = agent({ held: held.promise })
  const first = $.ui.mount({
    ...result('Bash', BASH_WITH_DIFF, { agent: holder }),
    surface: 'terminal',
  })
  await clock.settle()
  const lateCall = result('Bash', BASH_WITH_DIFF)
  const late = $.ui.mount({ ...lateCall, surface: 'terminal' })
  const lateInAgent = $.ui.mount({
    ...result('Bash', BASH_WITH_DIFF, { agent: agent() }),
    surface: 'terminal',
  })
  await clock.settle()
  held.open()
  const mounts = await Promise.all([first, late, lateInAgent])

  for (const ui of mounts) {
    expect(await ui.find({ key: 'file-0' })).toBeDefined()
    await ui.unmount()
  }
  const again = await $.ui.mount({
    ...lateCall,
    requestId: `${lateCall.requestId}/again`,
    surface: 'terminal',
  })
  expect(await again.find({ key: 'file-0' })).toBeDefined()
  await again.unmount()
})

// A row waits for the pass that serves it, not for the passes after it that
// serve rows drawn later: those would hold it blank, on its own time.
test('a row is drawn once its own pass is done', async ($, on) => {
  engine(on)
  const clock = mock.clock(on)

  const firstHeld = gate()
  const laterHeld = gate()
  let isFirstDrawn = false
  const first = $.ui.mount({
    ...result('Bash', BASH_WITH_DIFF, {
      agent: agent({ held: firstHeld.promise }),
    }),
    surface: 'terminal',
  })
  void first.then(() => {
    isFirstDrawn = true
  })
  await clock.settle()
  const later = $.ui.mount({
    ...result('Bash', BASH_WITH_DIFF, {
      agent: agent({ held: laterHeld.promise }),
    }),
    surface: 'terminal',
  })
  await clock.settle()
  firstHeld.open()
  await clock.settle()

  expect(isFirstDrawn).toBe(true)
  laterHeld.open()
  for (const ui of await Promise.all([first, later])) {
    expect(await ui.find({ key: 'file-0' })).toBeDefined()
    await ui.unmount()
  }
})

// Several rows that join a running lookup share the next pass; each call it
// misses is remembered, so none is read for again.
test('calls no transcript holds are each remembered, drawn together', async ($, on) => {
  const seen = engine(on)
  const clock = mock.clock(on)

  const held = gate()
  const first = $.ui.mount({
    ...result('Bash', BASH_WITH_DIFF, { agent: agent({ held: held.promise }) }),
    surface: 'terminal',
  })
  await clock.settle()
  const lost = [result('Bash', BASH_WITH_DIFF), result('Bash', BASH_WITH_DIFF)]
  for (const mounted of lost) MAIN.delete(mounted.props.tool_use_id)
  const lostMounts = lost.map(mounted =>
    $.ui.mount({ ...mounted, surface: 'terminal' }),
  )
  await clock.settle()
  held.open()
  for (const ui of await Promise.all([first, ...lostMounts])) await ui.unmount()

  const readsBefore = seen.reads
  for (const mounted of lost) {
    const ui = await $.ui.mount({
      ...mounted,
      requestId: `${mounted.requestId}/again`,
      surface: 'terminal',
    })
    await ui.unmount()
  }
  expect(seen.reads).toBe(readsBefore)
})

// A read that fails says nothing of the calls that transcript holds: the
// row is drawn in full this time, and its call is looked up again next time.
test('a call behind a read that fails is looked up again', async ($, on) => {
  const seen = engine(on)

  const failing = agent({ isFailing: true })
  const mounted = result('Bash', BASH_WITH_DIFF, { agent: failing })
  for (const requestId of [mounted.requestId, `${mounted.requestId}/again`]) {
    const ui = await $.ui.mount({ ...mounted, requestId, surface: 'terminal' })
    expect((await ui.find({ type: 'Text', text: /engine/ }))?.text).toBe(
      'engine Bash with diff',
    )
    await ui.unmount()
  }

  expect(seen.agentReads.filter(id => id === failing)).toHaveLength(2)
})

// The call the failed read was for is not left waiting, so a later call the
// main transcript holds costs one read, as without the failure.
test('a read that fails holds up no later lookup', async ($, on) => {
  const seen = engine(on)

  const failing = agent({ isFailing: true })
  const lost = await $.ui.mount({
    ...result('Bash', BASH_WITH_DIFF, { agent: failing }),
    surface: 'terminal',
  })
  await lost.unmount()
  const readsBefore = seen.reads
  const ui = await $.ui.mount({
    ...result('Bash', BASH_WITH_DIFF),
    surface: 'terminal',
  })

  expect(await ui.find({ key: 'file-0' })).toBeDefined()
  expect(seen.reads - readsBefore).toBe(1)
  await ui.unmount()
})

// Each way a lookup can come back empty-handed leaves a line in the debug
// log: a refused read with its reason, a failed one, the calls not found.
test('a refused or failed read and a call not found are logged to debug', async ($, on) => {
  const seen = engine(on)

  const refused = agent({ isRefused: true })
  const failing = agent({ isFailing: true })
  const mounted = result('Bash', BASH_WITH_DIFF, { agent: failing })
  const ui = await $.ui.mount({ ...mounted, surface: 'terminal' })
  await ui.unmount()

  const debug = seen.logs
    .filter(line => line.to === 'debug')
    .map(line => line.text)
    .join('\n')
  for (const words of [
    `${refused} read refused: no transcript for ${refused}`,
    `${failing} read failed`,
    `no command found for ${mounted.props.tool_use_id}`,
  ]) {
    expect(debug).toContain(words)
  }
  expect(seen.logs.filter(line => line.to !== 'debug')).toEqual([])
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
