import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { palettes } from './palettes.js';

const css = readFileSync(new URL('../../../web/src/styles/tokens.css', import.meta.url), 'utf8');
const name = (key: string) =>
  `--color-${key.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;

/** The first value of a token is the light one; the dark one is in the `data-theme` block. */
const values = (key: string): string[] =>
  [...css.matchAll(new RegExp(`${name(key)}: (#[0-9a-f]{6});`, 'g'))].map(
    (found) => found[1] ?? '',
  );

describe('the colours of the app', () => {
  it.each(Object.keys(palettes.light))('%s is the web token in both themes', (key) => {
    const token = key as keyof (typeof palettes)['light'];

    const [light, ...others] = values(key);

    expect(palettes.light[token]).toBe(light);
    // A token with no dark value of its own (the yellow) is the same in both.
    expect(palettes.dark[token]).toBe(others.at(-1) ?? light);
  });
});
