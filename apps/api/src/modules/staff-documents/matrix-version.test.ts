import { PgDialect } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import { lockMatrixScopes, type MatrixScope } from './matrix-version.js';

const dialect = new PgDialect();

async function lockOrder(scopes: readonly MatrixScope[]): Promise<string[]> {
  const taken: string[] = [];
  const transaction = {
    execute: (statement: Parameters<PgDialect['sqlToQuery']>[0]) => {
      taken.push(String(dialect.sqlToQuery(statement).params[0]).split(':').slice(2).join(':'));
      return Promise.resolve();
    },
  } as unknown as TenantTransaction;
  await lockMatrixScopes(transaction, 't', scopes);
  return taken;
}

const role = (staffRoleId: string): MatrixScope => ({ kind: 'role', staffRoleId });

describe('the version locks', () => {
  it('are taken in one order whatever the order of the changes, each once', async () => {
    const scopes: MatrixScope[] = [
      role('b'),
      { kind: 'company' },
      role('a'),
      { kind: 'baseline' },
      role('b'),
    ];

    const order = ['baseline', 'company', 'role:a', 'role:b'];
    expect(await lockOrder(scopes)).toEqual(order);
    expect(await lockOrder([...scopes].reverse())).toEqual(order);
  });
});
