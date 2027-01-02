import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type { RoleId } from '@pm/policy';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureHttpApp, createFastifyAdapter } from '../../src/bootstrap/configure-http-app.js';
import { SESSION_KEY_PROVIDER } from '../../src/modules/auth-session/ports/session-key-provider.port.js';
import { SESSION_STORE } from '../../src/modules/auth-session/ports/session-store.port.js';
import { InMemorySessionStore } from '../../src/modules/auth-session/adapters/in-memory-session-store.js';
import type { PrincipalRequest } from '../../src/platform/authz/request-principal.js';
import { KEY_STORE } from '../../src/platform/crypto/key-store/key-store.js';
import { Database } from '../../src/platform/database/database.js';
import { InMemoryObjectStorage, ObjectStorage } from '../../src/platform/storage/index.js';
import { IDS, startGrantsFixture, type GrantsFixture } from '../grants/grants-fixture.js';
import { principalFor, testConfig } from '../support/attachments-fixtures.js';
import { storeDrawingFile } from '../support/drawing-files.js';
import { DRAWING_APPROVAL } from '../../src/modules/document-control/register/drawing-approval.js';

// The drawing routes through the real application: guard, pipes, idempotency and row security.

let fixture: GrantsFixture;
let app: NestFastifyApplication;

beforeAll(async () => {
  fixture = await startGrantsFixture({ poolMax: 3 });
  await fixture.postgres.adminPool.query(
    `insert into users (id, tenant_id, display_name) values ($1, $2, 'Document controller')`,
    [IDS.user, IDS.tenantA],
  );
  // Drawings are design work: the stage gate keeps them closed until the project leaves appointment.
  await fixture.postgres.adminPool.query(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'design', 'opening', 'Design under way', 'contract',
       gen_random_uuid())`,
    [IDS.tenantA, IDS.projectA1],
  );
  const config = testConfig();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(config)] })
    .overrideProvider(SESSION_STORE)
    .useValue(new InMemorySessionStore())
    .overrideProvider(KEY_STORE)
    .useValue({ sessions: null, personData: null })
    .overrideProvider(SESSION_KEY_PROVIDER)
    .useValue({})
    .overrideProvider(DRAWING_APPROVAL)
    // The submittals module will answer; here every shop drawing counts as approved.
    .useValue({ isApproved: () => Promise.resolve(true) })
    .overrideProvider(ObjectStorage)
    .useValue(new InMemoryObjectStorage())
    .overrideProvider(Database)
    // The fixture closes the pool; closing the application must not close it a second time.
    .useValue(
      Object.assign(Object.create(fixture.database) as Database, {
        onApplicationShutdown: () => Promise.resolve(),
      }),
    )
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(config));
  await configureHttpApp(app, config);
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request, _reply, done) => {
      const [role, orgId, discipline] = String(request.headers['x-test-principal']).split('|');
      const base = principalFor(role as RoleId, {
        tenantId: IDS.tenantA,
        projectId: IDS.projectA1,
        userId: IDS.user,
        orgId: orgId ?? '',
      });
      const principal =
        discipline === undefined
          ? base
          : {
              ...base,
              assignments: base.assignments.map((a) => ({ ...a, disciplines: [discipline] })),
            };
      // The helper builds contractors; a consultant role needs a consultant party.
      (request as PrincipalRequest).principal = String(role).startsWith('consultant_')
        ? { ...principal, partyType: 'consultant', partyTypeId: 'lead_consultant' }
        : principal;
      done();
    });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app.close();
  await fixture.stop();
});

const base = `/api/v1/projects/${IDS.projectA1}/drawings`;
const controller = `contractor_document_controller|${IDS.contractor}`;
const reviewer = `consultant_document_controller|${IDS.consultant}`;

/** A key is a quoted string (conventions section 4). */
const newKey = () => `"${randomUUID()}"`;

const call = (
  method: 'GET' | 'POST',
  url: string,
  who: string,
  body?: object,
  headers: Record<string, string> = {},
) =>
  app.inject({
    method,
    url,
    headers: {
      'x-test-principal': who,
      ...(method === 'POST' ? { 'idempotency-key': newKey() } : {}),
      ...headers,
    },
    ...(body === undefined ? {} : { payload: body }),
  });

/** A scanned file on the revision, as an upload by the contractor would leave it. */
const stored = (revisionId: string) =>
  storeDrawingFile(fixture.postgres.adminPool, {
    tenantId: IDS.tenantA,
    projectId: IDS.projectA1,
    userId: IDS.user,
    orgId: IDS.contractor,
    revisionId,
  });

const drawing = {
  titleEn: 'Ground floor plan',
  disciplineCode: 'ARC',
  drawingType: 'shop_drawing',
};

describe('the drawing routes', () => {
  it('take a drawing from the register to published, and the consultant follows it', async () => {
    const created = await call('POST', base, controller, drawing);
    expect(created.statusCode, created.body).toBe(201);
    const { id } = created.json<{ id: string }>();

    const revision = await call('POST', `${base}/${id}/revisions`, controller, {
      reasonForIssue: 'First issue',
    });
    expect(revision.statusCode, revision.body).toBe(201);
    const at = `${base}/${id}/revisions/${revision.json<{ id: string }>().id}`;
    await stored(revision.json<{ id: string }>().id);

    const shared = await call(
      'POST',
      `${at}/share`,
      controller,
      { recipientOrgIds: [IDS.consultant] },
      { 'if-match': '"1"' },
    );
    expect(shared.statusCode, shared.body).toBe(200);
    expect(shared.headers.etag).toBe('"2"');

    const published = await call('POST', `${at}/publish`, controller, undefined, {
      'if-match': '"2"',
    });
    expect(published.statusCode, published.body).toBe(200);

    const seen = await call('GET', `${base}/${id}`, reviewer);
    expect(seen.json()).toMatchObject({
      currentRevision: { code: 'P01' },
      revisions: [{ code: 'P01', container: 'published', actions: [] }],
    });
    const listed = await call('GET', `${base}?limit=200&q=Ground`, reviewer);
    expect(listed.json<{ data: unknown[] }>().data).toHaveLength(1);
  });

  it('give a repeated create the first answer instead of a second drawing', async () => {
    const key = { 'idempotency-key': newKey() };
    const body = { ...drawing, titleEn: 'Once only' };

    const first = await call('POST', base, controller, body, key);
    const again = await call('POST', base, controller, body, key);

    expect(again.json()).toEqual(first.json());
    expect(again.headers['idempotent-replayed']).toBe('true');
    const listed = await call('GET', `${base}?q=Once`, controller);
    expect(listed.json<{ data: unknown[] }>().data).toHaveLength(1);
  });

  it('answer a list in the shape every list has, and take only the declared filters', async () => {
    const page = await call(
      'GET',
      `${base}?filter%5BdisciplineCode%5D=ARC,MEP&filter%5Bcontainer%5D=published&limit=1`,
      reviewer,
    );
    expect(page.statusCode, page.body).toBe(200);
    expect(page.json()).toMatchObject({ page: { limit: 1 } });

    const cursor = await call('GET', `${base}?cursor=bm90LWEtY3Vyc29y`, reviewer);
    expect(cursor.statusCode, cursor.body).toBe(400);
    expect(cursor.json()).toMatchObject({
      code: 'VALIDATION_FAILED',
      errors: [{ path: 'cursor', message: 'CURSOR_INVALID' }],
    });
    expect((await call('GET', `${base}?disciplineCode=ARC`, reviewer)).statusCode).toBe(400);
  });

  it('refuse a command without a key or without the version read', async () => {
    const { id } = (await call('POST', base, controller, drawing)).json<{ id: string }>();
    const revision = await call('POST', `${base}/${id}/revisions`, controller, {
      reasonForIssue: 'First issue',
    });
    const at = `${base}/${id}/revisions/${revision.json<{ id: string }>().id}`;
    const body = { recipientOrgIds: [IDS.consultant] };

    expect((await call('POST', `${at}/share`, controller, body)).statusCode).toBe(428);
    const keyless = await app.inject({
      method: 'POST',
      url: base,
      headers: { 'x-test-principal': controller },
      payload: drawing,
    });
    expect(keyless.json()).toMatchObject({ code: 'IDEMPOTENCY_KEY_REQUIRED' });
  });

  it('show the whole register to a discipline-limited role, and limit its changes', async () => {
    const limited = `${controller}|MEP`;
    const made = async (disciplineCode: string) =>
      (await call('POST', base, controller, { ...drawing, disciplineCode })).json<{ id: string }>()
        .id;
    const architectural = await made('ARC');
    const mechanical = await made('MEP');
    const revise = (id: string) =>
      call('POST', `${base}/${id}/revisions`, limited, { reasonForIssue: 'First issue' });

    expect((await call('GET', base, limited)).statusCode).toBe(200);
    expect((await call('GET', `${base}/${architectural}`, limited)).statusCode).toBe(200);
    // The platform judges "may see" on the same resource as the change, so these answer 404.
    expect((await call('POST', base, limited, drawing)).statusCode).toBe(404);
    expect((await revise(architectural)).statusCode).toBe(404);
    const revision = await revise(mechanical);
    expect(revision.statusCode, revision.body).toBe(201);
    await stored(revision.json<{ id: string }>().id);
    const share = await call(
      'POST',
      `${base}/${mechanical}/revisions/${revision.json<{ id: string }>().id}/share`,
      limited,
      { recipientOrgIds: [IDS.consultant] },
      { 'if-match': '"1"' },
    );
    expect(share.statusCode, share.body).toBe(200);
  });

  it('refuse a location that is not in the project', async () => {
    const response = await call('POST', base, controller, {
      ...drawing,
      locationNodeId: IDS.user,
    });
    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'REFERENCE_INVALID' });
  });

  it('take a file on a revision from the originator while it is work in progress', async () => {
    const attachments = `/api/v1/projects/${IDS.projectA1}/attachments`;
    const { id } = (await call('POST', base, controller, drawing)).json<{ id: string }>();
    const revision = await call('POST', `${base}/${id}/revisions`, controller, {
      reasonForIssue: 'First issue',
    });
    const revisionId = revision.json<{ id: string }>().id;
    const upload = (as: string) =>
      call('POST', attachments, as, {
        recordType: 'drawing_revision',
        recordId: revisionId,
        filename: 'ground-floor.pdf',
        contentType: 'application/pdf',
        sizeBytes: 2048,
      });

    const first = await upload(controller);
    expect(first.statusCode, first.body).toBe(201);
    const fileId = first.json<{ attachment: { id: string } }>().attachment.id;
    // Hidden from a company that holds no grant yet.
    expect((await upload(reviewer)).statusCode).toBe(422);

    // A newer, scanned upload: the pending one above would hold the share back.
    await stored(revisionId);
    await call(
      'POST',
      `${base}/${id}/revisions/${revisionId}/share`,
      controller,
      { recipientOrgIds: [IDS.consultant] },
      { 'if-match': '"1"' },
    );

    // The reviewer now sees the record. The row lock of the admission follows the rows a company
    // may write, so for them there is still nothing to add to.
    const byReviewer = await upload(reviewer);
    expect(byReviewer.statusCode, byReviewer.body).toBe(422);
    expect(byReviewer.json()).toMatchObject({ code: 'REFERENCE_INVALID' });
    const closed = await upload(controller);
    expect(closed.statusCode, closed.body).toBe(422);
    expect(closed.json()).toMatchObject({ code: 'ATTACHMENT_RECORD_CLOSED' });

    // The general download would hand out an original whatever its state; only the register may.
    const general = await call('GET', `${attachments}/${fileId}/download`, controller);
    expect(general.statusCode, general.body).toBe(403);
  });

  it('give the file of a revision to those who hold it, and never a superseded one', async () => {
    const { id } = (await call('POST', base, controller, drawing)).json<{ id: string }>();
    const revise = async () =>
      (
        await call('POST', `${base}/${id}/revisions`, controller, { reasonForIssue: 'Issue' })
      ).json<{ id: string }>().id;
    const at = (revisionId: string) => `${base}/${id}/revisions/${revisionId}`;
    const file = (revisionId: string, as: string) => call('GET', `${at(revisionId)}/file`, as);
    const save = (revisionId: string, as: string) =>
      call('GET', `${at(revisionId)}/file?disposition=attachment`, as);
    const issue = async (revisionId: string) => {
      await call(
        'POST',
        `${at(revisionId)}/share`,
        controller,
        { recipientOrgIds: [IDS.consultant] },
        { 'if-match': '"1"' },
      );
      await call('POST', `${at(revisionId)}/publish`, controller, undefined, {
        'if-match': '"2"',
      });
    };

    const first = await revise();
    expect((await file(first, controller)).statusCode).toBe(404);
    const fileId = await stored(first);
    const own = await file(first, controller);
    expect(own.statusCode, own.body).toBe(200);
    expect(own.json()).toMatchObject({
      filename: 'sheet.pdf',
      contentType: 'application/pdf',
      url: expect.stringContaining(`protected-${fileId}`) as string,
    });
    // Work in progress is the originator's own.
    expect((await file(first, reviewer)).statusCode).toBe(404);

    await issue(first);
    expect((await file(first, reviewer)).statusCode).toBe(200);
    // Discipline limits do not apply to opening a sheet on screen, and do apply to saving it.
    expect((await file(first, `${controller}|MEP`)).statusCode).toBe(200);
    expect((await save(first, `${controller}|MEP`)).statusCode).toBe(403);
    expect((await save(first, reviewer)).statusCode).toBe(200);
    // A revision is found only under its own drawing.
    const other = (await call('POST', base, controller, drawing)).json<{ id: string }>().id;
    const wrong = await call('GET', `${base}/${other}/revisions/${first}/file`, controller);
    expect(wrong.statusCode).toBe(404);

    const second = await revise();
    await stored(second);
    await issue(second);

    expect((await file(second, reviewer)).statusCode).toBe(200);
    expect((await file(first, reviewer)).statusCode).toBe(404);
    expect((await file(first, controller)).statusCode).toBe(404);
  });

  it('let a role without the download right open a sheet and not save it', async () => {
    const { id } = (await call('POST', base, controller, drawing)).json<{ id: string }>();
    const revision = (
      await call('POST', `${base}/${id}/revisions`, controller, { reasonForIssue: 'Issue' })
    ).json<{ id: string }>().id;
    await stored(revision);
    const file = `${base}/${id}/revisions/${revision}/file`;
    const foreman = `foreman|${IDS.contractor}`;
    const linksSaved = async () =>
      (
        await fixture.postgres.adminPool.query<{ total: number }>(
          `select count(*)::int as total from audit_event
           where action = 'drawing.file_save_link_issued' and record_id = $1`,
          [revision],
        )
      ).rows[0]?.total;

    const opened = await call('GET', file, foreman);
    expect(opened.statusCode, opened.body).toBe(200);
    expect((await call('GET', `${file}?disposition=inline`, foreman)).statusCode).toBe(200);
    const refused = await call('GET', `${file}?disposition=attachment`, foreman);
    expect(refused.statusCode, refused.body).toBe(403);
    expect((await call('GET', `${file}?disposition=print`, foreman)).statusCode).toBe(400);
    expect(await linksSaved()).toBe(0);

    expect((await call('GET', `${file}?disposition=attachment`, controller)).statusCode).toBe(200);
    expect(await linksSaved()).toBe(1);
  });

  it('refuse a role that may only look', async () => {
    // Sees the register of the whole project: the foreman, limited to an area, would not.
    const response = await call('POST', base, `permits_liaison|${IDS.contractor}`, drawing);

    expect(response.statusCode, response.body).toBe(403);
    expect(response.json()).toMatchObject({ code: 'FORBIDDEN' });
  });
});

/** A drawing published for construction is passed on by a transmittal (design 02 §2.8). */
describe('issue for construction', () => {
  const designer = `consultant_document_controller|${IDS.consultant}`;
  const participantOf = async (organisation: string): Promise<string> => {
    const { rows } = await fixture.postgres.adminPool.query<{ id: string }>(
      `select id from participants where project_id = $1 and organisation_id = $2`,
      [IDS.projectA1, organisation],
    );
    return rows[0]?.id ?? '';
  };

  /** A design drawing of the consultant, published; returns whom the transmittals went to. */
  const published = async (statusCode: string | undefined): Promise<unknown[]> => {
    const made = await call('POST', base, designer, {
      titleEn: 'Columns',
      disciplineCode: 'STR',
      drawingType: 'detailed_design',
    });
    expect(made.statusCode, made.body).toBe(201);
    const { id } = made.json<{ id: string }>();
    const revision = await call('POST', `${base}/${id}/revisions`, designer, {
      reasonForIssue: 'For the site',
      ...(statusCode === undefined ? {} : { statusCode }),
    });
    expect(revision.statusCode, revision.body).toBe(201);
    const revisionId = revision.json<{ id: string }>().id;
    await storeDrawingFile(fixture.postgres.adminPool, {
      tenantId: IDS.tenantA,
      projectId: IDS.projectA1,
      userId: IDS.user,
      orgId: IDS.consultant,
      revisionId,
    });
    const at = `${base}/${id}/revisions/${revisionId}`;
    const shared = await call(
      'POST',
      `${at}/share`,
      designer,
      { recipientOrgIds: [IDS.contractor] },
      { 'if-match': '"1"' },
    );
    expect(shared.statusCode, shared.body).toBe(200);
    const result = await call('POST', `${at}/publish`, designer, undefined, { 'if-match': '"2"' });
    expect(result.statusCode, result.body).toBe(200);
    const { rows } = await fixture.postgres.adminPool.query(
      `select t.purpose, t.trigger, t.recipient_org_id as to, i.revision_ref as revision
         from transmittals t join transmittal_items i on i.transmittal_id = t.id
        where t.drawing_revision_id = $1 order by 3`,
      [revisionId],
    );
    return rows as unknown[];
  };
  const transmittal = (to: string) => ({
    purpose: 'for_construction',
    trigger: 'issue_for_construction',
    to,
    revision: 'P01',
  });

  /** The consultant's own list, as its company would have made it. */
  const list = async (disciplines: string[], to: string) => {
    const id = randomUUID();
    const scope = [IDS.tenantA, IDS.projectA1, IDS.consultant];
    await fixture.postgres.adminPool.query(
      `insert into distribution_lists (tenant_id, project_id, owner_org_id, id, name, doc_types,
         disciplines, purpose_default, created_by, updated_by)
       values ($1, $2, $3, $4, 'Site', '{}', $5, 'for_construction', $6, $6)`,
      [...scope, id, disciplines, IDS.user],
    );
    await fixture.postgres.adminPool.query(
      `insert into distribution_list_members (tenant_id, project_id, owner_org_id, list_id,
         participant_id, kind) values ($1, $2, $3, $4, $5, 'to')`,
      [...scope, id, await participantOf(to)],
    );
    return id;
  };

  it('sends nothing for another status', async () => {
    expect(await published(undefined)).toEqual([]);
    expect(await published('S4')).toEqual([]);
  });

  it('goes to the main contractor when the publisher has no list for it', async () => {
    await list(['MEP'], IDS.client);

    expect(await published('IFC')).toEqual([transmittal(IDS.contractor)]);
  });

  it('goes to the companies of the publisher’s lists for the discipline', async () => {
    await list(['STR'], IDS.client);
    const retired = await list([], IDS.contractor);
    await fixture.postgres.adminPool.query(
      `update distribution_lists set retired_at = now() where id = $1`,
      [retired],
    );

    expect(await published('IFC')).toEqual([transmittal(IDS.client)]);
  });
});
