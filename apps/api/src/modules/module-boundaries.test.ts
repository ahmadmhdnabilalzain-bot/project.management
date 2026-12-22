import 'reflect-metadata';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRODUCT_MODULES, type ProductModuleId } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { REQUIRE_PERMISSION_KEY } from '../platform/authz/require-permission.decorator.js';
import { controllersOf } from '../platform/modules/disabled-routes.js';
import { DOCUMENT_CONTROL_RECORD_TYPES } from './document-control/document-control.numbering.js';
import { QUALITY_SERIES } from './quality/quality.numbering.js';
import { REGISTRY } from './registry.js';

/**
 * Rules that keep a module switchable: what a switched-off module takes with it must be declared
 * in `PRODUCT_MODULES`, or something that stays on breaks or keeps serving it.
 */
const MODULES_DIR = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(MODULES_DIR, '..');

/** Directory under `modules/` -> product module, for the directories that are not named after it. */
const DIRECTORY_IDS: Readonly<Record<string, ProductModuleId>> = {
  'attendance-devices': 'attendance',
};

const sourcesUnder = (root: string): string[] =>
  readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
    .map((file) => join(root, file));

/** Imports from one module directory into another: `from -> to`. */
function crossImports(files: readonly string[], read: (file: string) => string): string[][] {
  const directoryOf = (file: string): string => relative(MODULES_DIR, file).split(sep)[0] ?? '';
  return files.flatMap((file) =>
    [...read(file).matchAll(/(?:from|import\()\s*'(\.[^']+)'/g)].flatMap((match) => {
      const target = resolve(dirname(file), match[1] ?? '');
      const [from, to] = [directoryOf(file), directoryOf(target)];
      const leaves = relative(MODULES_DIR, target).startsWith('..');
      // Files directly in `modules/` (the registry) wire every module; `platform/` is core.
      const isExempt = from.endsWith('.ts') || to === 'platform' || from === 'platform';
      return leaves || isExempt || from === to ? [] : [[from, to]];
    }),
  );
}

function undeclaredImports(pairs: readonly string[][]): string[] {
  const idOf = (directory: string) => DIRECTORY_IDS[directory] ?? (directory as ProductModuleId);
  return pairs.flatMap(([from = '', to = '']) => {
    const importer = PRODUCT_MODULES[idOf(from)];
    const imported = PRODUCT_MODULES[idOf(to)];
    const isDeclared =
      imported.kind === 'core' ||
      (importer.kind === 'switchable' &&
        importer.requires.some((need: { module: string }) => need.module === idOf(to)));
    return isDeclared ? [] : [`${from} imports ${to} but does not require it`];
  });
}

describe('module boundaries', () => {
  it('imports another module only when it is core or declared in requires', () => {
    const pairs = crossImports(sourcesUnder(MODULES_DIR), (file) => readFileSync(file, 'utf8'));
    expect(undeclaredImports(pairs)).toEqual([]);
  });

  it('reports an undeclared import', () => {
    const file = join(MODULES_DIR, 'quality', 'x.ts');
    const pairs = crossImports([file], () => "import { a } from '../attendance-devices/a.js';");
    expect(undeclaredImports(pairs)).toEqual([
      'quality imports attendance-devices but does not require it',
    ]);
  });

  it('lists the permission resources every module route asks for', () => {
    const missing = REGISTRY.flatMap(({ id, module }) =>
      controllersOf(module).flatMap((controller) => {
        const prototype = controller.prototype as object;
        return Object.getOwnPropertyNames(prototype).flatMap((name) => {
          const handler = Reflect.get(prototype, name) as object;
          const requirement = Reflect.getMetadata(REQUIRE_PERMISSION_KEY, handler) as
            { permission: string } | undefined;
          const resource = requirement?.permission.split(':')[0];
          const owned: readonly string[] = PRODUCT_MODULES[id].resources;
          return resource === undefined || owned.includes(resource) ? [] : [`${id}: ${resource}`];
        });
      }),
    );
    expect(missing).toEqual([]);
  });

  it('lists the record types each module numbers', () => {
    const numbered: [ProductModuleId, string[]][] = [
      ['quality', Object.keys(QUALITY_SERIES)],
      ['document-control', DOCUMENT_CONTROL_RECORD_TYPES.map((entry) => entry.recordType)],
    ];
    for (const [id, recordTypes] of numbered) {
      expect(PRODUCT_MODULES[id].recordTypes, id).toEqual(expect.arrayContaining(recordTypes));
    }
  });

  it('has no queue scheduler or cron job that could run for a module that is off', () => {
    // A module's own timers stop with it. The first platform schedule must name its product
    // module and skip it while off; extend this test with that declaration then.
    const scheduled = sourcesUnder(SRC).filter((file) =>
      /upsertJobScheduler|\brepeat:\s*\{|@Cron\(|@Interval\(/.test(readFileSync(file, 'utf8')),
    );
    expect(scheduled).toEqual([]);
  });
});
