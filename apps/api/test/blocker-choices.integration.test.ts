/**
 * What the form of a new blocker offers (docs/design/offline-drafts.md), with real sessions: names
 * and codes of the project's own activities and companies, and nothing of another project.
 */
import { randomUUID } from 'node:crypto';
import type { BlockerChoices } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();
const OTHER_PROJECT = randomUUID();

let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;
let people: ReturnType<typeof seatsOn>;
let engineer: Person;
let stranger: Person;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);
const url = (projectId: string) => `/api/v1/projects/${projectId}/blocker-choices`;

async function signedIn(person: Person): Promise<Browser> {
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return browser;
}

async function root(projectId: string): Promise<string> {
  const { rows } = await run(
    `insert into wbs_nodes (tenant_id, project_id, node_type, code, name_en, path, depth,
       created_by, updated_by)
     values ($1, $2, 'project', 'P', 'Project', '/P', 0, $3, $3) returning id`,
    [TENANT, projectId, engineer.userId],
  );
  return (rows[0] as { id: string }).id;
}

async function node(projectId: string, parentId: string, code: string, type: string, gone = false) {
  await run(
    `insert into wbs_nodes (tenant_id, project_id, parent_id, node_type, code, name_en, path, depth,
       created_by, updated_by, deleted_at)
     values ($1, $2, $3, $4, $5, $5 || ' name', '/P/' || $5, 1, $6, $6, $7)`,
    [TENANT, projectId, parentId, type, code, engineer.userId, gone ? new Date() : null],
  );
}

async function company(name: string, status: string, projectId = PROJECT): Promise<string> {
  const id = randomUUID();
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, $3, '{domestic_subcontractor}')`,
    [id, TENANT, name],
  );
  await run(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, status,
       access_mode)
     values ($1, $2, $3, 'domestic_subcontractor', $4, 'record_only')`,
    [TENANT, projectId, id, status],
  );
  return id;
}

async function choices(person: Person): Promise<BlockerChoices> {
  const response = await (await signedIn(person)).request('GET', url(PROJECT));
  expect(response.statusCode, response.body).toBe(200);
  return response.json<BlockerChoices>();
}

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(4);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(
    `insert into projects (id, tenant_id, name) values ($1, $2, 'Tower'), ($3, $2, 'Mall')`,
    [PROJECT, TENANT, OTHER_PROJECT],
  );
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'On site', 'contract',
       gen_random_uuid())`,
    [TENANT, PROJECT],
  );
  people = seatsOn(run, TENANT);
  engineer = await people.seat(PROJECT);
  stranger = await people.seat(OTHER_PROJECT);
  app = await startAuthApp({}, undefined, database);
  const here = await root(PROJECT);
  await node(PROJECT, here, 'B200', 'activity');
  await node(PROJECT, here, 'A100', 'activity');
  await node(PROJECT, here, 'PKG', 'package');
  await node(PROJECT, here, 'GONE', 'activity', true);
  await node(OTHER_PROJECT, await root(OTHER_PROJECT), 'Z900', 'activity');
  await company('Present Flooring', 'active');
  await company('Removed Glazing', 'removed');
  await company('Elsewhere Lifts', 'active', OTHER_PROJECT);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('what a new blocker can name', () => {
  it('is the activities of the project by code, and its active companies', async () => {
    const offered = await choices(engineer);

    expect(offered.organisationId).toBe(engineer.organisationId);
    expect(offered.activities.map((activity) => activity.code)).toEqual(['A100', 'B200']);
    expect(offered.activitiesTruncated).toBe(false);
    const names = offered.companies.map((each) => each.nameEn);
    expect(names).toContain('Present Flooring');
    expect(names).not.toContain('Removed Glazing');
    expect(names).not.toContain('Elsewhere Lifts');
  });

  it('is hidden from a person of another project', async () => {
    const response = await (await signedIn(stranger)).request('GET', url(PROJECT));

    expect([403, 404]).toContain(response.statusCode);
  });

  it('is hidden from a person who lost the seat', async () => {
    const person = await people.seat(PROJECT);
    const browser = await signedIn(person);
    expect((await browser.request('GET', url(PROJECT))).statusCode).toBe(200);

    await run(`update project_members set deleted_at = now() where user_id = $1`, [person.userId]);

    expect([403, 404]).toContain((await browser.request('GET', url(PROJECT))).statusCode);
  });

  it('is not offered to a suspended company, which raises nothing', async () => {
    const person = await people.seat(PROJECT);
    await run(`update participants set status = 'suspended' where id = $1`, [person.participantId]);

    expect((await (await signedIn(person)).request('GET', url(PROJECT))).statusCode).toBe(403);
  });
});
