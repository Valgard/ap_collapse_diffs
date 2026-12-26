# Development

## Prerequisites

- Claude Code with the mod API. The mod is developed against 2.1.351; the API
  is early access and may change between releases.
- Node.js and npm for the dev tools (`npm install`).

## Layout

| File                                  | Role                                                                     |
| ------------------------------------- | ------------------------------------------------------------------------ |
| `.claude-plugin/plugin.json`          | Manifest: name, version, description, author; `types` names the contract |
| `hooks/hooks.json`                    | Lists the hook modules: `./register.tsx`                                 |
| `hooks/register.tsx`                  | The whole mod: the `ui.render` hook on `ToolResult`                      |
| `types/index.d.ts`                    | State contract: the family `isOpen`                                      |
| `tests/collapse.test.tsx`             | Test-kit tests, run by `claude plugin test`                              |
| `package.json`, `package-lock.json`   | Scripts and dev dependencies; no runtime dependencies                    |
| `tsconfig.json`                       | TypeScript settings, including `.claude-plugin/types`                    |
| `eslint.config.js`                    | typescript-eslint recommended, plus `ignoreRestSiblings`                 |
| `.prettierrc.json`, `.prettierignore` | Formatting                                                               |
| `knip.json`                           | Entry points for the dead-code check                                     |
| `.gitignore`                          | Ignores `node_modules/`, `.claude-plugin/types/` and local files         |
| `README.md`, `CLAUDE.md`              | User documentation; rules for coding agents                              |
| `docs/`                               | This file and [architecture.md](architecture.md)                         |

## Scripts

| Script                 | Runs                       |
| ---------------------- | -------------------------- |
| `npm test`             | `claude plugin test .`     |
| `npm run validate`     | `claude plugin validate .` |
| `npm run typecheck`    | `tsc -p .`                 |
| `npm run lint`         | `eslint .`                 |
| `npm run format`       | `prettier --write .`       |
| `npm run format:check` | `prettier --check .`       |
| `npm run knip`         | `knip`                     |

## Types and `.claude-plugin/types`

Claude Code writes its type declarations to `.claude-plugin/types/` when it
loads the mod, and again on every later load. Before the first load,
`npm run typecheck` fails with `TS2307: Cannot find module 'claude-code'`;
`npm test` and `npm run validate` do not need the folder. Never edit it.

`claude-code` is a module the engine supplies, not an npm package, hence
`ignoreDependencies` in `knip.json`. JSX compiles against `h` and `Fragment`
(see `tsconfig.json`), and the elements (`Box`, `Button`, `Code`, `Text`) come
from `$.ui.resolve(e)`.

## Loader rules that `tsc` and ESLint miss

`claude plugin validate` and `claude plugin test` refuse these; the compiler
and the linter do not:

- Inside `register`, no second binding named `on`: a lambda parameter `on`
  shadows the one `register` receives and is refused. The test files are not
  scanned.
- `read` and `update` need a reference the loader can read statically: a
  literal, or `atom` / `memberOf` / `derive` right at the call or in a `const`
  of the file. A local `const open = memberOf(…)` in the hook is fine; a
  helper function that builds or returns a reference is refused.
- In a reference, `plugin` and `key` are literals; only a member's `id` may be
  computed.
- The state contract `types/index.d.ts` exports types only; `export {}` is
  refused.

## Test-kit patterns

- `engine(on, { isCwdFailing })` registers a stand-in beneath the mod: a
  `ToolResult` renderer that draws `engine <tool>`, plus ` with diff` while
  `bashEditDiff` still reaches it, a `session.cwd` hook that answers
  `{ value: '/repo' }` (or throws with `isCwdFailing`, so the mod's hook
  fails and its `.catch` answers), and a
  `session.messages` hook. That hook answers with one row per call, in the
  order made, and with the newest `last` alone when `last` is given: without
  `agentId` the main transcript (`MAIN`), with it that agent's, or
  `{ deny }` for an agent made with `isRefused` or never made; an agent made
  with `isFailing` throws, which the kit reports as the stand-in's hook
  skipped and which reaches the mod as a rejected read. A `ui.log` hook keeps
  the lines the mod logs. A test sees from it whether the mod called `next`;
  the `seen` it returns holds the last output handed over (`seen.output`, to
  check whole), how often a transcript was read (`seen.reads`), which agents'
  were read, in order (`seen.agentReads`), and the logged lines with their
  sink (`seen.logs`).
- `result(tool, output, extra)` builds a mount with a fresh call id each time
  and, for Bash, records the call (`extra.command`, by default
  `npm run format`) in `MAIN`, so the mod finds it in the transcript; with
  `extra.agent`, in that agent's transcript instead (an unknown agent
  throws).
- `agent({ parent, isRefused, isFailing, held })` makes a subagent with a
  fresh id and records the Agent call naming it in the main transcript, or
  in `parent`'s. Unless refused, its reads wait on `held`, a promise from
  `gate()` the test opens, so a test can draw a row while a lookup is under
  way: mount without awaiting, then `await mock.clock(on).settle()` before
  the next step. `pushOutOfRecent()` records 64 main calls, which push what
  came before them out of a `last: 64` read.
- `engine(on)` empties `MAIN` and the agents, so each test sees only its own:
  an agent another test left failing, or held behind a gate it never opened,
  would otherwise fail or hang this test's lookups. The mod's own state (its
  command cache, the waiting ids) starts fresh in every test too.
- A hook answering a call on `$` returns `{ value }`; one for an event returns
  the event's own result.
- An errored result's `output` is a string.
- State follows the `requestId`: within one test, give each surface or case
  its own `requestId`. Every `test(...)` starts with fresh state.
- Find elements by `key` (`toggle`, `file-<index>`, `fold`), and shown diffs
  with `findAll({ type: 'Code' })` and their `props.source`. Collect the dim
  notes under a Bash result by `props.dimColor === true`: a screened diff's
  row is a `Text` that starts with spaces too.

## Workflow

- **Test first.** Start a new hook module as an empty shell,
  `export const register: Register = () => {}`, so a failing test fails on the
  missing behaviour, not on a missing module.
- **Mutation probe.** For a new assertion, break the behaviour on purpose,
  see exactly that test fail, then restore the code.
- **Probe test.** For an unclear failure, write a throwaway test that looks at
  what the stand-in receives, and delete it afterwards.
- **Live check.** The test kit never paints a surface. A rendering change
  needs a look in a real session with the mod loaded: one `Edit` and one Bash
  call that changes a file, and for the lookup one such Bash call made by a
  subagent, seen in that agent's transcript. Load the branch for one session
  with `claude --plugin-dir <worktree> --debug-file <log>`, started in a git
  repository (outside one, Bash results carry no diff); it overrides the
  installed mod. A state real sessions do not produce, such as a screened
  diff, is seen live in a throwaway copy outside the repository whose
  `isScreened` returns `true`, with a `$.ui.log` line that shows what the
  hook received.
- **Diagnosis.** When a Bash diff stays drawn in full in real use, start from
  the `collapse-diffs:` lines in Claude Code's debug log: they name each
  refused or failed read and each call not found.

## After a Claude Code release

1. Read the version in the first line of
   `.claude-plugin/types/claude-code/index.d.ts`.
2. In `.claude-plugin/types/claude-code-tools/index.d.ts`, check `Bash`'s
   `bashEditDiff` (`files`, `hunks`, `moreFiles`, `changedFiles`, `shared`,
   `unavailable`, `skipped`, and `screened`: the types name it only in
   `bashEditDiff`'s comment, so check that the comment still names it; a
   renamed `screened` fails no test, as the tests spell it themselves) and
   `interrupted`, and `Edit`'s and `Write`'s
   `structuredPatch`, `staged`, `type` and `content`. In
   `claude-code/index.d.ts`, check `ToolResult` (`isErrored`, `isExpanded`,
   `tool_use_id`), `CodeProps`, `memberOf`, `SessionMessage` /
   `ToolUseSummary` (`toolUses`, `tool_use_id`, `input`, `agentId`), and
   `$.session.messages` (`last`, `agentId`, the `{ deny }` result
   `SessionMessagesDeny` and when it comes: decision 13 rests on an agent's
   refusal lasting), and `$.ui.log` (`to: 'debug'`). A renamed `agentId` would leave
   every subagent's Bash diff in full again with no test failing, as the
   stand-in spells the field itself. The folder's own `.gitignore` ignores
   every file in it, so search it with a tool that does not honour
   `.gitignore` (`command grep`, `rg --no-ignore`); otherwise a search finds
   nothing and reads as "removed".
3. Run every check: format, typecheck, lint, knip, validate, test.
4. Check one file-changing Bash call live, and one with a git step such as
   `git stash`: what Claude Code's notes mean, and which git steps it warns
   about (`TREE_MOVING`), is not in the types. Check too that the binary's
   host-protocol note still names `screened`, as decision 14 rests on it
   (`LC_ALL=C command grep -a -o -E '.{0,200}screened.{0,200}' <binary>`).

## Conventions

- Check the whole shape before a cast (`isRecord`, `isStrings`, `isPatch`);
  an unknown shape goes to `next(e)`, through `handOn`, which takes a screened
  diff's lines out (decision 14; there any `screened` value but `false`
  counts as screened). Every new path to `next(e)` goes through `handOn`;
  the hook's `.catch` does the same for a hook that fails. Under Bash, build
  everything the hook draws before it calls `next`.
- Pass every text from a diff, a path or a file's content through `visible`
  (names, paths, including `Code`'s `path`) or `visibleLines` (a file's lines)
  before it reaches `Code` or `Text`.
- Derive types from Claude Code's declarations
  (`BuiltinToolResults['Bash']['bashEditDiff']`, `PatchHunk`) instead of
  writing them by hand.
- Buttons and the `fold` box carry stable keys; the tests find and press by
  them.
- Colours are theme keys: `success` for `+N`, `error` for `-M`.
- Prettier: no semicolons, single quotes, trailing commas,
  `arrowParens: avoid`.
- `import type` stays on its own line, apart from value imports.
- The ESLint option `ignoreRestSiblings` is load-bearing:
  `const { bashEditDiff, ...withoutDiff }` is how the field is left out.
- Commit messages follow Conventional Commits.
