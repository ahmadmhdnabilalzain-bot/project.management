import { sql } from 'drizzle-orm';
import { type AnyPgColumn, pgPolicy, pgRole } from 'drizzle-orm/pg-core';
import { currentPartyOrgId } from '../../platform/database/schema/current-scope.js';

const appRole = pgRole('pm_app').existing();

/**
 * Only the company that holds a row writes it. Reading is the class rule of the table: a WSH
 * session is the project's, a GRT row is the grantees'.
 */
export function holderWrites(name: string, ownerOrgId: AnyPgColumn) {
  const own = sql`${ownerOrgId} = ${currentPartyOrgId}`;
  const policy = { as: 'restrictive', to: appRole } as const;
  return [
    pgPolicy(`${name}_holder_insert`, { ...policy, for: 'insert', withCheck: own }),
    // The row stays findable, so a refused update is an error and never a silent "0 rows".
    pgPolicy(`${name}_holder_update`, {
      ...policy,
      for: 'update',
      using: sql`true`,
      withCheck: own,
    }),
    pgPolicy(`${name}_holder_delete`, { ...policy, for: 'delete', using: own }),
  ];
}

/**
 * A row that names a worker is read by the company that holds the worker and by nobody else,
 * whatever grants exist (named-people privacy): the grant rule of the class is not the only lock.
 */
export const holderReads = (name: string, ownerOrgId: AnyPgColumn) =>
  pgPolicy(`${name}_holder_read`, {
    as: 'restrictive',
    for: 'select',
    to: appRole,
    using: sql`${ownerOrgId} = ${currentPartyOrgId}`,
  });
