import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  readBlocks as blocksOf,
  readThemes as themesOf,
  type ThemeName,
  type TokenMap,
} from '@pm/client-config';

/** Test support: the shared token reader, pointed at this app's `src/styles/tokens.css`. */
export {
  blockBody,
  declarations,
  isHex,
  stripComments,
  THEMES,
  type ThemeName,
  type TokenMap,
} from '@pm/client-config';

export const TOKENS_CSS_PATH = join(import.meta.dirname, '..', 'styles', 'tokens.css');

export function readTokensCss(): string {
  return readFileSync(TOKENS_CSS_PATH, 'utf8');
}

export function readThemes(css: string = readTokensCss()): Record<ThemeName, TokenMap> {
  return themesOf(css);
}

export function readBlocks(
  css: string = readTokensCss(),
): Record<ThemeName, Record<string, string>> {
  return blocksOf(css);
}
