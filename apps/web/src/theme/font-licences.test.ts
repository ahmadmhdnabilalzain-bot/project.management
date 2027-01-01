import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import packageJson from '../../package.json';

/*
 * The SIL Open Font License lets us sell the product with these fonts inside, on the condition that
 * the licence text travels with them. Vite copies `public/licences` into the build unchanged.
 */
const WEB_ROOT = resolve(import.meta.dirname, '..', '..');
const SCOPES = ['@fontsource/', '@fontsource-variable/'];
const packages = Object.keys(packageJson.dependencies).filter((name) =>
  SCOPES.some((scope) => name.startsWith(scope)),
);
const fontOf = (name: string) => name.slice(name.indexOf('/') + 1);
const fonts = packages.map(fontOf);

describe('font licences', () => {
  it('finds the bundled fonts', () => {
    expect(fonts).toEqual(expect.arrayContaining(['alexandria', 'inter']));
  });

  it.each(packages)('%s is under the SIL Open Font License and ships its text', (name) => {
    const font = fontOf(name);
    const source = readFileSync(resolve(WEB_ROOT, 'node_modules', name, 'LICENSE'), 'utf8');
    const shipped = resolve(WEB_ROOT, 'public', 'licences', `${font}.txt`);

    expect(source).toContain('SIL Open Font License, Version 1.1');
    expect(existsSync(shipped), `copy the package's LICENSE to ${shipped}`).toBe(true);
    expect(readFileSync(shipped, 'utf8')).toBe(source);
  });

  it('ships no licence for a font that is no longer bundled', () => {
    const shipped = readdirSync(resolve(WEB_ROOT, 'public', 'licences'));

    expect(shipped.sort()).toEqual(fonts.map((font) => `${font}.txt`).sort());
  });
});
