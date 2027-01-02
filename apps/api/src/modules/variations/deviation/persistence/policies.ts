/**
 * The access rules of the deviation tables (design variations §4.2).
 *
 * The register row is WSH and holds no money; another contractor does not read it. It is changed by the company that
 * raised it or by a party of the main contract, and the `deviations_keep_history` trigger keeps the
 * finding itself to its raiser. The cost row uses the money wall of the contract register.
 */
import { sql, type SQL } from 'drizzle-orm';
import { type AnyPgColumn, pgPolicy } from 'drizzle-orm/pg-core';
import {
  currentParticipantId,
  currentPartyOrgId,
} from '../../../../platform/database/schema/current-scope.js';
import {
  activeContractorOf,
  activeReviewerOf,
  callerIsActive,
  onContract,
  pmApp,
} from '../../../contracts/index.js';
import { itsPeople } from '../../persistence/policies.js';

interface RegisterColumns {
  readonly tenantId: AnyPgColumn;
  readonly contractId: AnyPgColumn;
  readonly raisedByOrgId: AnyPgColumn;
  readonly raisedByParticipantId: AnyPgColumn;
}

/**
 * Who reads a finding at all: the parties of the contract, the client side, the consultants, and
 * whoever raised it, which may be another contractor that saw a mismatch with a sample. To anyone
 * else it does not exist.
 */
export const findingReaders = (table: RegisterColumns) =>
  pgPolicy('deviation_readers', {
    as: 'restrictive',
    for: 'select',
    to: pmApp,
    // CASE, not a disjunction: policies never use OR (RULINGS R9).
    using: sql`case when ${table.raisedByOrgId} = ${currentPartyOrgId} then true else ${itsPeople(table)} end`,
  });

export const ownNameOnDeviation = (table: RegisterColumns) =>
  pgPolicy('deviation_own_name', {
    as: 'restrictive',
    for: 'insert',
    to: pmApp,
    withCheck: sql`${table.raisedByOrgId} = ${currentPartyOrgId} and ${table.raisedByParticipantId} = ${currentParticipantId} and ${callerIsActive(table)}`,
  });

/**
 * A finding against a contract is raised by a party of it. A mismatch with an approved sample is
 * raised by whoever sees it (design §5.4).
 */
export const raisedByParty = (table: RegisterColumns & { readonly sourceKind: AnyPgColumn }) =>
  pgPolicy('deviation_party_raises', {
    as: 'restrictive',
    for: 'insert',
    to: pmApp,
    withCheck: sql`case when ${table.sourceKind} = 'sample_mismatch' then true else ${onContract(table)} end`,
  });

export const raiserOrPartyUpdates = (table: RegisterColumns) => {
  // CASE, not a disjunction: policies never use OR (RULINGS R9).
  // The contractor writes the flag that says a cost effect exists, on another's finding too.
  const either = sql`case when ${table.raisedByOrgId} = ${currentPartyOrgId} then ${callerIsActive(table)} when ${activeReviewerOf(table)} then true else ${activeContractorOf(table)} end`;
  return pgPolicy('deviation_party_update', {
    as: 'restrictive',
    for: 'update',
    to: pmApp,
    using: either,
    withCheck: either,
  });
};

interface MirrorColumns {
  readonly tenantId: AnyPgColumn;
  readonly contractId: AnyPgColumn;
}

interface CostColumns {
  readonly tenantId: AnyPgColumn;
  readonly contractId: AnyPgColumn;
  readonly deviationId: AnyPgColumn;
}

/** The mirror of a contract's approval flags is read by the parties of that contract (L-086). */
export const mirrorReadByParties = (table: MirrorColumns) =>
  pgPolicy('deviation_owner_rules_parties', {
    as: 'restrictive',
    for: 'select',
    to: pmApp,
    using: onContract(table),
  });

export const onVisibleDeviation = (table: CostColumns) =>
  pgPolicy('deviation_visible', {
    as: 'restrictive',
    for: 'all',
    to: pmApp,
    using: sql`exists (select 1 from deviations d where d.tenant_id = ${table.tenantId} and d.id = ${table.deviationId})`,
    withCheck: sql`exists (select 1 from deviations d where d.tenant_id = ${table.tenantId} and d.id = ${table.deviationId})`,
  });

/** The contractor states the cost, until the deviation is decided or goes to the owner. */
const openToContractor = (table: CostColumns): SQL =>
  sql`${activeContractorOf(table)} and exists (select 1 from deviations d where d.tenant_id = ${table.tenantId} and d.id = ${table.deviationId} and d.status in ('raised', 'under_assessment'))`;

export const contractorCostInsert = (table: CostColumns) =>
  pgPolicy('deviation_cost_insert', {
    as: 'restrictive',
    for: 'insert',
    to: pmApp,
    withCheck: openToContractor(table),
  });

export const contractorCostUpdate = (table: CostColumns) =>
  pgPolicy('deviation_cost_update', {
    as: 'restrictive',
    for: 'update',
    to: pmApp,
    using: openToContractor(table),
    withCheck: openToContractor(table),
  });
