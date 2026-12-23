import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from '../support/auth-session-harness.js';
import { storeDrawingFile } from '../support/drawing-files.js';
import { type MigratedPostgres, startMigratedPostgres } from '../support/migrated-postgres.js';
import { type Person, seatsOn } from '../support/seats.js';

/** The drawing routes for a signed-in person: the real session source, tables and row security. */
let fixture: MigratedPostgres;
let app: StartedAuthApp;
let person: Person;
let browser: Browser;

const TENANT = randomUUID();
const PROJECT = randomUUID();
const base = `/api/v1/projects/${PROJECT}/drawings`;

const run = (text: string, values: unknown[]) => fixture.adminPool.query(text, values);

const post = (url: string, payload: object) =>
  browser.request(
    'POST',
    url,
    { 'x-pm-csrf': '1', origin: ORIGIN, 'idempotency-key': `"${randomUUID()}"` },
    undefined,
    payload,
  );

const suspendedReads = async () =>
  (
    await fixture.adminPool.query<{ total: number }>(
      `select count(*)::int as total from audit_event
       where tenant_id = $1 and action = 'auth.suspended.read'`,
      [TENANT],
    )
  ).rows[0]?.total;

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR1')`, [
    PROJECT,
    TENANT,
  ]);
  person = await seatsOn(run, TENANT).seat(PROJECT);
  await run(
    `insert into project_member_roles (tenant_id, project_member_id, role_key)
     select tenant_id, id, 'contractor_document_controller' from project_members
     where participant_id = $1`,
    [person.participantId],
  );
  // Drawings are design work: the stage gate keeps them closed until the project leaves appointment.
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'design', 'opening', 'Design under way', 'contract',
       gen_random_uuid())`,
    [TENANT, PROJECT],
  );
  app = await startAuthApp({}, undefined, fixture.createAppDatabase(4));
  browser = new Browser(app);
  await browser.signIn(person.subject);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('a drawing file taken by a suspended company', () => {
  it('is recorded in the audit chain before the link is handed out', async () => {
    const drawing = await post(base, {
      titleEn: 'Ground floor plan',
      disciplineCode: 'ARC',
      drawingType: 'shop_drawing',
    });
    expect(drawing.statusCode, drawing.body).toBe(201);
    const { id } = drawing.json<{ id: string }>();
    const revision = (
      await post(`${base}/${id}/revisions`, { reasonForIssue: 'First issue' })
    ).json<{ id: string }>();
    await storeDrawingFile(fixture.adminPool, {
      tenantId: TENANT,
      projectId: PROJECT,
      userId: person.userId,
      orgId: person.organisationId,
      revisionId: revision.id,
    });
    const file = `${base}/${id}/revisions/${revision.id}/file`;

    const active = await browser.request('GET', file);
    expect(active.statusCode, active.body).toBe(200);
    expect(await suspendedReads()).toBe(0);
    await run(`update participants set status = 'suspended' where id = $1`, [person.participantId]);
    const suspended = await browser.request('GET', file);

    expect(suspended.statusCode, suspended.body).toBe(200);
    expect(await suspendedReads()).toBe(1);
  });
});
