// The values collapse-diffs keeps in `$.state`, one session long.

// Whether one tool result's diff is shown.
export type DiffShown = boolean

declare module 'claude-code' {
  interface PluginState {
    'collapse-diffs': {
      // One member per tool result, keyed by its tool_use_id.
      isOpen: StateFamily<DiffShown>
    }
  }
}
