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

    await ui.press({ key: 'toggle' })
    expect((await ui.find({ type: 'Text', text: /engine/ }))?.text).toBe(
      'engine Edit',
    )
    expect((await ui.find({ key: 'toggle' }))?.text).toMatch(/hide diff/)

    await ui.press({ key: 'toggle' })
    expect(await ui.find({ type: 'Text', text: /engine/ })).toBeUndefined()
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
    expect((await ui.find({ type: 'Text', text: /engine/ }))?.text).toBe(
      'engine Bash with diff',
    )
    await ui.unmount()
  }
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
