import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Test support: reads `src/styles/tokens.css`, the single place colours are written, into one
 * `name -> hex` map per theme. Light is the `@theme static` block; dark is
 * `:root[data-theme='dark']` and starts from the light values (every dark value is written out,
 * but a token it leaves alone keeps its light value, as in the browser).
 */
export const THEMES = ['light', 'dark'] as const;
export type ThemeName = (typeof THEMES)[number];
export type TokenMap = Readonly<Record<string, string>>;

export const TOKENS_CSS_PATH = join(import.meta.dirname, '..', 'styles', 'tokens.css');

const COMMENT_START = '/*';
const COMMENT_END = '*/';
const COLOUR_PREFIX = '--color-';
const VAR_PREFIX = 'var(';
const HEX_LENGTH = 7;
const HEX_DIGITS = '0123456789abcdefABCDEF';
const MAX_ALIAS_DEPTH = 8;
const LIGHT_OPENER = '@theme static';
const DARK_OPENER = ":root[data-theme='dark']";

export function readTokensCss(): string {
  return readFileSync(TOKENS_CSS_PATH, 'utf8');
}

/** The css with every block comment removed, so a `;` or `:` in prose cannot be read as a token. */
export function stripComments(css: string): string {
  const [head = '', ...rest] = css.split(COMMENT_START);
  return (
    head +
    rest.map((chunk) => chunk.slice(chunk.indexOf(COMMENT_END) + COMMENT_END.length)).join('')
  );
}

/** The text between the braces of the block that starts at `opener`. */
export function blockBody(source: string, opener: string): string {
  // Comments are dropped first: the file's own header mentions the dark selector in prose.
  const css = stripComments(source);
  const start = css.indexOf(opener);
  if (start < 0) throw new Error(`tokens.css has no block "${opener}".`);
  const open = css.indexOf('{', start);
  const close = css.indexOf('\n}', open);
  if (open < 0 || close < 0) throw new Error(`tokens.css block "${opener}" is not closed.`);
  return css.slice(open + 1, close);
}

/** `#rrggbb` only: three-digit and eight-digit forms are not used for tokens. */
export function isHex(value: string): boolean {
  return (
    value.length === HEX_LENGTH &&
    value.startsWith('#') &&
    value
      .slice(1)
      .split('')
      .every((ch) => HEX_DIGITS.includes(ch))
  );
}

/** Every `--name: value;` of a block body, in order, with the raw value text. */
export function declarations(body: string): Record<string, string> {
  const entries = stripComments(body)
    .split(';')
    .map((part): [string, string] => {
      const colon = part.indexOf(':');
      return [part.slice(0, colon).trim(), part.slice(colon + 1).trim()];
    })
    .filter(([name]) => name.startsWith('--'));
  return Object.fromEntries(entries);
}

/** Follows `var(--x)` aliases to a hex; leaves anything else (color-mix, shadows) out. */
function resolveHex(all: Record<string, string>): Record<string, string> {
  const follow = (value: string, depth: number): string | undefined => {
    if (isHex(value)) return value.toLowerCase();
    const isAlias = value.startsWith(VAR_PREFIX) && value.endsWith(')');
    const next = isAlias ? all[value.slice(VAR_PREFIX.length, -1)] : undefined;
    return next === undefined || depth > MAX_ALIAS_DEPTH ? undefined : follow(next, depth + 1);
  };
  const resolved = Object.entries(all).map(([name, value]) => [name, follow(value, 0)] as const);
  return Object.fromEntries(
    resolved.filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
}

/** `--color-*` hex tokens per theme, with the leading `--color-` removed from each name. */
export function readThemes(css: string = readTokensCss()): Record<ThemeName, TokenMap> {
  const light = declarations(blockBody(css, LIGHT_OPENER));
  const dark = { ...light, ...declarations(blockBody(css, DARK_OPENER)) };
  const colours = (all: Record<string, string>): TokenMap =>
    Object.fromEntries(
      Object.entries(resolveHex(all))
        .filter(([name]) => name.startsWith(COLOUR_PREFIX))
        .map(([name, hex]) => [name.slice(COLOUR_PREFIX.length), hex]),
    );
  return { light: colours(light), dark: colours(dark) };
}

/** The raw declarations each theme block writes, for tests about which tokens a block defines. */
export function readBlocks(
  css: string = readTokensCss(),
): Record<ThemeName, Record<string, string>> {
  return {
    light: declarations(blockBody(css, LIGHT_OPENER)),
    dark: declarations(blockBody(css, DARK_OPENER)),
  };
}
