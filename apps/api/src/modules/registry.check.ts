import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * Rules that keep `modules/registry.ts` honest. Pure functions over file text, so the rules are
 * unit tested with fixtures and a temporary directory. `registry.test.ts` applies them to the
 * real tree.
 */

const MODULE_CLASS = /export\s+class\s+(\w+Module)\b/g;

/**
 * Every Nest module class exported by a `*.module.ts` file anywhere under `root` (nested
 * directories included, such as `platform/workflow/`), as `class name -> path relative to root`.
 * Test files (`*.module.test.ts`) are not module files.
 */
export function listModuleClasses(root: string): Map<string, string> {
  const found = new Map<string, string>();
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.module.ts')) addClasses(found, root, path);
    }
  };
  walk(root);
  return found;
}

function addClasses(found: Map<string, string>, root: string, file: string): void {
  for (const match of readFileSync(file, 'utf8').matchAll(MODULE_CLASS)) {
    if (match[1] !== undefined) found.set(match[1], relative(root, file));
  }
}

export interface WiringInput {
  /** Module classes on disk: name -> relative path. */
  readonly onDisk: ReadonlyMap<string, string>;
  /** The class names in the `MODULES` array. */
  readonly registered: readonly string[];
  /**
   * Modules that cannot be a plain class in `MODULES` (a dynamic module built from config, wired
   * conditionally in `app.module.ts`): class name -> why. Every entry needs a reason.
   */
  readonly dynamicModules: Readonly<Record<string, string>>;
  /** The text of `app.module.ts`. */
  readonly appModuleSource: string;
}

const mentions = (source: string, name: string): boolean =>
  new RegExp(`\\b${name}\\b`).test(source);

/** The ways the module wiring can be wrong. An empty list means it is right. */
export function findWiringProblems(input: WiringInput): string[] {
  const { onDisk, registered, dynamicModules, appModuleSource } = input;
  const problems: string[] = [];
  const inRegistry = new Set(registered);

  for (const [name, path] of onDisk) {
    if (inRegistry.has(name) || name in dynamicModules) continue;
    const hint = mentions(appModuleSource, name)
      ? 'it is wired only in app.module.ts: add it to DYNAMIC_MODULES with a reason, or move it to MODULES'
      : 'add it to MODULES in modules/registry.ts';
    problems.push(`${name} (${path}) is not registered: ${hint}`);
  }
  for (const name of registered) {
    if (!onDisk.has(name)) problems.push(`${name} is in MODULES but no *.module.ts exports it`);
  }
  for (const [name, reason] of Object.entries(dynamicModules)) {
    if (reason.trim() === '') problems.push(`${name} is in DYNAMIC_MODULES without a reason`);
    if (inRegistry.has(name)) problems.push(`${name} is in both MODULES and DYNAMIC_MODULES`);
    else if (!mentions(appModuleSource, name)) {
      problems.push(`${name} is in DYNAMIC_MODULES but app.module.ts does not wire it`);
    }
  }
  return problems;
}

/** Directories under `modules/` that are not named after their product module. */
const DIRECTORY_IDS: Readonly<Record<string, string>> = {
  'attendance-devices': 'attendance',
  'attendance-events': 'attendance',
  'attendance-headcount': 'attendance',
  'attendance-presence': 'attendance',
  'attendance-simulator': 'attendance',
};

/**
 * The product module of a path relative to `modules/`: its first directory, or the one below
 * `platform/`, which only groups modules.
 */
export function productModuleIdOfPath(path: string): string {
  const [first = '', second = ''] = path.split(/[\\/]/);
  const directory = first === 'platform' ? second : first;
  return DIRECTORY_IDS[directory] ?? directory;
}
