import 'reflect-metadata';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PRODUCT_MODULES, type ProductModule, type ProductModuleId } from '@pm/contracts';
import { PERMISSIONS } from '@pm/policy';
import { describe, expect, it } from 'vitest';
import { REQUIRE_PERMISSION_KEY } from '../platform/authz/require-permission.decorator.js';
import { controllersOf, handlersOf } from '../platform/modules/disabled-routes.js';
import { DOCUMENT_CONTROL_RECORD_TYPES } from './document-control/document-control.numbering.js';
import { QUALITY_SERIES } from './quality/quality.numbering.js';
import { listModuleClasses, productModuleIdOfPath } from './registry.check.js';
import { REGISTRY } from './registry.js';
import { RESOURCES_AWAITING_A_MODULE } from './resources-awaiting-a-module.js';

/**
 * Rules that keep a module switchable: what a switched-off module takes with it must be declared
 * in `PRODUCT_MODULES`, or something that stays on breaks or keeps serving it.
 */
const MODULES_DIR = dirname(fileURLToPath(import.meta.url));
const SRC = resolve(MODULES_DIR, '..');

const sourcesUnder = (root: string): string[] =>
  readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts'))
    .map((file) => join(root, file));

/** Imports from one product module into another: `from -> to`. */
function crossImports(files: readonly string[], read: (file: string) => string): string[][] {
  const idOf = (file: string): string => productModuleIdOfPath(relative(MODULES_DIR, file));
  return files.flatMap((file) =>
    [...read(file).matchAll(/(?:from|import\()\s*'(\.[^']+)'/g)].flatMap((match) => {
      const target = resolve(dirname(file), match[1] ?? '');
      const path = relative(MODULES_DIR, target);
      // Files directly in `modules/` (the registry) wire every module.
      const isWiring = !relative(MODULES_DIR, file).includes(sep);
      // Outside `modules/` is the shared platform, which every module may use.
      if (isWiring || path.startsWith('..')) return [];
      return idOf(file) === idOf(target) ? [] : [[idOf(file), idOf(target)]];
    }),
  );
}

const describedAs = (id: string): ProductModule | undefined =>
  Object.hasOwn(PRODUCT_MODULES, id) ? PRODUCT_MODULES[id as ProductModuleId] : undefined;

/** What a module's routes may ask for: its own resources, core ones, and those it requires. */
function mayAskFor(id: ProductModuleId): string[] {
  const own: ProductModule = PRODUCT_MODULES[id];
  const required = own.kind === 'switchable' ? own.requires.map(({ module }) => module) : [];
  return Object.entries(PRODUCT_MODULES)
    .filter(([other, { kind }]) => other === id || kind === 'core' || required.includes(other))
    .flatMap(([, { resources }]) => resources);
}

function undeclaredImports(pairs: readonly string[][]): string[] {
  return pairs.flatMap(([from = '', to = '']) => {
    const importer = describedAs(from);
    const isDeclared =
      describedAs(to)?.kind === 'core' ||
      (importer?.kind === 'switchable' && importer.requires.some(({ module }) => module === to));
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
      'quality imports attendance but does not require it',
    ]);
  });

  it('holds a module below modules/platform to the same rule', () => {
    const file = join(MODULES_DIR, 'platform', 'workflow', 'x.ts');
    const pairs = crossImports([file], () => "import { a } from '../../quality/a.js';");
    expect(undeclaredImports(pairs)).toEqual(['workflow imports quality but does not require it']);
  });

  it('names a product module for every directory of modules/', () => {
    const paths = sourcesUnder(MODULES_DIR)
      .map((file) => relative(MODULES_DIR, file))
      .filter((path) => path.includes(sep));
    const unknown = paths.map(productModuleIdOfPath).filter((id) => !describedAs(id));
    expect([...new Set(unknown)]).toEqual([]);
  });

  it('registers each Nest module under the id of its directory', () => {
    const onDisk = listModuleClasses(MODULES_DIR);
    for (const { id, module } of REGISTRY) {
      expect(productModuleIdOfPath(onDisk.get(module.name) ?? ''), module.name).toBe(id);
    }
  });

  it('gives every permission resource a module, or lists it as not built yet', () => {
    const owned = Object.values(PRODUCT_MODULES).flatMap(({ resources }) => resources);
    const catalogued = [
      ...new Set(PERMISSIONS.map((permission) => permission.split(':')[0] ?? '')),
    ];
    const awaiting = RESOURCES_AWAITING_A_MODULE;

    expect(
      catalogued.filter((name) => !owned.includes(name) && !awaiting.includes(name)),
      'add each to a module in PRODUCT_MODULES, or to resources-awaiting-a-module.ts',
    ).toEqual([]);
    expect(awaiting.filter((name) => owned.includes(name) || !catalogued.includes(name))).toEqual(
      [],
    );
  });

  it('lists the permission resources every module route asks for', () => {
    const missing = REGISTRY.flatMap(({ id, module }) =>
      controllersOf(module).flatMap((controller) => {
        return handlersOf(controller).flatMap((handler) => {
          const requirement = Reflect.getMetadata(REQUIRE_PERMISSION_KEY, handler) as
            { permission: string } | undefined;
          const resource = requirement?.permission.split(':')[0];
          return resource === undefined || mayAskFor(id).includes(resource)
            ? []
            : [`${id}: ${resource}`];
        });
      }),
    );
    expect(missing).toEqual([]);
  });

  it('lets a module ask a core permission, never one of a module it does not require', () => {
    expect(mayAskFor('site')).toContain('project');
    expect(mayAskFor('site')).not.toContain('ncr');
    expect(mayAskFor('quality')).toContain('drawing');
  });

  it('lists the record types a switchable module writes', () => {
    // A core module serves records of any module, so only switchable writers are checked.
    const coreRecordTypes = Object.values(PRODUCT_MODULES).flatMap((module) =>
      module.kind === 'core' ? [...module.recordTypes] : [],
    );
    // A writer gives the type as a literal, or through an exported `..._RECORD_TYPE` constant.
    const written = sourcesUnder(MODULES_DIR).flatMap((file) => {
      const id = productModuleIdOfPath(relative(MODULES_DIR, file));
      const module = describedAs(id);
      if (module?.kind !== 'switchable') return [];
      const source = readFileSync(file, 'utf8');
      return [
        ...source.matchAll(/recordType:\s*'([a-z_]+)'/g),
        ...source.matchAll(/export const \w*RECORD_TYPE\s*=\s*'([a-z_]+)'/g),
      ].map((match) => ({ id, module, type: match[1] ?? '' }));
    });
    const missing = written
      .filter(({ module, type }) => !module.recordTypes.includes(type))
      .filter(({ type }) => !coreRecordTypes.includes(type))
      .map(({ id, type }) => `${id}: ${type}`);

    expect(written.map(({ type }) => type)).toContain('drawing_revision');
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

  it('has one scheduler, which skips the job of a module that is off', () => {
    // Every recurring job goes through it (RULINGS §15) and names its product module; `planJobs`
    // leaves out a module that is off. Another schedule would go on running for one.
    const scheduled = sourcesUnder(SRC)
      .filter((file) =>
        /upsertJobScheduler|\brepeat:\s*\{|@Cron\(|@Interval\(/.test(readFileSync(file, 'utf8')),
      )
      .map((file) => relative(SRC, file).split(sep).join('/'));
    expect(scheduled).toEqual(['platform/jobs/job-scheduler.ts']);
  });
});
