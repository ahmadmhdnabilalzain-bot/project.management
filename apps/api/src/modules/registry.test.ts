import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MODULES } from './registry.js';

const MODULES_DIR = dirname(fileURLToPath(import.meta.url));

/** The Nest module classes (`...Module`) that one `*.module.ts` file exports. */
async function moduleClassesIn(file: string): Promise<string[]> {
  const exported = (await import(file)) as Record<string, unknown>;
  return Object.entries(exported)
    .filter(([name, value]) => typeof value === 'function' && name.endsWith('Module'))
    .map(([name]) => name);
}

/** Names of the Nest module classes exported by the `*.module.ts` files at the top of each module directory, with where they live. */
async function moduleClassesOnDisk(): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const directories = readdirSync(MODULES_DIR, { withFileTypes: true }).filter((e) =>
    e.isDirectory(),
  );
  for (const directory of directories) {
    const files = readdirSync(join(MODULES_DIR, directory.name)).filter((f) =>
      f.endsWith('.module.ts'),
    );
    for (const file of files) {
      for (const name of await moduleClassesIn(join(MODULES_DIR, directory.name, file))) {
        found.set(name, `${directory.name}/${file}`);
      }
    }
  }
  return found;
}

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

  it('registers_every_module_directory_that_has_a_module_file', async () => {
    const registered = new Set(MODULES.map((m) => m.name));
    const missing = [...(await moduleClassesOnDisk())].filter(([name]) => !registered.has(name));
    expect(
      missing.map(([name, file]) => `${name} (${file})`),
      'add the missing class to apps/api/src/modules/registry.ts',
    ).toEqual([]);
  });

  it('registers_only_classes_that_exist_on_disk', async () => {
    const onDisk = await moduleClassesOnDisk();
    expect(MODULES.map((m) => m.name).filter((name) => !onDisk.has(name))).toEqual([]);
  });
});
