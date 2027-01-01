import { sql } from 'drizzle-orm';
import { pgPolicy, pgRole } from 'drizzle-orm/pg-core';
import { currentPartyOrgId, currentProjectId } from '../current-scope.js';
import { currentTenantId } from '../current-tenant.js';

/**
 * What an invited company reads (design `docs/design/tender.md` 4.2). A bidder's request runs as
 * `pm_bidder`, so these are the only policies it evaluates and the grants in the migration are the
 * whole list of what it can reach. No other table of the schema grants that role anything.
 */
const pmBidder = pgRole('pm_bidder').existing();

const currentTenderId = sql`nullif(current_setting('app.tender_id', true), '')::uuid`;

/** An invitation that still lets its company in. */
const OPEN_INVITATION = sql.raw(`('invited', 'acknowledged')`);

interface ScopedColumns {
  readonly tenantId: Parameters<typeof sql>[1];
  readonly projectId: Parameters<typeof sql>[1];
}

const bidderScope = (table: ScopedColumns, tenderId: Parameters<typeof sql>[1]) =>
  sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId} and ${tenderId} = ${currentTenderId}`;

const read = (using: ReturnType<typeof sql>) =>
  pgPolicy('bidder_scope', { for: 'select', to: pmBidder, using });

/** The tender itself: issued, an owner's tender, and the caller's company still invited. */
export const bidderReadsTender = (
  table: ScopedColumns & {
    readonly id: Parameters<typeof sql>[1];
    readonly status: Parameters<typeof sql>[1];
    readonly kind: Parameters<typeof sql>[1];
  },
) =>
  read(
    sql`${bidderScope(table, table.id)} and ${table.status} = 'issued' and ${table.kind} <> 'subcontract' and exists (select 1 from tender_invitations i where i.tenant_id = ${table.tenantId} and i.tender_id = ${table.id} and i.bidder_org_id = ${currentPartyOrgId} and i.status in ${OPEN_INVITATION})`,
  );

/**
 * The caller's own invitation, while the tender is one a bidder may read. Nobody ever reads who
 * else was invited. The tender is asked through a definer function: its policy reads this table.
 */
export const bidderReadsOwnInvitation = (
  table: ScopedColumns & {
    readonly tenderId: Parameters<typeof sql>[1];
    readonly bidderOrgId: Parameters<typeof sql>[1];
    readonly status: Parameters<typeof sql>[1];
  },
) =>
  read(
    sql`${bidderScope(table, table.tenderId)} and ${table.bidderOrgId} = ${currentPartyOrgId} and ${table.status} in ${OPEN_INVITATION} and tender_open_to_bidders(${table.tenderId})`,
  );

/** A part of the package, read only where the tender itself is (the subquery is row secured). */
export const bidderReadsPart = (
  table: ScopedColumns & { readonly tenderId: Parameters<typeof sql>[1] },
) =>
  read(
    sql`${bidderScope(table, table.tenderId)} and exists (select 1 from tenders t where t.tenant_id = ${table.tenantId} and t.id = ${table.tenderId})`,
  );
