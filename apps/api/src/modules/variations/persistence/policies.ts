/**
 * The access rules of the variation tables (design variations §1.3 and §3.2).
 *
 * The register row is WSH: every party of the project reads it once it is served or submitted, and
 * only the contractor that raised it writes it. The price rows are CON: they use the money wall of
 * the contract register (`conContractParty`, `conMoneySide`), so a consultant reads none.
 */
import { sql, type SQL } from 'drizzle-orm';
import { type AnyPgColumn, pgPolicy } from 'drizzle-orm/pg-core';
import { currentPartyOrgId } from '../../../platform/database/schema/current-scope.js';
import {
  activeContractorOf,
  activeEmployerOf,
  activeReviewerOf,
  pmApp,
} from '../../contracts/index.js';
import { REVIEW_STATUSES } from '../domain/approval.js';
import { PRICE_OPEN_STATUSES } from '../domain/lifecycle.js';

interface RegisterColumns {
  readonly tenantId: AnyPgColumn;
  readonly contractId: AnyPgColumn;
  readonly raisedByOrgId: AnyPgColumn;
  readonly sharedAt: AnyPgColumn;
}

/** A draft is the raising company's alone. */
export const draftIsPrivate = (table: RegisterColumns) =>
  pgPolicy('variation_draft_private', {
    as: 'restrictive',
    for: 'select',
    to: pmApp,
    // CASE, not a disjunction: policies never use OR (RULINGS R9).
    using: sql`case when ${table.sharedAt} is null then ${table.raisedByOrgId} = ${currentPartyOrgId} else true end`,
  });

const ownContractor = (table: RegisterColumns): SQL =>
  sql`${table.raisedByOrgId} = ${currentPartyOrgId} and ${activeContractorOf(table)}`;

export const contractorInserts = (table: RegisterColumns) =>
  pgPolicy('variation_contractor_insert', {
    as: 'restrictive',
    for: 'insert',
    to: pmApp,
    withCheck: ownContractor(table),
  });

/**
 * The contractor changes its own row. A reviewer's company on the contract changes only what the
 * chain moves, which the `variations_guard_review` trigger holds it to.
 */
export const partyUpdates = (table: RegisterColumns & { readonly status: AnyPgColumn }) => {
  const own = sql`${table.raisedByOrgId} = ${currentPartyOrgId}`;
  const inReview = sql.raw(`(${REVIEW_STATUSES.map((status) => `'${status}'`).join(', ')})`);
  return pgPolicy('variation_party_update', {
    as: 'restrictive',
    for: 'update',
    to: pmApp,
    using: sql`case when ${own} then ${activeContractorOf(table)} else ${table.status} in ${inReview} and ${activeReviewerOf(table)} end`,
    withCheck: sql`case when ${own} then ${activeContractorOf(table)} else ${activeReviewerOf(table)} end`,
  });
};

interface PriceColumns {
  readonly tenantId: AnyPgColumn;
  readonly contractId: AnyPgColumn;
  readonly variationId: AnyPgColumn;
}

/** A hidden draft has a hidden price: the register's own policies decide inside this subquery. */
export const onVisibleVariation = (table: PriceColumns) =>
  pgPolicy('variation_visible', {
    as: 'restrictive',
    for: 'all',
    to: pmApp,
    using: sql`exists (select 1 from variations v where v.tenant_id = ${table.tenantId} and v.id = ${table.variationId})`,
    withCheck: sql`exists (select 1 from variations v where v.tenant_id = ${table.tenantId} and v.id = ${table.variationId})`,
  });

/** The contractor writes its figures, until it submits them. */
const openToContractor = (table: PriceColumns): SQL =>
  sql`${activeContractorOf(table)} and exists (select 1 from variations v where v.tenant_id = ${table.tenantId} and v.id = ${table.variationId} and ${sql.raw(`v.status in (${PRICE_OPEN_STATUSES.map((status) => `'${status}'`).join(', ')})`)})`;

export const contractorPriceInsert = (table: PriceColumns) =>
  pgPolicy('variation_price_insert', {
    as: 'restrictive',
    for: 'insert',
    to: pmApp,
    withCheck: openToContractor(table),
  });

export const contractorPriceUpdate = (table: PriceColumns) =>
  pgPolicy('variation_price_update', {
    as: 'restrictive',
    for: 'update',
    to: pmApp,
    using: openToContractor(table),
    withCheck: openToContractor(table),
  });

interface ContractColumns {
  readonly tenantId: AnyPgColumn;
  readonly contractId: AnyPgColumn;
}

/** The employer alone sets when its own approval is needed. */
export const employerPolicyWrites = (table: ContractColumns) => [
  pgPolicy('approval_policy_insert', {
    as: 'restrictive',
    for: 'insert',
    to: pmApp,
    withCheck: activeEmployerOf(table),
  }),
  pgPolicy('approval_policy_update', {
    as: 'restrictive',
    for: 'update',
    to: pmApp,
    using: activeEmployerOf(table),
    withCheck: activeEmployerOf(table),
  }),
];
