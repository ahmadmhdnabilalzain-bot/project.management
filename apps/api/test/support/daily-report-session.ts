import { randomUUID } from 'node:crypto';
import type { Database } from '../../src/platform/database/database.js';
import { Browser, ORIGIN, startAuthApp } from './auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './migrated-postgres.js';
import { type Person, seatsOn } from './seats.js';

/**
 * One project behind the real application and real sessions: every principal is built by
 * `SessionPrincipalSource` from these rows. The main contractor compiles the daily report and an
 * enabling contractor writes a section of it.
 */
export const TENANT = randomUUID();
export const PROJECT = randomUUID();
const ELSEWHERE = randomUUID();
export const LOCATION = randomUUID();

const CAST = {
  sectionWriter: ['enabling_contractor', 'project_manager'],
  otherContractor: ['enabling_contractor', 'project_manager'],
  resident: ['supervision_consultant', 'resident_engineer'],
  developer: ['developer', 'developer_representative'],
  designLead: ['lead_consultant', 'lead_consultant_design_manager'],
} as const;

export type Party = keyof typeof CAST | 'engineer' | 'manager' | 'stranger';
export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface SessionWorld {
  readonly fixture: MigratedPostgres;
  readonly members: Readonly<Record<Party, Person>>;
  /** A request of a signed-in member under `/api/v1/projects/{PROJECT}/`. */
  call(
    who: Party,
    method: Method,
    path: string,
    body?: object,
    version?: number,
  ): ReturnType<Browser['request']>;
  stop(): Promise<void>;
}

export async function startSessionWorld(): Promise<SessionWorld> {
  const fixture = await startMigratedPostgres();
  const database: Database = fixture.createAppDatabase(4);
  const run = async (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(
    `insert into projects (id, tenant_id, name, code)
     values ($1, $3, 'Tower', 'TWR'), ($2, $3, 'Annex', 'ANX')`,
    [PROJECT, ELSEWHERE, TENANT],
  );
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     select $2, id, 'appointment', 'construction', 'opening', 'Work under way', 'contract',
       gen_random_uuid() from projects where id = $1`,
    [PROJECT, TENANT],
  );
  await run(
    `insert into trade (tenant_id, id, code, name_en, name_ar)
     values ($1, gen_random_uuid(), 'mason', 'Mason', 'بنّاء')`,
    [TENANT],
  );
  const app = await startAuthApp({}, undefined, database);
  const people = seatsOn(run, TENANT);
  const seatAs = async (projectId: string, partyType: string, role: string) => {
    const person = await people.seat(projectId);
    await run(`update participants set party_type = $2 where id = $1`, [
      person.participantId,
      partyType,
    ]);
    await run(
      `update project_member_roles r set role_key = $2 from project_members m
        where m.id = r.project_member_id and m.participant_id = $1`,
      [person.participantId, role],
    );
    return person;
  };
  const members: Partial<Record<Party, Person>> = {};
  const manager = await seatAs(PROJECT, 'main_contractor', 'project_manager');
  await run(
    `insert into location_nodes
       (id, tenant_id, project_id, node_type, code, name_en, path, depth, sort_order,
        created_by, updated_by)
     values ($1, $2, $3, 'zone', 'A', 'Tower A', '/A', 0, 0, $4, $4)`,
    [LOCATION, TENANT, PROJECT, manager.userId],
  );
  members.manager = manager;
  members.engineer = await people.colleague(PROJECT, manager, 'site_engineer');
  for (const [key, [partyType, role]] of Object.entries(CAST)) {
    members[key as Party] = await seatAs(PROJECT, partyType, role);
  }
  members.stranger = await seatAs(ELSEWHERE, 'main_contractor', 'project_manager');
  const cast = members as Record<Party, Person>;
  await run(
    `insert into site_project_settings (tenant_id, project_id, required_reporter_org_ids)
     values ($1, $2, $3)`,
    [TENANT, PROJECT, [manager.organisationId, cast.sectionWriter.organisationId]],
  );
  const browsers = new Map<Party, Browser>();
  for (const [key, person] of Object.entries(cast)) {
    const browser = new Browser(app);
    await browser.signIn(person.subject);
    browsers.set(key as Party, browser);
  }

  return {
    fixture,
    members: cast,
    call: (who, method, path, body, version) => {
      const browser = browsers.get(who);
      if (browser === undefined) throw new Error(`Nobody signed in as ${who}.`);
      return browser.request(
        method,
        `/api/v1/projects/${PROJECT}/${path}`,
        {
          ...(method === 'GET'
            ? {}
            : { 'x-pm-csrf': '1', origin: ORIGIN, 'idempotency-key': `"${randomUUID()}"` }),
          ...(version === undefined ? {} : { 'if-match': `"${String(version)}"` }),
        },
        undefined,
        body,
      );
    },
    stop: async () => {
      await app.app.close();
      await fixture.stop();
    },
  };
}
