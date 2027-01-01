/** Paper is white: whatever the theme on screen, the words that print are dark. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const styles = (name: string) => readFileSync(join(import.meta.dirname, '../styles', name), 'utf8');

describe('printing in the dark theme', () => {
  const print = /@media print \{\s*:root\[data-theme='dark'\] \{([^}]*)\}/.exec(
    styles('index.css'),
  )?.[1];

  it.each(['text', 'text-muted', 'text-faint', 'ink', 'positive', 'attention', 'critical', 'info'])(
    'prints --color-%s in black',
    (token) => {
      expect(print).toContain(`--color-${token}: black;`);
    },
  );

  it('prints on white', () => {
    expect(print).toContain('--color-canvas: white;');
    expect(print).toContain('color-scheme: light;');
  });
});
