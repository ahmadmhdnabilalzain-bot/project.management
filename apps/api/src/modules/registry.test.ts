import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { PRODUCT_MODULES, type ProductModuleId } from '@pm/contracts';
import { afterAll, describe, expect, it } from 'vitest';
import { switchesWithOff } from '../../test/support/module-switches.js';
import { findWiringProblems, listModuleClasses, productModuleIdOfPath } from './registry.check.js';
import { DYNAMIC_MODULES, MODULES, modulesFor, REGISTRY } from './registry.js';

const MODULES_DIR = dirname(fileURLToPath(import.meta.url));
const APP_MODULE = readFileSync(join(MODULES_DIR, '..', 'app.module.ts'), 'utf8');

describe('modules registry', () => {
  it('lists_the_modules_in_alphabetical_order_of_class_name', () => {
    const names = MODULES.map((m) => m.name);
    expect(names).toEqual([...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
  });

  it('lists_no_module_twice', () => {
    const names = MODULES.map((m) => m.name);
    expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([]);
    expect(new Set(MODULES).size).toBe(MODULES.length);
  });

  it('wires_every_module_file_in_the_tree_including_nested_directories', () => {
    expect(
      findWiringProblems({
        onDisk: listModuleClasses(MODULES_DIR),
        registered: MODULES.map((m) => m.name),
        dynamicModules: DYNAMIC_MODULES,
        appModuleSource: APP_MODULE,
      }),
      'add the module to MODULES in apps/api/src/modules/registry.ts',
    ).toEqual([]);
  });
});

describe('dynamic modules', () => {
  // They are wired outside `modulesFor`, so the switch cannot reach them.
  it('are all core', () => {
    const onDisk = listModuleClasses(MODULES_DIR);
    for (const name of Object.keys(DYNAMIC_MODULES)) {
      const id = productModuleIdOfPath(onDisk.get(name) ?? '');
      expect(PRODUCT_MODULES[id as ProductModuleId].kind, name).toBe('core');
    }
  });
});

describe('modulesFor', () => {
  const switchable = REGISTRY.filter(({ id }) => PRODUCT_MODULES[id].kind === 'switchable');

  it('wires_every_module_when_nothing_is_off', () => {
    expect(modulesFor(switchesWithOff())).toEqual([...MODULES]);
  });

  it('wires_no_switchable_module_when_all_of_them_are_off', () => {
    // One product module can wire more than one Nest module: the switch is named once.
    const wired = modulesFor(switchesWithOff(...new Set(switchable.map(({ id }) => id))));

    expect(switchable.length).toBeGreaterThan(0);
    for (const { module } of switchable) expect(wired).not.toContain(module);
    const core = REGISTRY.filter((entry) => !switchable.includes(entry));
    for (const { module } of core) expect(wired).toContain(module);
  });
});

describe('findWiringProblems', () => {
  const onDisk = new Map([
    ['AlphaModule', 'alpha/alpha.module.ts'],
    ['WorkflowModule', 'platform/workflow/workflow.module.ts'],
    ['SessionModule', 'session/session.module.ts'],
  ]);
  const base = {
    onDisk,
    registered: ['AlphaModule', 'WorkflowModule'],
    dynamicModules: { SessionModule: 'built from config, wired only when configured' },
    appModuleSource:
      'imports: [...MODULES, ...(config.auth ? [SessionModule.register(config.auth)] : [])]',
  };

  it('accepts_a_correct_wiring', () => {
    expect(findWiringProblems(base)).toEqual([]);
  });

  it('fails_for_a_nested_module_that_is_not_registered_and_names_its_path', () => {
    const problems = findWiringProblems({ ...base, registered: ['AlphaModule'] });
    expect(problems).toEqual([
      expect.stringContaining(
        'WorkflowModule (platform/workflow/workflow.module.ts) is not registered',
      ),
    ]);
  });

  it('fails_for_a_module_wired_only_in_app_module_and_not_listed_as_dynamic', () => {
    const problems = findWiringProblems({ ...base, dynamicModules: {} });
    expect(problems).toEqual([expect.stringContaining('wired only in app.module.ts')]);
  });

  it('fails_for_a_dynamic_entry_that_app_module_does_not_wire', () => {
    const problems = findWiringProblems({ ...base, appModuleSource: 'imports: [...MODULES]' });
    expect(problems).toEqual([expect.stringContaining('does not wire it')]);
  });

  it('fails_for_a_dynamic_entry_without_a_reason', () => {
    const problems = findWiringProblems({ ...base, dynamicModules: { SessionModule: ' ' } });
    expect(problems).toEqual([expect.stringContaining('without a reason')]);
  });

  it('fails_for_a_module_in_both_lists', () => {
    const problems = findWiringProblems({
      ...base,
      registered: [...base.registered, 'SessionModule'],
    });
    expect(problems).toEqual([expect.stringContaining('in both MODULES and DYNAMIC_MODULES')]);
  });

  it('fails_for_a_registered_class_that_no_file_exports', () => {
    const problems = findWiringProblems({
      ...base,
      registered: [...base.registered, 'GhostModule'],
    });
    expect(problems).toEqual([
      expect.stringContaining('GhostModule is in MODULES but no *.module.ts'),
    ]);
  });
});

describe('listModuleClasses', () => {
  const root = mkdtempSync(join(tmpdir(), 'registry-'));
  afterAll(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('finds_module_classes_in_nested_directories_and_skips_test_files', () => {
    mkdirSync(join(root, 'platform', 'workflow'), { recursive: true });
    writeFileSync(
      join(root, 'platform', 'workflow', 'workflow.module.ts'),
      '@Module({})\nexport class WorkflowModule {}\n',
    );
    writeFileSync(join(root, 'top.module.ts'), 'export class TopModule {}\n');
    writeFileSync(join(root, 'top.module.test.ts'), 'export class NotAModule {}\n');
    expect([...listModuleClasses(root)].sort()).toEqual([
      ['TopModule', 'top.module.ts'],
      ['WorkflowModule', join('platform', 'workflow', 'workflow.module.ts')],
    ]);
  });
});
