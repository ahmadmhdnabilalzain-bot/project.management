/**
 * The access rules of the extension of time tables. Both are WSH: time and record ids only, read
 * once the claim is shown by the parties of the contract, the client side and the consultants, and
 * written by the contractor that raised it.
 */
import { sql, type SQL } from 'drizzle-orm';
import { type AnyPgColumn, pgPolicy } from 'drizzle-orm/pg-core';
import { currentPartyOrgId } from '../../../../platform/database/schema/current-scope.js';
import { activeContractorOf, pmApp } from '../../../contracts/index.js';
import { itsPeople } from '../../persistence/policies.js';

interface ClaimColumns {
  readonly tenantId: AnyPgColumn;
  readonly contractId: AnyPgColumn;
  readonly raisedByOrgId: AnyPgColumn;
  readonly sharedAt: AnyPgColumn;
}

const ownContractor = (table: ClaimColumns): SQL =>
  sql`${table.raisedByOrgId} = ${currentPartyOrgId} and ${activeContractorOf(table)}`;

export const claimPolicies = (table: ClaimColumns) => [
  /** Another contractor reads nothing of a claim, not even that it exists. */
  pgPolicy('eot_claim_readers', {
    as: 'restrictive',
    for: 'select',
    to: pmApp,
    using: itsPeople(table),
  }),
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
  pgPolicy('eot_claim_party_update', {
    as: 'restrictive',
    for: 'update',
    to: pmApp,
    using: ownContractor(table),
    withCheck: ownContractor(table),
  }),
];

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
      withCheck: sql`${bothVisible} and exists (select 1 from eot_claims c where c.tenant_id = ${table.tenantId} and c.id = ${table.eotClaimId} and c.raised_by_org_id = ${currentPartyOrgId} and c.status in ('draft', 'notice_served'))`,
    }),
  ];
};
