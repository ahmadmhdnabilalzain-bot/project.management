import { getTableColumns, getTableName, is } from 'drizzle-orm';
import { PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import * as schema from '../../platform/database/schema/index.js';
import { modelPartKey } from '../../platform/documents/model/part-key.js';
import { isProtectedKey, scopeOfKey } from './attachment.storage.js';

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
    // `findProtectedStatusByStorageKey` for a grant-protected one. The parts of a model are named
    // by `grt_model_jobs.part_keys`, which that lookup reads too.
    expect(found).toEqual(['attachments.storage_key', 'grt_attachments.storage_key']);
  });
});

describe('the key of a part of a model', () => {
  const owner = {
    tenantId: '00000000-0000-4000-8000-000000000001',
    projectId: '00000000-0000-4000-8000-000000000002',
    jobId: '00000000-0000-4000-8000-000000000003',
  };
  const key = modelPartKey(owner, '00000000-0000-4000-8000-000000000004', 12);

  it('is one the sweep judges, in its tenant and project', () => {
    expect(scopeOfKey(key)).toEqual({ tenantId: owner.tenantId, projectId: owner.projectId });
  });

  it('carries the mark that a sweep without a lookup keeps', () => {
    expect(isProtectedKey(key)).toBe(true);
  });

  it('is judged only under the stored files', () => {
    expect(scopeOfKey(key.replace('/stored/', '/elsewhere/'))).toBeUndefined();
    expect(scopeOfKey(`${key}/more`)).toBeUndefined();
  });
});
