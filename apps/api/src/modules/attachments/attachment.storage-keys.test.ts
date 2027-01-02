import { getTableColumns, getTableName, is } from 'drizzle-orm';
import { PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import * as schema from '../../platform/database/schema/index.js';

describe('columns that hold object storage keys', () => {
  it('are all consulted by the orphan sweep, which deletes what none of them refers to', () => {
    const exported: unknown[] = Object.values(schema);
    const found = exported
      .filter((value): value is PgTable => is(value, PgTable))
      .flatMap((table) =>
        Object.values(getTableColumns(table))
          .filter((column) => column.name.includes('storage_key'))
          .map((column) => `${getTableName(table)}.${column.name}`),
      );

    // Adding one? Teach the sweep about it first: `findByStorageKey` for a readable table,
    // `findProtectedStatusByStorageKey` for a grant-protected one.
    expect(found).toEqual([
      'attachments.storage_key',
      'grt_attachments.storage_key',
      'prv_attachments.storage_key',
    ]);
  });
});
