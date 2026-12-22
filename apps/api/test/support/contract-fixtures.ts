/**
 * A project with the parties of a UAE contract tree, and contracts created the way production
 * creates them: inside `withScope`, header first, then the party functions, then the value.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type pg from 'pg';
import { setContractValue } from '../../src/modules/contracts/index.js';
import type { ContractKind, ContractRole } from '../../src/modules/contracts/index.js';
import type { Database } from '../../src/platform/database/database.js';
import type { RequestScope } from '../../src/platform/database/scope-transaction.js';
import type { TenantTransaction } from '../../src/platform/database/tenant-transaction.js';

export const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const PROJECT = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
export const OTHER_PROJECT = 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2';

/** Key -> [party type, access mode]. The class of each comes from the party catalogue. */
const PARTIES = {
  developer: ['developer', 'user'],
  pmc: ['pmc', 'user'],
  costConsultant: ['cost_consultant', 'user'],
  leadConsultant: ['lead_consultant', 'user'],
  subConsultant: ['design_subconsultant', 'user'],
  supervision: ['supervision_consultant', 'user'],
  mainContractor: ['main_contractor', 'user'],
  // An owner-appointed MEP contractor is a second main contractor (L-045).
  mepContractor: ['main_contractor', 'user'],
  nominated: ['nominated_subcontractor', 'record_only'],
  domestic: ['domestic_subcontractor', 'record_only'],
  otherDomestic: ['domestic_subcontractor', 'record_only'],
  supplier: ['supplier', 'record_only'],
} as const;

export type PartyKey = keyof typeof PARTIES;
export const PARTY_KEYS = Object.keys(PARTIES) as PartyKey[];

/** Participant ids, stable so that a failure names the same party on every run. */
export const PARTY = Object.fromEntries(
  PARTY_KEYS.map((key, index) => [
    key,
    `b0000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
  ]),
) as Record<PartyKey, string>;

/** Seeds the tenant, two projects and one participant per party, as the superuser. */
export async function seedParties(adminPool: pg.Pool): Promise<void> {
  await adminPool.query(`insert into tenants (id, name) values ($1, 'Tenant A')`, [TENANT]);
  await adminPool.query(
    `insert into projects (id, tenant_id, name) values ($1, $3, 'A1'), ($2, $3, 'A2')`,
    [PROJECT, OTHER_PROJECT, TENANT],
  );
  for (const key of PARTY_KEYS) {
    const [partyType, accessMode] = PARTIES[key];
    const id = PARTY[key];
    await adminPool.query(
      `insert into organisations (id, tenant_id, legal_name_en, party_types)
       values ($1, $2, $3, array[$4])`,
      [id, TENANT, `Test ${key}`, partyType],
    );
    await adminPool.query(
      `insert into participants (id, tenant_id, project_id, organisation_id, party_type, access_mode, status)
       values ($1, $2, $3, $1, $4, $5, 'active')`,
      [id, TENANT, PROJECT, partyType, accessMode],
    );
  }
}

export const scopeOf = (participant: string, projectId: string = PROJECT): RequestScope => ({
  tenantId: TENANT,
  projectId,
  participantId: participant,
});

export interface ContractSpec {
  readonly id?: string;
  readonly kind: ContractKind;
  readonly parent?: string;
  readonly employer: string;
  readonly contractor: string;
  /** Who creates it. Defaults to the employer. */
  readonly creator?: string;
  readonly roles?: readonly (readonly [string, ContractRole])[];
  /** The value in AED minor units, recorded by the employer in the creating transaction. */
  readonly sum?: bigint;
  readonly title?: string;
}

export function insertHeader(
  tx: TenantTransaction,
  id: string,
  spec: Pick<ContractSpec, 'kind' | 'parent' | 'title'>,
): Promise<unknown> {
  return tx.execute(sql`
    insert into contract (id, tenant_id, project_id, kind, parent_contract_id, reference, title,
                          created_by_participant_id)
    values (${id}, nullif(current_setting('app.tenant_id', true), '')::uuid,
            nullif(current_setting('app.project_id', true), '')::uuid, ${spec.kind},
            ${spec.parent ?? null}, ${`CTR-${id}`}, ${spec.title ?? null},
            nullif(current_setting('app.participant_id', true), '')::uuid)`);
}

export const addParty = (
  tx: TenantTransaction,
  contractId: string,
  participantId: string,
  role: string,
): Promise<unknown> =>
  tx.execute(sql`select add_contract_party(${contractId}, ${participantId}, ${role})`);

export const removeParty = (
  tx: TenantTransaction,
  contractId: string,
  participantId: string,
  role: string,
): Promise<unknown> =>
  tx.execute(sql`select remove_contract_party(${contractId}, ${participantId}, ${role})`);

/** Creates a contract through the production path and returns its id. */
export async function seedContract(database: Database, spec: ContractSpec): Promise<string> {
  const id = spec.id ?? randomUUID();
  await database.withScope(scopeOf(spec.creator ?? spec.employer), async (tx) => {
    await insertHeader(tx, id, spec);
    await addParty(tx, id, spec.employer, 'employer');
    await addParty(tx, id, spec.contractor, 'contractor');
    for (const [participant, role] of spec.roles ?? []) {
      await addParty(tx, id, participant, role);
    }
  });
  const { sum } = spec;
  if (sum !== undefined) {
    await database.withScope(scopeOf(spec.employer), (tx) =>
      setContractValue(tx, id, {
        currency: 'AED',
        contractSumMinor: sum,
        contractSumAedMinor: sum,
      }),
    );
  }
  return id;
}
