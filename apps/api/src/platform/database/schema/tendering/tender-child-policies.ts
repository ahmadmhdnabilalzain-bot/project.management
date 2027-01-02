import { sql } from 'drizzle-orm';
import { pgPolicy } from 'drizzle-orm/pg-core';
import { participantIn, scoped } from './tenders.js';

/**
 * The policies of a child record of a tender (class TND): the transaction's tenant and project, and
 * a membership on the tender. A suspended company reads; only an active one writes. Rows are
 * replaced as a set, so there is no update policy and no `UPDATE` grant.
 */
export const tenderChildPolicies = (table: {
  readonly tenantId: Parameters<typeof sql>[1];
  readonly projectId: Parameters<typeof sql>[1];
  readonly tenderId: Parameters<typeof sql>[1];
}) => {
  const member = (statuses: string) =>
    sql`is_tender_member(${table.tenderId}) and ${participantIn(statuses)}`;
  return [
    pgPolicy('tenant_project_scope', {
      for: 'all',
      to: 'pm_app',
      using: scoped(table),
      withCheck: scoped(table),
    }),
    pgPolicy('tender_membership', {
      as: 'restrictive',
      for: 'select',
      to: 'pm_app',
      using: member(`'active', 'suspended'`),
    }),
    pgPolicy('tender_membership_insert', {
      as: 'restrictive',
      for: 'insert',
      to: 'pm_app',
      withCheck: member(`'active'`),
    }),
    pgPolicy('tender_membership_delete', {
      as: 'restrictive',
      for: 'delete',
      to: 'pm_app',
      using: member(`'active'`),
    }),
  ];
};
