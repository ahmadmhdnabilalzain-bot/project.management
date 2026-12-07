import { readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { composeTableClasses, TABLE_CLASS_AREAS, TABLE_CLASSES } from './table-classes.js';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function tableClassFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return tableClassFiles(path);
    return entry.name.endsWith('.table-classes.ts') ? [path] : [];
  });
}

describe('table class composition', () => {
  it('keeps_the_numbering_counter_as_wsh', () => {
    expect(TABLE_CLASSES['record_number_counter']).toBe('WSH');
  });

  it('merges_the_declarations_of_every_area', () => {
    expect(
      composeTableClasses([
        { area: 'a', tableClasses: { t1: 'WSH' } },
        { area: 'b', tableClasses: { t2: 'TEN' } },
      ]),
    ).toEqual({ t1: 'WSH', t2: 'TEN' });
  });

  it('fails_at_load_when_two_areas_claim_the_same_table_and_names_both', () => {
    expect(() =>
      composeTableClasses([
        { area: 'alpha', tableClasses: { shared: 'WSH' } },
        { area: 'beta', tableClasses: { shared: 'TEN' } },
      ]),
    ).toThrow(/"shared" is classified by both "alpha" and "beta"/);
  });

  it('lists_the_areas_in_alphabetical_order_without_duplicates', () => {
    const names = TABLE_CLASS_AREAS.map((a) => a.area);
    expect(names).toEqual([...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    expect(new Set(names).size).toBe(names.length);
  });

  it('composes_every_table_classes_file_on_disk', async () => {
    const composed = new Set(TABLE_CLASS_AREAS.map((a) => a.tableClasses));
    const missing: string[] = [];
    for (const file of tableClassFiles(SRC)) {
      const exported = (await import(file)) as { tableClasses?: unknown };
      if (!composed.has(exported.tableClasses as never)) missing.push(relative(SRC, file));
    }
    expect(
      missing,
      'add the file to TABLE_CLASS_AREAS in platform/database/table-classes.ts',
    ).toEqual([]);
  });
});
