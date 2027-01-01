import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

/**
 * A discipline typed in lower case on a route is stored as its key. Inspection requests have the
 * same check in their own session test.
 */
let fixture: MigratedPostgres;
let app: StartedAuthApp;
let raiser: Person;
let holder: Person;

const TENANT = randomUUID();
const PROJECT = randomUUID();
const LOCATION = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}`;

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  const run = (text: string, values: unknown[]) => fixture.adminPool.query(text, values);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR')`, [
    PROJECT,
    TENANT,
  ]);
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'Work', 'contract', $3)`,
    [TENANT, PROJECT, randomUUID()],
  );
  const people = seatsOn(run, TENANT);
  raiser = await people.seat(PROJECT);
  holder = await people.seat(PROJECT);
  await run(
    `insert into location_nodes
       (id, tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
     values ($1, $2, $3, 'plot', 'TA', 'Tower A', '/TA', 0, $4, $4)`,
    [LOCATION, TENANT, PROJECT, raiser.userId],
  );
  app = await startAuthApp({}, undefined, fixture.createAppDatabase(4));
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

async function signedIn(person: Person): Promise<Browser> {
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return browser;
}

const post = (browser: Browser, path: string, payload: object) =>
  browser.request(
    'POST',
    `${BASE}${path}`,
    { 'x-pm-csrf': '1', origin: ORIGIN, 'idempotency-key': `"${randomUUID()}"` },
    undefined,
    payload,
  );

describe('a discipline typed in lower case on a route', () => {
  it('is stored in upper case on a blocker, and a repeat in another case is the same', async () => {
    const browser = await signedIn(raiser);
    const raise = {
      clientId: randomUUID(),
      blockedOrgId: raiser.organisationId,
      blockingOrgId: holder.organisationId,
      reasonCategory: 'preceding_work',
      titleEn: 'Ceiling not ready',
      locationId: LOCATION,
      neededBy: '2099-01-01',
      impactLevel: 'high',
      source: { kind: 'manual' },
    };

    const first = await post(browser, '/blockers', { ...raise, discipline: 'mep' });
    expect(first.statusCode, first.body).toBe(201);
    const { blockerId } = first.json<{ blockerId: string }>();
    const read = await browser.request('GET', `${BASE}/blockers/${blockerId}`);
    expect(read.json()).toMatchObject({ discipline: 'MEP' });

    const again = await post(browser, '/blockers', { ...raise, discipline: 'Mep' });
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json()).toMatchObject({ blockerId });
  });

  it('is stored in upper case on a drawing', async () => {
    const response = await post(await signedIn(raiser), '/drawings', {
      titleEn: 'Plant room, shop drawing',
      disciplineCode: 'mep',
      drawingType: 'shop_drawing',
    });

    expect(response.statusCode, response.body).toBe(201);
    expect(response.json()).toMatchObject({ disciplineCode: 'MEP' });
  });
});
