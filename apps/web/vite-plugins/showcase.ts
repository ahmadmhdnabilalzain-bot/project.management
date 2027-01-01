/**
 * The demo showcase (`docs/design/demo-showcase.md`): example data shown in screens of areas that
 * have no API yet, in the demo build only.
 *
 * The app reaches it through one module, `virtual:showcase`, which is an empty stand-in outside the
 * demo. So a production build never sees a showcase file, and it fails if one gets in.
 */
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { parse } from 'yaml';

const VIRTUAL = 'virtual:showcase';
const WEB = resolve(import.meta.dirname, '..');
const SHOWCASE = resolve(WEB, 'src/features/showcase/shell.ts');
const STAND_IN = resolve(WEB, 'src/config/no-showcase.ts');
/** `demo-seed:05-money-and-permits.yaml` is that file of the example data. */
const SEED = 'demo-seed:';
const SEED_DIR = resolve(WEB, '../../docs/design/demo-seed');

/** Code, data and pictures of the showcase all live under one of these two folders. */
export const isShowcaseFile = (file: string): boolean =>
  /(?:features\/showcase|design\/demo-seed)\//.test(file.replaceAll('\\', '/'));

/** A YAML file as a module of plain data; `*_day` and `{date:N}` are resolved in the browser. */
export function yamlModule(source: string, file: string): string {
  try {
    return `export default ${JSON.stringify(parse(source))};`;
  } catch (cause) {
    throw new Error(`Cannot read ${file}`, { cause });
  }
}

export function showcase(isDemo: boolean): Plugin {
  return {
    name: 'pm-showcase',
    enforce: 'pre',
    // Many lazy areas share parts with the first screen. Left alone, each shared part becomes a
    // file of its own, and forty small files compress far worse than one.
    config: () =>
      isDemo
        ? {
            build: {
              rolldownOptions: {
                output: { codeSplitting: { groups: [{ name: 'first', tags: ['$initial'] }] } },
              },
            },
          }
        : {},
    resolveId(id) {
      if (id === VIRTUAL) return isDemo ? SHOWCASE : STAND_IN;
      return id.startsWith(SEED) ? resolve(SEED_DIR, id.slice(SEED.length)) : undefined;
    },
    transform: (source, id) =>
      id.endsWith('.yaml') ? { code: yamlModule(source, id), map: null } : undefined,
    generateBundle(_options, bundle) {
      if (isDemo) return;
      const files = Object.values(bundle).flatMap((output) =>
        output.type === 'chunk' ? output.moduleIds : output.originalFileNames,
      );
      const found = files.filter(isShowcaseFile);
      if (found.length > 0) {
        this.error(`Only a demo build may hold the showcase:\n${found.join('\n')}`);
      }
    },
  };
}
