// The values collapse-diffs keeps in `$.state`, one session long.

// Whether one tool result's diff, or one changed file's under a Bash result,
// is shown.
export type DiffShown = boolean

// Whether a Bash command has a git step that can move the working tree.
export type MovesTree = boolean

declare module 'claude-code' {
  interface PluginState {
    'collapse-diffs': {
      // One member per Edit or Write result (its tool_use_id) and per changed
      // file under a Bash result (`<tool_use_id>/<index>`).
      isOpen: StateFamily<DiffShown>
      // One member per Bash result (its tool_use_id).
      movesTree: StateFamily<MovesTree>
    }
  }
}
