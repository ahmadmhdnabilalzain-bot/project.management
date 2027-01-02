import { randomUUID } from 'node:crypto';
import type { Programme } from '@pm/contracts';
import { expect } from 'vitest';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './auth-session-harness.js';
import { ObjectStorage } from '../../src/platform/storage/object-storage.js';
import { type MigratedPostgres, startMigratedPostgres } from './migrated-postgres.js';
import { type Person, seatsOn } from './seats.js';

/** One project with a person of each party, and what their browsers send (programme tests). */
export let fixture: MigratedPostgres;
let app: StartedAuthApp;
export const people = {} as Record<Party, Person>;

export const TENANT = randomUUID();
export const PROJECT = randomUUID();
const OTHER_PROJECT = randomUUID();
export const NODE = randomUUID();
export const FOREIGN_NODE = randomUUID();
export const BASE = `/api/v1/projects/${PROJECT}/programme`;

const PARTIES = {
  main: ['main_contractor', 'project_manager'],
  consultant: ['supervision_consultant', 'resident_engineer'],
  developer: ['developer', 'developer_representative'],
  otherContractor: ['enabling_contractor', 'project_manager'],
  outsider: ['main_contractor', 'project_manager'],
  secondMain: ['main_contractor', 'project_manager'],
} as const;
type Party = keyof typeof PARTIES;

export const run = (text: string, values: unknown[]) => fixture.adminPool.query(text, values);

export async function startProgrammeApp(): Promise<void> {
  fixture = await startMigratedPostgres();
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(
    `insert into projects (id, tenant_id, name, code)
     values ($1, $3, 'Tower', 'TWR'), ($2, $3, 'Villa', 'VIL')`,
    [PROJECT, OTHER_PROJECT, TENANT],
  );
  // Site status is written from construction on (the stage gate of the schedule resource).
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'Work', 'contract', $3)`,
    [TENANT, PROJECT, randomUUID()],
  );
  const seats = seatsOn(run, TENANT);
  for (const [party, [partyType, role]] of Object.entries(PARTIES)) {
    const person = await seats.seat(party === 'outsider' ? OTHER_PROJECT : PROJECT);
    await run(`update organisations set party_types = array[$2::text] where id = $1`, [
      person.organisationId,
      partyType,
    ]);
    await run(`update participants set party_type = $2 where id = $1`, [
      person.participantId,
      partyType,
    ]);
    await run(
      `update project_member_roles set role_key = $2
        where project_member_id in (select id from project_members where participant_id = $1)`,
      [person.participantId, role],
    );
    people[party as Party] = person;
  }
  for (const [id, project] of [
    [NODE, PROJECT],
    [FOREIGN_NODE, OTHER_PROJECT],
  ]) {
    await run(
      `insert into wbs_nodes
         (id, tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
       values ($1, $2, $3, 'project', 'ROOT', 'Root', '/ROOT', 0, $4, $4)`,
      [id, TENANT, project, people.main.userId],
    );
  }
  app = await startAuthApp({}, undefined, fixture.createAppDatabase(4));
}

export async function stopProgrammeApp(): Promise<void> {
  await closeAuthApps();
  await fixture.stop();
}

/** The running application's object storage, for a test to stand in for its bytes. */
export const storage = (): ObjectStorage => app.app.get(ObjectStorage);

export async function signedInAs(person: Person): Promise<Browser> {
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return browser;
}

export const signedIn = (party: Party): Promise<Browser> => signedInAs(people[party]);

export const send = (
  browser: Browser,
  url: string,
  payload: object,
  options: { ifMatch?: number; key?: string } = {},
) =>
  browser.request(
    'POST',
    url,
    {
      'x-pm-csrf': '1',
      origin: ORIGIN,
      'idempotency-key': `"${options.key ?? randomUUID()}"`,
      ...(options.ifMatch === undefined ? {} : { 'if-match': `"${options.ifMatch}"` }),
    },
    undefined,
    payload,
  );

export const read = async (browser: Browser): Promise<Programme> => {
  const response = await browser.request('GET', BASE);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<Programme>();
};

export const activity = (id: string, code: string, calendarId: string, more: object = {}) => ({
  id,
  wbsNodeId: NODE,
  code,
  nameEn: code,
  nameAr: null,
  kind: 'task',
  durationDays: 3,
  calendarId,
  constraintType: null,
  constraintDate: null,
  constraint2Type: null,
  constraint2Date: null,
  actualStart: null,
  actualFinish: null,
  remainingDays: null,
  responsibleOrgId: null,
  ...more,
});
