import { type AnyPgColumn, foreignKey } from 'drizzle-orm/pg-core';
import { users } from './users.js';

interface ActorTable {
  readonly tenantId: AnyPgColumn;
  readonly createdBy: AnyPgColumn;
  readonly updatedBy: AnyPgColumn;
}

/**
 * Same-tenant foreign keys from `created_by` and `updated_by` to `users`.
 * Composite on `(tenant_id, id)`, so a row can never name another tenant's
 * user. With `MATCH SIMPLE` a null actor is allowed.
 */
export const actorForeignKeys = (table: ActorTable, prefix: string) => [
  foreignKey({
    name: `${prefix}_created_by_fk`,
    columns: [table.tenantId, table.createdBy],
    foreignColumns: [users.tenantId, users.id],
  }),
  foreignKey({
    name: `${prefix}_updated_by_fk`,
    columns: [table.tenantId, table.updatedBy],
    foreignColumns: [users.tenantId, users.id],
  }),
];
