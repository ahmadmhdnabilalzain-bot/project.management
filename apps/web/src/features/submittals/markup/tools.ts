/** The tools, in the order of the toolbar, each with its key. */
export const TOOLS = [
  { tool: 'pan', key: 'h' },
  { tool: 'select', key: 'v' },
  { tool: 'pen', key: 'p' },
  { tool: 'highlight', key: 'm' },
  { tool: 'rectangle', key: 'r' },
  { tool: 'cloud', key: 'c' },
  { tool: 'arrow', key: 'a' },
  { tool: 'text', key: 't' },
  { tool: 'comment', key: 'n' },
] as const;
export type Tool = (typeof TOOLS)[number]['tool'];
