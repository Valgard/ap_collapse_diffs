# collapse-diffs

Rules for coding agents in this repository. Layout, loader rules, test
patterns and workflow:

@docs/development.md

- If `claude` is a shell function in your shell, call
  `command claude plugin …` instead.
- After every change run the full check chain, and keep all of it green:
  `npm run format`, `npm run typecheck`, `npm run lint`, `npm run knip`,
  `npm run validate`, `npm test`.
- Never edit `.claude-plugin/types/`; Claude Code rewrites it on every load.
- A green test run never paints a surface. Report a rendering change as done
  only after a live check: ask the user for one `Edit` and one Bash call that
  changes a file, in a session with the mod loaded.
- Write documentation in English.
