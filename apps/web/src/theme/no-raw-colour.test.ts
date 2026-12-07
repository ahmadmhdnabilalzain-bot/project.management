import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Colours are written in one place, `src/styles/tokens.css`. Everything else uses a token by name
 * (`bg-surface`, `text-text-muted`, `var(--color-accent)`), so a theme change is one file and a
 * dark-mode miss is impossible. This test fails on a raw colour anywhere else in `src`.
 */
const SRC = join(import.meta.dirname, '..');
const ALLOWED = new Set(['styles/tokens.css']);
const EXTENSIONS = ['.ts', '.tsx', '.css'];
const isTest = (file: string): boolean => file.endsWith('.test.ts') || file.endsWith('.test.tsx');

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return filesUnder(path);
    return EXTENSIONS.some((ext) => name.endsWith(ext)) ? [path] : [];
  });
}

const sources = filesUnder(SRC)
  .map((path) => relative(SRC, path))
  .filter((file) => !ALLOWED.has(file) && !isTest(file));

// A hex colour: matches "#0b6b57", "#fff", "#00000080"; rejects "#main-content", "#root", "#${id}".
// Tester: https://regex101.com/?regex=%23%28%3F%3A%5B0-9a-f%5D%7B3%2C4%7D%7C%5B0-9a-f%5D%7B6%7D%7C%5B0-9a-f%5D%7B8%7D%29%5Cb&flags=gi&testString=%230b6b57%0A%23fff%0A%23main-content
const HEX = /#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\b/gi;

// A colour function: matches "rgb(0 0 0)", "hsl(", "oklch(", "color(display-p3"; rejects "color-mix(", "currentColor".
// Tester: https://regex101.com/?regex=%5Cb%28%3F%3Argba%3F%7Chsla%3F%7Chwb%7Clab%7Clch%7Coklab%7Coklch%7Ccolor%29%5C%28&flags=gi&testString=rgb%280%200%200%29%0Acolor-mix%28in%20srgb
const FUNCTION = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/gi;

// A Tailwind palette colour utility: matches "bg-white", "text-slate-500", "border-red-700", "ring-black/50";
// rejects "bg-surface", "text-text-muted", "border-border", "text-accent-text".
// Tester: https://regex101.com/?regex=%5Cb%28%3F%3Abg%7Ctext%7Cborder%7Cring%7Coutline%7Cfill%7Cstroke%7Cfrom%7Cvia%7Cto%7Cdivide%7Cdecoration%7Ccaret%7Cplaceholder%29-%28%3F%3Awhite%7Cblack%7C%28%3F%3Aslate%7Cgray%7Czinc%7Cneutral%7Cstone%7Cred%7Corange%7Camber%7Cyellow%7Clime%7Cgreen%7Cemerald%7Cteal%7Ccyan%7Csky%7Cblue%7Cindigo%7Cviolet%7Cpurple%7Cfuchsia%7Cpink%7Crose%29%28%3F%3A-%5Cd%7B2%2C3%7D%29%3F%29%5Cb&flags=g&testString=bg-white%0Atext-slate-500%0Abg-surface
const PALETTE =
  /\b(?:bg|text|border|ring|outline|fill|stroke|from|via|to|divide|decoration|caret|placeholder)-(?:white|black|(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)(?:-\d{2,3})?)\b/g;

const RULES = [
  { name: 'hex colour', pattern: HEX },
  { name: 'colour function', pattern: FUNCTION },
  { name: 'palette utility', pattern: PALETTE },
];

function violations(file: string, text: string): string[] {
  return RULES.flatMap(({ name, pattern }) =>
    [...text.matchAll(pattern)].map((match) => `${file}: ${name} "${match[0]}"`),
  );
}

describe('no raw colours outside tokens.css', () => {
  it('scans the source files', () => {
    expect(sources.length).toBeGreaterThan(30);
    expect(sources).toContain('components/ui/button.tsx');
    expect(sources).toContain('styles/index.css');
    expect(sources).not.toContain('styles/tokens.css');
  });

  it('finds no hex colour, colour function or palette utility in a component, a stylesheet or a script', () => {
    const found = sources.flatMap((file) =>
      violations(file, readFileSync(join(SRC, file), 'utf8')),
    );
    expect(found).toEqual([]);
  });

  it('would catch each kind of raw colour (the rules themselves are tested)', () => {
    expect(violations('x.tsx', 'className="bg-white text-slate-500 border-red-700"')).toHaveLength(
      3,
    );
    expect(violations('x.css', 'color: #0b6b57; background: #fff')).toHaveLength(2);
    expect(violations('x.css', 'color: rgb(0 0 0 / 50%)')).toHaveLength(1);
    expect(
      violations('x.tsx', 'className="bg-surface text-text-muted border-border text-accent-text"'),
    ).toEqual([]);
    expect(violations('x.tsx', 'href="#main-content" fill="currentColor"')).toEqual([]);
  });
});
