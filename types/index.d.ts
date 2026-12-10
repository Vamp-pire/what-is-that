export type Style = 1 | 2 | 3 | 4
export type Term = { term: string; meaning: string }

declare module 'claude-code' {
  interface PluginState {
    'what-is-that': { style: Shaped<Style>; terms: Shaped<Term[]>; open: Shaped<string[]> }
  }
}
