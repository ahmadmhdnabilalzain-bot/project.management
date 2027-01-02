/**
 * One project in construction with a main contractor that runs subcontract tenders, and the parties
 * that must never learn of them. Everybody signs in, so each request carries the principal and
 * scope the session source really builds.
 */
import { randomUUID } from 'node:crypto';
import type { PartyType } from '@pm/contracts';
import type { Database } from '../../src/platform/database/database.js';
import { Browser, ORIGIN, startAuthApp, type StartedAuthApp } from './auth-session-harness.js';
import { addParty, insertHeader } from './contract-fixtures.js';
import { type MigratedPostgres, startMigratedPostgres } from './migrated-postgres.js';
import { type Person, seatsOn } from './seats.js';

export const TENANT = randomUUID();
export const PROJECT = randomUUID();

const CAST = {
  runner: ['main_contractor', 'subcontract_tender_runner'],
  otherContractor: ['main_contractor', 'subcontract_tender_runner'],
  developer: ['developer', 'tender_employer_representative'],
  pmc: ['pmc', 'tender_employer_representative'],
  consultant: ['lead_consultant', 'tender_runner'],
} as const satisfies Record<string, readonly [PartyType, string]>;

export type CastKey = keyof typeof CAST;

export interface Member extends Person {
  readonly browser: Browser;
  /** The main contract on which this member is the contractor, for the two contractors. */
  readonly contractId: string;
}

export interface TenderWorld {
  readonly fixture: MigratedPostgres;
  readonly database: Database;
  readonly app: StartedAuthApp;
  /** Every log line the application wrote. */
  readonly logLines: readonly string[];
  readonly members: Record<CastKey, Member>;
  run<Row extends Record<string, unknown>>(text: string, values?: unknown[]): Promise<Row[]>;
  stop(): Promise<void>;
}

export const tendersUrl = (projectId = PROJECT) => `/api/v1/projects/${projectId}/tenders`;

export const writeHeaders = (extra: Record<string, string> = {}) => ({
  'x-pm-csrf': '1',
  origin: ORIGIN,
  ...extra,
});

export function draft(member: Member, body: object, key: string = randomUUID()) {
  return member.browser.request(
    'POST',
    tendersUrl(),
    writeHeaders({ 'idempotency-key': `"${key}"` }),
    undefined,
    body,
  );
}

export const subcontract = (member: Member, titleEn = 'Facade works') => ({
  kind: 'subcontract',
  parentContractId: member.contractId,
  titleEn,
});

/** An owner-run tender: drafted by the lead consultant, for the developer. */
export const ownerTender = (
  employerParticipantId: string,
  kind: 'main_contract' | 'mep_contract' = 'main_contract',
  titleEn = 'Main works',
) => ({ kind, employerParticipantId, titleEn });

export async function provisionTenderWorld(
  stage: 'design' | 'construction' = 'construction',
  /** More of the application's configuration, for a test that needs it. */
  env: Record<string, string> = {},
): Promise<TenderWorld> {
  const fixture = await startMigratedPostgres();
  const database = fixture.createAppDatabase(4);
  const run: TenderWorld['run'] = async <Row extends Record<string, unknown>>(
    text: string,
    values: unknown[] = [],
  ) => (await fixture.adminPool.query(text, values)).rows as Row[];
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR')`, [
    PROJECT,
    TENANT,
  ]);
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', $3, 'opening', 'Work under way', 'contract',
       gen_random_uuid())`,
    [TENANT, PROJECT, stage],
  );

  const people = seatsOn(run, TENANT);
  const logLines: string[] = [];
  const logs = { write: (line: string) => void logLines.push(line) };
  const app = await startAuthApp({ LOG_LEVEL: 'debug', ...env }, logs, database);
  const seated: Partial<Record<CastKey, Person>> = {};
  for (const [key, [partyType, roleKey]] of Object.entries(CAST) as [
    CastKey,
    (typeof CAST)[CastKey],
  ][]) {
    const person = await people.seat(PROJECT);
    await run(`update participants set party_type = $2 where id = $1`, [
      person.participantId,
      partyType,
    ]);
    await run(
      `update project_member_roles r set role_key = $2
         from project_members m
        where m.id = r.project_member_id and m.participant_id = $1`,
      [person.participantId, roleKey],
    );
    seated[key] = person;
  }
  const cast = seated as Record<CastKey, Person>;

  const mainContract = async (contractor: Person): Promise<string> => {
    const id = randomUUID();
    const employer = cast.developer.participantId;
    await database.withScope(
      { tenantId: TENANT, projectId: PROJECT, participantId: employer },
      async (tx) => {
        await insertHeader(tx, id, { kind: 'main' });
        await addParty(tx, id, employer, 'employer');
        await addParty(tx, id, contractor.participantId, 'contractor');
      },
    );
    return id;
  };

  const contracts: Partial<Record<CastKey, string>> = {
    runner: await mainContract(cast.runner),
    otherContractor: await mainContract(cast.otherContractor),
  };
  const members: Partial<Record<CastKey, Member>> = {};
  for (const key of Object.keys(CAST) as CastKey[]) {
    const browser = new Browser(app);
    await browser.signIn(cast[key].subject);
    members[key] = { ...cast[key], browser, contractId: contracts[key] ?? randomUUID() };
  }

  return {
    fixture,
    database,
    app,
    logLines,
    members: members as Record<CastKey, Member>,
    run,
    stop: () => fixture.stop(),
  };
}
