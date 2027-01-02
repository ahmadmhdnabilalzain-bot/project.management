/**
 * The access rules of the variation tables (design variations §1.3 and §3.2).
 *
 * The register row is WSH: once it is served or submitted, the parties of its contract, the client
 * side and the consultants read it. Only the contractor that raised it writes it. The price rows are CON: they use the money wall of
 * the contract register (`conContractParty`, `conMoneySide`), so a consultant reads none.
 */
import { sql, type SQL } from 'drizzle-orm';
import { type AnyPgColumn, pgPolicy } from 'drizzle-orm/pg-core';
import {
  currentParticipantId,
  currentPartyOrgId,
} from '../../../platform/database/schema/current-scope.js';
import {
  activeContractorOf,
  activeEmployerOf,
  activeReviewerOf,
  onContract,
  pmApp,
} from '../../contracts/index.js';
import { REVIEW_STATUSES } from '../domain/approval.js';
import { PRICE_OPEN_STATUSES, PRICE_STATED_STATUSES } from '../domain/lifecycle.js';

/** The party classes that read every variation of their project. */
const READER_CLASSES = ['developer', 'consultant'] as const;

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

/**
 * The parties of the contract, and the client side and the consultants of the project. Another
 * contractor is none of them. What a role may do is the application's to decide.
 */
export const itsPeople = (table: { tenantId: AnyPgColumn; contractId: AnyPgColumn }): SQL =>
  // CASE, not a disjunction: policies never use OR (RULINGS R9).
  sql`case when ${onContract(table)} then true else exists (select 1 from participants p where p.tenant_id = ${table.tenantId} and p.id = ${currentParticipantId} and ${sql.raw(`p.party_class in (${READER_CLASSES.map((one) => `'${one}'`).join(', ')})`)}) end`;

/** Who reads a variation at all: to anyone else it does not exist. */
export const readByItsPeople = (table: { tenantId: AnyPgColumn; contractId: AnyPgColumn }) =>
  pgPolicy('variation_readers', {
    as: 'restrictive',
    for: 'select',
    to: pmApp,
    using: itsPeople(table),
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

/**
 * The working price row is given to the other side of the contract only while it says what was
 * submitted. Before that, and whenever the contractor has it open again, the ledger is what they
 * are told.
 */
export const workingPriceIsPrivate = (table: PriceColumns) => {
  const stated = sql.raw(`(${PRICE_STATED_STATUSES.map((status) => `'${status}'`).join(', ')})`);
  return pgPolicy('variation_working_price', {
    as: 'restrictive',
    for: 'select',
    to: pmApp,
    using: sql`exists (select 1 from variations v where v.tenant_id = ${table.tenantId} and v.id = ${table.variationId} and case when v.raised_by_org_id = ${currentPartyOrgId} then true else v.status in ${stated} end)`,
  });
};

/**
 * Quotations in the ledger were submitted, but the other side reads them only once a submission was
 * made; the estimate of an early warning it reads at once.
 */
const ownOrSubmitted = (table: PriceColumns): SQL =>
  sql`exists (select 1 from variations v where v.tenant_id = ${table.tenantId} and v.id = ${table.variationId} and case when v.raised_by_org_id = ${currentPartyOrgId} then true else v.submitted_at is not null end)`;

export const workingEntriesArePrivate = (table: PriceColumns & { readonly kind: AnyPgColumn }) =>
  pgPolicy('variation_working_entry', {
    as: 'restrictive',
    for: 'select',
    to: pmApp,
    using: sql`case when ${table.kind} = 'estimate' then true else ${ownOrSubmitted(table)} end`,
  });

/** A ledger line is written in the writer's own name. */
export const ownNameOnEntry = (table: { readonly enteredByParticipantId: AnyPgColumn }) =>
  pgPolicy('variation_entry_own_name', {
    as: 'restrictive',
    for: 'insert',
    to: pmApp,
    withCheck: sql`${table.enteredByParticipantId} = ${currentParticipantId}`,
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
