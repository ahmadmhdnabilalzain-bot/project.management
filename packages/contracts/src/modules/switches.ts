import { PRODUCT_MODULES, type ProductModule, type ProductModuleId } from './catalogue.js';

/** Where the list of switched-off modules comes from: the environment today, `client/` later. */
export interface ModuleSwitchSource {
  /** Named in error messages so an operator knows what to fix, e.g. `MODULES_DISABLED`. */
  readonly name: string;
  disabledModules(): readonly string[];
  /** Modules that are off by default and switched on for this installation. */
  enabledModules?(): readonly string[];
}

/** The one question every part of the product asks about a module. */
export interface ModuleSwitches {
  /** The switched-off module ids, sorted. */
  readonly disabled: readonly ProductModuleId[];
  isEnabled(id: ProductModuleId): boolean;
  /** False only when every module that owns the permission resource is off. */
  isResourceEnabled(resource: string): boolean;
  /** False only when every module that owns the record type is off. */
  isRecordTypeEnabled(recordType: string): boolean;
}

/** The setting cannot be honoured. Start-up stops; `problems` lists every reason at once. */
export class ModuleSwitchError extends Error {
  readonly code = 'MODULE_SWITCH_INVALID';

  constructor(readonly problems: readonly string[]) {
    super(`Invalid module switches: ${problems.join('; ')}`);
    this.name = 'ModuleSwitchError';
  }
}

type Catalogue = Readonly<Record<string, ProductModule>>;

/**
 * Splits a comma-separated list. An empty value means nothing is off. Empty and repeated entries
 * are kept, so that `findSwitchProblems` refuses them: each is a sign of a mistyped setting.
 */
export function parseModuleList(value: string): string[] {
  return value.trim() === '' ? [] : value.split(',').map((id) => id.trim());
}

/** Mistakes in how the list is written, whatever the modules are. */
function findListProblems(disabled: readonly string[]): string[] {
  const repeated = new Set(disabled.filter((id, index) => disabled.indexOf(id) !== index));
  return [
    ...(disabled.includes('') ? ['the list has an empty entry; remove the stray comma'] : []),
    ...[...repeated].filter((id) => id !== '').map((id) => `"${id}" is listed more than once`),
  ];
}

/** Every reason the list cannot be applied; empty when it can. */
export function findSwitchProblems(
  disabled: readonly string[],
  catalogue: Catalogue = PRODUCT_MODULES,
): string[] {
  const off = new Set(disabled.filter((id) => id !== ''));
  const problems: string[] = findListProblems(disabled);
  for (const id of off) {
    const module = Object.hasOwn(catalogue, id) ? catalogue[id] : undefined;
    if (module === undefined) {
      const known = Object.keys(catalogue).filter((key) => catalogue[key]?.kind === 'switchable');
      problems.push(`"${id}" is not a module; the modules that can be off are ${known.join(', ')}`);
    } else if (module.kind === 'core') {
      problems.push(`"${id}" is a core module and cannot be off: ${module.reason}`);
    }
  }
  for (const [id, module] of Object.entries(catalogue)) {
    if (module.kind !== 'switchable' || off.has(id)) continue;
    for (const { module: needed, because } of module.requires) {
      if (off.has(needed)) {
        problems.push(
          `"${id}" requires "${needed}" (${because}); switch "${id}" off too, or keep "${needed}" on`,
        );
      }
    }
  }
  return problems;
}

const offByDefault = (module: ProductModule | undefined): boolean =>
  module?.kind === 'switchable' && module.offByDefault !== undefined;

/** Every reason the modules to switch on cannot be; empty when they can. */
export function findEnableProblems(
  enabled: readonly string[],
  disabled: readonly string[] = [],
  catalogue: Catalogue = PRODUCT_MODULES,
): string[] {
  const problems = findListProblems(enabled);
  for (const id of new Set(enabled.filter((name) => name !== ''))) {
    if (!Object.hasOwn(catalogue, id) || !offByDefault(catalogue[id])) {
      problems.push(`"${id}" is not a module that is off by default`);
    } else if (disabled.includes(id)) {
      problems.push(`"${id}" is both switched on and switched off`);
    }
  }
  return problems;
}

/** A shared resource or record type stays on while any owner is on; an unowned one is always on. */
function offWithAllOwners(
  catalogue: Catalogue,
  off: ReadonlySet<string>,
  owned: (module: ProductModule) => readonly string[],
): ReadonlySet<string> {
  const entries = Object.entries(catalogue);
  const namesOf = (isOff: boolean): string[] =>
    entries.filter(([id]) => off.has(id) === isOff).flatMap(([, module]) => [...owned(module)]);
  const stillOn = new Set(namesOf(false));
  return new Set(namesOf(true).filter((name) => !stillOn.has(name)));
}

/** Builds the switches from a source, refusing a list that cannot be applied. */
export function createModuleSwitches(
  source: ModuleSwitchSource,
  catalogue: Catalogue = PRODUCT_MODULES,
): ModuleSwitches {
  const listed = source.disabledModules();
  const enabled = source.enabledModules?.() ?? [];
  const problems = [
    ...findSwitchProblems(listed, catalogue),
    ...findEnableProblems(enabled, listed, catalogue),
  ];
  if (problems.length > 0) {
    throw new ModuleSwitchError(problems.map((problem) => `${source.name}: ${problem}`));
  }
  const byDefault = Object.entries(catalogue)
    .filter(([id, module]) => offByDefault(module) && !enabled.includes(id))
    .map(([id]) => id);
  const off = new Set([...listed, ...byDefault]);
  // A module that needs one which is off by default is refused like any other.
  const unmet = findSwitchProblems([...off], catalogue);
  if (unmet.length > 0) {
    throw new ModuleSwitchError(unmet.map((problem) => `${source.name}: ${problem}`));
  }
  const resources = offWithAllOwners(catalogue, off, (module) => module.resources);
  const recordTypes = offWithAllOwners(catalogue, off, (module) => module.recordTypes);
  return Object.freeze({
    disabled: Object.freeze([...off].sort() as ProductModuleId[]),
    isEnabled: (id: ProductModuleId) => !off.has(id),
    isResourceEnabled: (resource: string) => !resources.has(resource),
    isRecordTypeEnabled: (recordType: string) => !recordTypes.has(recordType),
  });
}
