import { describe, expect, it } from 'vitest';
import { PRODUCT_MODULES, type ProductModule } from './catalogue.js';
import {
  createModuleSwitches,
  findSwitchProblems,
  ModuleSwitchError,
  parseModuleList,
} from './switches.js';

const source = (...disabled: string[]) => ({
  name: 'MODULES_DISABLED',
  disabledModules: () => disabled,
});

const fixture: Record<string, ProductModule> = {
  base: { kind: 'core', reason: 'needed', resources: [], recordTypes: [] },
  host: { kind: 'switchable', requires: [], resources: ['shared', 'h'], recordTypes: ['form'] },
  guest: {
    kind: 'switchable',
    requires: [{ module: 'host', because: 'it shows forms' }],
    resources: ['shared'],
    recordTypes: [],
  },
};

describe('module switches', () => {
  it('has everything on when the list is empty, but the modules that are off by default', () => {
    const switches = createModuleSwitches(source());
    expect(switches.disabled).toEqual(['regulations']);
    for (const id of Object.keys(PRODUCT_MODULES)) {
      expect(switches.isEnabled(id as keyof typeof PRODUCT_MODULES)).toBe(id !== 'regulations');
    }
    expect(switches.isResourceEnabled('code_basis')).toBe(false);
  });

  it('switches on a module that is off by default only when the installation names it', () => {
    const on = createModuleSwitches({ ...source(), enabledModules: () => ['regulations'] });
    expect(on.disabled).toEqual([]);
    expect(on.isResourceEnabled('code_basis')).toBe(true);
  });

  it.each([
    [['nope'], [], /"nope" is not a module that is off by default/],
    [['quality'], [], /"quality" is not a module that is off by default/],
    [['regulations', 'regulations'], [], /listed more than once/],
    [['regulations'], ['regulations'], /both switched on and switched off/],
  ])('refuses to switch on %s', (enabled, disabled, message) => {
    const named = { ...source(...disabled), enabledModules: () => enabled };
    expect(() => createModuleSwitches(named)).toThrow(message);
  });

  it('switches a module, its resources and its record types off', () => {
    const switches = createModuleSwitches(source('quality'));
    expect(switches.isEnabled('quality')).toBe(false);
    expect(switches.isResourceEnabled('wir')).toBe(false);
    expect(switches.isRecordTypeEnabled('ncr')).toBe(false);
    expect(switches.isResourceEnabled('drawing')).toBe(true);
    expect(switches.isResourceEnabled('never_listed')).toBe(true);
  });

  it('keeps a shared resource on until every owner is off', () => {
    const one = createModuleSwitches(source('guest'), fixture);
    expect(one.isResourceEnabled('shared')).toBe(true);
    const both = createModuleSwitches(source('guest', 'host'), fixture);
    expect(both.isResourceEnabled('shared')).toBe(false);
    expect(both.isRecordTypeEnabled('form')).toBe(false);
  });

  it.each([
    ['nope', /"nope" is not a module/],
    ['base', /core module and cannot be off: needed/],
    ['host', /"guest" requires "host" \(it shows forms\)/],
    ['constructor', /"constructor" is not a module/],
  ])('refuses to switch off %s', (id, message) => {
    expect(() => createModuleSwitches(source(id), fixture)).toThrow(ModuleSwitchError);
    expect(() => createModuleSwitches(source(id), fixture)).toThrow(message);
  });

  it('reports every problem at once and names the setting', () => {
    expect(() => createModuleSwitches(source('nope', 'tenancy'))).toThrow(
      /MODULES_DISABLED: "nope".*MODULES_DISABLED: "tenancy"/,
    );
  });

  it('refuses document control alone because quality and tendering need it', () => {
    expect(findSwitchProblems(['document-control', 'samples'])).toEqual([
      expect.stringContaining('"quality" requires "document-control"'),
      expect.stringContaining('"tendering" requires "document-control"'),
    ]);
    expect(findSwitchProblems(['document-control', 'quality', 'samples', 'tendering'])).toEqual([]);
  });

  it('refuses document control alone because a material sample is a submittal', () => {
    expect(findSwitchProblems(['document-control', 'quality', 'tendering'])).toEqual([
      expect.stringContaining('"samples" requires "document-control"'),
    ]);
  });

  it('keeps forms on while quality is on, for its checklists', () => {
    expect(findSwitchProblems(['forms'])).toEqual([
      expect.stringContaining('"quality" requires "forms"'),
    ]);
    expect(findSwitchProblems(['forms', 'quality'])).toEqual([]);
  });

  it('pins the core modules, so that one becomes switchable only on purpose', () => {
    const core = Object.entries(PRODUCT_MODULES).filter(([, module]) => module.kind === 'core');
    expect(core.map(([id]) => id).sort()).toEqual([
      'attachments',
      'auth-session',
      'contracts',
      'dashboards',
      'exports',
      'health',
      'module-switches',
      'notifications',
      'openapi',
      'project-structure',
      'responsibility',
      'roster',
      'search',
      'signatures',
      'tenancy',
      'workflow',
    ]);
  });

  it('never lets sign-in be switched off', () => {
    expect(findSwitchProblems(['auth-session'])).toEqual([
      expect.stringContaining('"auth-session" is a core module and cannot be off'),
    ]);
  });

  it('parses a comma-separated list', () => {
    expect(parseModuleList(' quality, attendance ')).toEqual(['quality', 'attendance']);
    expect(parseModuleList('')).toEqual([]);
    expect(parseModuleList('  ')).toEqual([]);
  });

  it.each([
    ['quality,', /empty entry/],
    [',quality', /empty entry/],
    ['attendance,,quality', /empty entry/],
    ['quality,quality', /"quality" is listed more than once/],
  ])('refuses the mistyped list "%s"', (value, message) => {
    expect(findSwitchProblems(parseModuleList(value))).toEqual([expect.stringMatching(message)]);
  });

  it('records that tendering cannot run without the contracts register and the drawings', () => {
    const { tendering } = PRODUCT_MODULES;

    expect(tendering.requires.map(({ module }) => module)).toEqual([
      'contracts',
      'document-control',
    ]);
  });

  it('names only known modules in requirements', () => {
    for (const module of Object.values(PRODUCT_MODULES)) {
      if (module.kind !== 'switchable') continue;
      for (const { module: needed } of module.requires) {
        expect(Object.keys(PRODUCT_MODULES)).toContain(needed);
      }
    }
  });
});
