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

/**
 * The tender itself: one the caller has an invitation to read. Which invitations those are (the
 * company, their state, the tender's) is said once, by the policy of `tender_invitations`.
 */
export const bidderReadsTender = (
  table: ScopedColumns & { readonly id: Parameters<typeof sql>[1] },
) =>
  read(
    sql`${table.tenantId} = ${currentTenantId} and ${table.projectId} = ${currentProjectId} and exists (select 1 from tender_invitations i where i.tenant_id = ${table.tenantId} and i.tender_id = ${table.id})`,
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

/**
 * A company's own bid and envelopes, and only where the tender itself is read: no policy ever shows
 * a bidder another company's row.
 */
export const bidderReadsOwnRows = (
  table: ScopedColumns & {
    readonly tenderId: Parameters<typeof sql>[1];
    readonly bidderOrgId: Parameters<typeof sql>[1];
  },
  ownOrgId: ReturnType<typeof sql>,
) =>
  read(
    sql`${bidderScope(table, table.tenderId)} and ${table.bidderOrgId} = ${ownOrgId} and exists (select 1 from tenders t where t.tenant_id = ${table.tenantId} and t.id = ${table.tenderId})`,
  );
