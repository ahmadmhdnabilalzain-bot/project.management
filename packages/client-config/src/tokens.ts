/**
 * Reads the colour tokens of `apps/web/src/styles/tokens.css`, the single place colours are
 * written, into one `name -> hex` map per theme. Light is the `@theme static` block; dark is
 * `:root[data-theme='dark']` and starts from the light values, as in the browser.
 */
export const THEMES = ['light', 'dark'] as const;
export type ThemeName = (typeof THEMES)[number];
export type TokenMap = Readonly<Record<string, string>>;
export type ThemeOverrides = Readonly<Partial<Record<ThemeName, TokenMap>>>;

const COMMENT_START = '/*';
const COMMENT_END = '*/';
export const COLOUR_PREFIX = '--color-';
const VAR_PREFIX = 'var(';
const MAX_ALIAS_DEPTH = 8;
const LIGHT_OPENER = '@theme static';
const DARK_OPENER = ":root[data-theme='dark']";

/** `#rrggbb` only: three-digit and eight-digit forms are not used for tokens. */
export function isHex(value: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(value);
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

/** The raw declarations each theme block writes. */
export function readBlocks(css: string): Record<ThemeName, Record<string, string>> {
  return {
    light: declarations(blockBody(css, LIGHT_OPENER)),
    dark: declarations(blockBody(css, DARK_OPENER)),
  };
}

/** Follows `var(--x)` aliases to a hex; leaves anything else (color-mix, shadows) out. */
function resolveColours(all: Record<string, string>): TokenMap {
  const follow = (value: string, depth: number): string | undefined => {
    if (isHex(value)) return value.toLowerCase();
    const isAlias = value.startsWith(VAR_PREFIX) && value.endsWith(')');
    const next = isAlias ? all[value.slice(VAR_PREFIX.length, -1)] : undefined;
    return next === undefined || depth > MAX_ALIAS_DEPTH ? undefined : follow(next, depth + 1);
  };
  return Object.fromEntries(
    Object.entries(all).flatMap(([name, value]) => {
      const hex = name.startsWith(COLOUR_PREFIX) ? follow(value, 0) : undefined;
      return hex === undefined ? [] : [[name.slice(COLOUR_PREFIX.length), hex]];
    }),
  );
}

const asDeclarations = (tokens: TokenMap = {}): Record<string, string> =>
  Object.fromEntries(Object.entries(tokens).map(([name, hex]) => [COLOUR_PREFIX + name, hex]));

/**
 * `--color-*` hex tokens per theme, without the `--color-` prefix, with a client's overrides
 * applied. An override of the light theme does not change the dark one, exactly as the CSS of
 * {@link themeCss} behaves.
 */
export function readThemes(
  css: string,
  overrides: ThemeOverrides = {},
): Record<ThemeName, TokenMap> {
  const blocks = readBlocks(css);
  return {
    light: resolveColours({ ...blocks.light, ...asDeclarations(overrides.light) }),
    dark: resolveColours({ ...blocks.light, ...blocks.dark, ...asDeclarations(overrides.dark) }),
  };
}

/** The CSS that applies overrides in the browser. Empty when there is nothing to override. */
export function themeCss(overrides: ThemeOverrides): string {
  const selectors: Record<ThemeName, string> = {
    light: ":root:not([data-theme='dark'])",
    dark: DARK_OPENER,
  };
  return THEMES.flatMap((theme) => {
    const lines = Object.entries(asDeclarations(overrides[theme])).map(
      ([name, hex]) => `  ${name}: ${hex};`,
    );
    return lines.length === 0 ? [] : [`${selectors[theme]} {\n${lines.join('\n')}\n}\n`];
  }).join('');
}
