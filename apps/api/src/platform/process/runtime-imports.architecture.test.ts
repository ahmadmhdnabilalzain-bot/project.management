/**
 * The production image installs `dependencies` alone. A package that only a developer's install
 * has resolves in every test and fails on the server.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SOURCES = fileURLToPath(new URL('../../', import.meta.url));
const manifest = JSON.parse(
  readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'),
) as { dependencies: Record<string, string> };

/** Source run only in development or in tests. */
const NOT_SHIPPED = /\.(?:test|contract)\.ts$|(^|\/)testing\//u;
/** A value import or a dynamic one; `import type` leaves nothing behind. */
const IMPORTS =
  /^\s*(?:import|export)\s(?!type\s)[^;]*?\sfrom\s+'([^'.][^']*)'|\bimport\(\s*'([^'.][^']*)'\s*\)/gmu;

const packageOf = (specifier: string): string =>
  specifier
    .split('/')
    .slice(0, specifier.startsWith('@') ? 2 : 1)
    .join('/');

describe('what the running application imports', () => {
  it('is all declared as its dependencies', () => {
    const undeclared = readdirSync(SOURCES, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts') && !NOT_SHIPPED.test(file))
      .flatMap((file) =>
        Array.from(readFileSync(`${SOURCES}${file}`, 'utf8').matchAll(IMPORTS), (found) => ({
          file,
          name: packageOf(found[1] ?? found[2] ?? ''),
        })),
      )
      .filter(({ name }) => !isBuiltin(name) && !(name in manifest.dependencies));

    expect(undeclared).toEqual([]);
  });
});
