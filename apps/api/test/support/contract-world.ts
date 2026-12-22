/**
 * The seeded contract tree of the contract tests: nine contracts with a value each, on a real
 * PostgreSQL, plus the shorthands to act as one of its parties.
 */
import { randomUUID } from 'node:crypto';
import type { Database } from '../../src/platform/database/database.js';
import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';
import {
  PARTY,
  PARTY_KEYS,
  type PartyKey,
  scopeOf,
  seedContract,
  seedParties,
} from './contract-fixtures.js';
import { type MigratedPostgres, startMigratedPostgres } from './migrated-postgres.js';

/** An amount nobody could produce by accident: it must never appear outside the two parties. */
export const SENTINEL = 765432109n;

export const CONTRACTS = [
  'main',
  'mep',
  'lead',
  'design',
  'appointment',
  'nominated',
  'domestic',
  'mepSubcontract',
  'supply',
] as const;
export type ContractKey = (typeof CONTRACTS)[number];

/** The two contracting parties of each contract: the only readers of its value. */
export const PARTIES_OF: Record<ContractKey, readonly [PartyKey, PartyKey]> = {
  main: ['developer', 'mainContractor'],
  mep: ['developer', 'mepContractor'],
  lead: ['developer', 'leadConsultant'],
  design: ['leadConsultant', 'subConsultant'],
  appointment: ['developer', 'pmc'],
  nominated: ['mainContractor', 'nominated'],
  domestic: ['mainContractor', 'domestic'],
  mepSubcontract: ['mepContractor', 'otherDomestic'],
  supply: ['mainContractor', 'supplier'],
};

export const RECORD_ONLY: ReadonlySet<PartyKey> = new Set([
  'nominated',
  'domestic',
  'otherDomestic',
  'supplier',
]);
/** Everyone who can log in; a record-only organisation is never a request's participant. */
export const VIEWERS = PARTY_KEYS.filter((key) => !RECORD_ONLY.has(key));

export const ids = Object.fromEntries(CONTRACTS.map((key) => [key, randomUUID()])) as Record<
  ContractKey,
  string
>;

export interface ContractWorld {
  readonly postgres: MigratedPostgres;
  readonly database: Database;
  readonly as: <T>(who: PartyKey, fn: (tx: TenantTransaction) => Promise<T>) => Promise<T>;
}

export async function startContractWorld(): Promise<ContractWorld> {
  const postgres = await startMigratedPostgres();
  const database = postgres.createAppDatabase(4);
  await seedParties(postgres.adminPool);

  const contract = (
    key: ContractKey,
    spec: Omit<Parameters<typeof seedContract>[1], 'id' | 'employer' | 'contractor'>,
  ) =>
    seedContract(database, {
      ...spec,
      id: ids[key],
      employer: PARTY[PARTIES_OF[key][0]],
      contractor: PARTY[PARTIES_OF[key][1]],
      sum: SENTINEL,
    });

  await contract('main', {
    kind: 'main',
    roles: [
      [PARTY.pmc, 'pmc'],
      [PARTY.costConsultant, 'pqs'],
      [PARTY.supervision, 'engineer'],
    ],
  });
  await contract('mep', { kind: 'main' });
  await contract('lead', { kind: 'consultancy', roles: [[PARTY.pmc, 'pmc']] });
  await contract('design', { kind: 'consultancy', parent: ids.lead });
  await contract('appointment', { kind: 'other' });
  await contract('nominated', { kind: 'subcontract', parent: ids.main });
  await contract('domestic', { kind: 'subcontract', parent: ids.main });
  await contract('mepSubcontract', { kind: 'subcontract', parent: ids.mep });
  await contract('supply', { kind: 'supply', parent: ids.main });

  return {
    postgres,
    database,
    as: <T>(who: PartyKey, fn: (tx: TenantTransaction) => Promise<T>) =>
      database.withScope(scopeOf(PARTY[who]), fn),
  };
}

/** The SQLSTATE and hint behind a refused statement. */
export async function refusal(
  attempt: Promise<unknown>,
): Promise<{ code?: string; hint?: string }> {
  try {
    await attempt;
  } catch (error) {
    const cause = (error instanceof Error && error.cause !== undefined ? error.cause : error) as {
      code?: string;
      hint?: string;
    };
    return {
      ...(cause.code === undefined ? {} : { code: cause.code }),
      ...(cause.hint === undefined ? {} : { hint: cause.hint }),
    };
  }
  throw new Error('expected the statement to be refused');
}
