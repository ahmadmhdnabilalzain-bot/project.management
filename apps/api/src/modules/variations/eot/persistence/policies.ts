/**
 * The access rules of the extension of time tables. Both are WSH: time and record ids only, read by
 * every party once the claim is shown to them, written by the contractor that raised it.
 */
import { sql, type SQL } from 'drizzle-orm';
import { type AnyPgColumn, pgPolicy } from 'drizzle-orm/pg-core';
import { currentPartyOrgId } from '../../../../platform/database/schema/current-scope.js';
import { activeContractorOf, activeReviewerOf, pmApp } from '../../../contracts/index.js';
import { REVIEW_STATUSES } from '../domain/lifecycle.js';

interface ClaimColumns {
  readonly status: AnyPgColumn;
  readonly tenantId: AnyPgColumn;
  readonly contractId: AnyPgColumn;
  readonly raisedByOrgId: AnyPgColumn;
  readonly sharedAt: AnyPgColumn;
}

const ownContractor = (table: ClaimColumns): SQL =>
  sql`${table.raisedByOrgId} = ${currentPartyOrgId} and ${activeContractorOf(table)}`;

export const claimPolicies = (table: ClaimColumns) => [
  /** A draft is the raising company's alone. CASE, not a disjunction (RULINGS R9). */
  pgPolicy('eot_claim_draft_private', {
    as: 'restrictive',
    for: 'select',
    to: pmApp,
    using: sql`case when ${table.sharedAt} is null then ${table.raisedByOrgId} = ${currentPartyOrgId} else true end`,
  }),
  pgPolicy('eot_claim_contractor_insert', {
    as: 'restrictive',
    for: 'insert',
    to: pmApp,
    withCheck: ownContractor(table),
  }),
  partyUpdate(table),
];

/**
 * The contractor changes its own row. A reviewer's company on the contract changes only what the
 * chain moves, which the `eot_claims_keep_history` trigger holds it to.
 */
const partyUpdate = (table: ClaimColumns) => {
  const own = sql`${table.raisedByOrgId} = ${currentPartyOrgId}`;
  const inReview = sql.raw(`(${REVIEW_STATUSES.map((status) => `'${status}'`).join(', ')})`);
  return pgPolicy('eot_claim_party_update', {
    as: 'restrictive',
    for: 'update',
    to: pmApp,
    using: sql`case when ${own} then ${activeContractorOf(table)} else ${table.status} in ${inReview} and ${activeReviewerOf(table)} end`,
    withCheck: sql`case when ${own} then ${activeContractorOf(table)} else ${activeReviewerOf(table)} end`,
  });
};

interface LinkColumns {
  readonly tenantId: AnyPgColumn;
  readonly eotClaimId: AnyPgColumn;
  readonly variationId: AnyPgColumn;
}

export const linkPolicies = (table: LinkColumns) => {
  // A link is shown only with both of its ends: the ends' own policies decide inside.
  const bothVisible = sql`exists (select 1 from eot_claims c where c.tenant_id = ${table.tenantId} and c.id = ${table.eotClaimId}) and exists (select 1 from variations v where v.tenant_id = ${table.tenantId} and v.id = ${table.variationId})`;
  return [
    pgPolicy('eot_link_visible', {
      as: 'restrictive',
      for: 'select',
      to: pmApp,
      using: bothVisible,
    }),
    pgPolicy('eot_link_own_claim', {
      as: 'restrictive',
      for: 'insert',
      to: pmApp,
      withCheck: sql`${bothVisible} and exists (select 1 from eot_claims c where c.tenant_id = ${table.tenantId} and c.id = ${table.eotClaimId} and c.raised_by_org_id = ${currentPartyOrgId} and c.status in ('draft', 'notice_served', 'returned', 'rejected'))`,
    }),
  ];
};
