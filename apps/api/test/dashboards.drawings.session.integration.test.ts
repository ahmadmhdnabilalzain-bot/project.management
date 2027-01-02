/**
 * The drawing register widget (W27) through real sessions: a company's figures are those of its
 * own register, before and after a drawing is given to it.
 */
import { randomUUID } from 'node:crypto';
import type { RegisterWidget, WidgetData } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RecordFileLinks } from '../src/modules/attachments/record-file-links.js';
import { DrawingService } from '../src/modules/document-control/register/drawing.service.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import type { Database } from '../src/platform/database/database.js';
import { RecordGrantService } from '../src/platform/grants/record-grant.service.js';
import { NumberingService } from '../src/platform/numbering/numbering.service.js';
import { InMemoryObjectStorage } from '../src/platform/storage/index.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { createCapturingLogger } from './support/capturing-logger.js';
import { storeDrawingFile } from './support/drawing-files.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

/** The drawing routes for a signed-in person: the real session source, tables and row security. */
let fixture: MigratedPostgres;
let app: StartedAuthApp;
let database: Database;
let people: ReturnType<typeof seatsOn>;

const TENANT = randomUUID();
const PROJECT = randomUUID();
const project = `/api/v1/projects/${PROJECT}`;
const base = `${project}/drawings`;

const run = (text: string, values: unknown[]) => fixture.adminPool.query(text, values);

interface SignedIn {
  readonly person: Person;
  readonly browser: Browser;
}

/** A new company on the project whose person is its document controller, signed in. */
async function documentController(): Promise<SignedIn> {
  const person = await people.seat(PROJECT);
  await run(
    `insert into project_member_roles (tenant_id, project_member_id, role_key)
     select tenant_id, id, 'contractor_document_controller' from project_members
     where participant_id = $1`,
    [person.participantId],
  );
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return { person, browser };
}

const post = (who: SignedIn, url: string, payload: object, headers: Record<string, string> = {}) =>
  who.browser.request(
    'POST',
    url,
    {
      'x-pm-csrf': '1',
      origin: ORIGIN,
      'idempotency-key': `"${randomUUID()}"`,
      ...headers,
    },
    undefined,
    payload,
  );

/** A shop drawing with its first revision in work in progress, its file uploaded and scanned. */
async function drawingWithFile(author: SignedIn) {
  const drawing = await post(author, base, {
    titleEn: 'Ground floor plan',
    disciplineCode: 'ARC',
    drawingType: 'shop_drawing',
  });
  expect(drawing.statusCode, drawing.body).toBe(201);
  const { id } = drawing.json<{ id: string }>();
  const revision = (
    await post(author, `${base}/${id}/revisions`, { reasonForIssue: 'First issue' })
  ).json<{ id: string }>();
  await storeDrawingFile(fixture.adminPool, {
    tenantId: TENANT,
    projectId: PROJECT,
    userId: author.person.userId,
    orgId: author.person.organisationId,
    revisionId: revision.id,
  });
  return { drawingId: id, revisionId: revision.id, at: `${base}/${id}/revisions/${revision.id}` };
}

/** Publishing a shop drawing waits for the submittals module, so the service is told it approved. */
async function publish(author: SignedIn, drawingId: string, revisionId: string) {
  const audit = new AuditWriter();
  const { logger } = createCapturingLogger();
  const service = new DrawingService(
    database,
    new NumberingService(logger),
    new RecordGrantService(audit),
    audit,
    new RecordFileLinks(new InMemoryObjectStorage(), 60),
    { isApproved: () => Promise.resolve(true) },
  );
  const caller = {
    tenantId: TENANT,
    projectId: PROJECT,
    userId: author.person.userId,
    orgId: author.person.organisationId,
  };
  await service.move(caller, drawingId, revisionId, 'publish', 2, {});
}

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR1')`, [
    PROJECT,
    TENANT,
  ]);
  people = seatsOn(run, TENANT);
  // Drawings are design work: the stage gate keeps them closed until the project leaves appointment.
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'design', 'opening', 'Design under way', 'contract',
       gen_random_uuid())`,
    [TENANT, PROJECT],
  );
  database = fixture.createAppDatabase(4);
  app = await startAuthApp({}, undefined, database);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

interface Row {
  readonly currentRevision: unknown;
}

const listed = async (who: SignedIn, query = '') => {
  const response = await who.browser.request('GET', `${base}?limit=200${query}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<{ data: Row[] }>().data;
};

const card = async (who: SignedIn) => {
  const response = await who.browser.request('GET', `${project}/widgets/W27/data`);
  expect(response.statusCode, response.body).toBe(200);
  const answer = response.json<WidgetData>();
  if (answer.status !== 'ready') throw new Error(`W27 is ${answer.status}`);
  const { value, figures } = answer.data as unknown as RegisterWidget;
  return { value, ...Object.fromEntries(figures.map((figure) => [figure.key, figure.value])) };
};

/** What the register itself says to this company. */
const register = async (who: SignedIn) => ({
  value: (await listed(who)).length,
  published: (await listed(who)).filter((row) => row.currentRevision !== null).length,
  inProgress: (await listed(who, '&filter%5Bcontainer%5D=wip,shared')).length,
});

describe('the state of the drawing register (W27)', () => {
  it('counts for each company what its register lists', async () => {
    const author = await documentController();
    const reviewer = await documentController();
    const issued = await drawingWithFile(author);
    const shared = await post(
      author,
      `${issued.at}/share`,
      { recipientOrgIds: [reviewer.person.organisationId] },
      { 'if-match': '"1"' },
    );
    expect(shared.statusCode, shared.body).toBe(200);
    await publish(author, issued.drawingId, issued.revisionId);
    await drawingWithFile(author);
    const late = await documentController();

    for (const who of [author, reviewer, late]) {
      expect(await card(who)).toEqual(await register(who));
    }

    // Every company sees that a drawing exists (design 02 §2.3); a revision only with a grant.
    expect(await card(author)).toEqual({ value: 2, published: 1, inProgress: 1 });
    expect(await card(reviewer)).toEqual({ value: 2, published: 1, inProgress: 0 });
    expect(await card(late)).toEqual({ value: 2, published: 0, inProgress: 0 });
  });
});
