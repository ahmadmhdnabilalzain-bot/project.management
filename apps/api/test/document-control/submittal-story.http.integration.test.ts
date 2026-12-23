/**
 * The demo story end to end: a signed-in engineer sends material for review, the contractor checks
 * it, the consultant sends it back with a code and a comment. Real application, real sessions, the
 * real decision route; only the identity provider and the uploaded bytes are stand-ins.
 */
import { createHash, randomUUID } from 'node:crypto';
import { documentRenderRequestedV1, type SubmittalDetail } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_SUBMITTAL_CHAIN } from '../../src/modules/document-control/submittals/domain/review-chain.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { documentRenderConsumer } from '../../src/platform/documents/jobs/document-render.consumer.js';
import { InMemoryDocumentRenderer } from '../../src/platform/documents/renderer/index.js';
import { systemClock } from '../../src/platform/events/clock.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { signEnvelope } from '../../src/platform/events/envelope.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { InMemoryObjectStorage } from '../../src/platform/storage/index.js';
import { TemplateRepository } from '../../src/modules/platform/workflow/index.js';
import { SERIES_TOKENS } from '../../src/platform/numbering/series-tokens.js';
import { IDS, startGrantsFixture, type GrantsFixture } from '../grants/grants-fixture.js';
import {
  Browser,
  closeAuthApps,
  ISSUER,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from '../support/auth-session-harness.js';
import { makeCopy } from '../support/made-copies.js';

const PEOPLE = {
  engineer: { org: IDS.contractor, role: 'site_engineer' },
  checker: { org: IDS.contractor, role: 'contractor_document_controller' },
  resident: { org: IDS.consultant, role: 'resident_engineer' },
  /** A company of the project that holds no grant on the submittal. */
  developer: { org: IDS.client, role: 'developer_representative' },
} as const;
type Person = keyof typeof PEOPLE;

const BASE = `/api/v1/projects/${IDS.projectA1}`;
const COMMENT = 'Add the slip resistance test report and resubmit.';
const FILE_BYTES = 2048;

let fixture: GrantsFixture;
let app: StartedAuthApp;
const users = new Map<Person, string>();
const browsers = new Map<Person, Browser>();

const run = (text: string, values: unknown[]) => fixture.postgres.adminPool.query(text, values);

/** A person of a company already on the project, with a sign-in and one role. */
async function seat(name: Person): Promise<void> {
  const { org, role } = PEOPLE[name];
  const [identity, userId, memberId] = [randomUUID(), randomUUID(), randomUUID()];
  users.set(name, userId);
  await run(`insert into identity (identity_id, issuer, subject) values ($1, $2, $3)`, [
    identity,
    ISSUER,
    name,
  ]);
  await run(
    `insert into users (id, tenant_id, identity_id, display_name) values ($1, $2, $3, $4)`,
    [userId, IDS.tenantA, identity, name],
  );
  await run(`insert into identity_tenant (identity_id, tenant_id) values ($1, $2)`, [
    identity,
    IDS.tenantA,
  ]);
  await run(
    `insert into memberships (tenant_id, user_id, organisation_id, status)
     values ($1, $2, $3, 'active')`,
    [IDS.tenantA, userId, org],
  );
  await run(
    `insert into project_members (id, tenant_id, project_id, user_id, participant_id)
     select $1, tenant_id, project_id, $2, id from participants
      where project_id = $3 and organisation_id = $4`,
    [memberId, userId, IDS.projectA1, org],
  );
  await run(
    // An engineer's rights reach the disciplines and places named on the seat; none means none.
    `insert into project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
     values ($1, $2, $3, '{"disciplines": "all", "locations": "all"}')`,
    [IDS.tenantA, memberId, role],
  );
}

beforeAll(async () => {
  fixture = await startGrantsFixture({ poolMax: 4 });
  // Submittals are construction work: the stage gate keeps them closed before the project is there.
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'On site', 'contract',
       gen_random_uuid())`,
    [IDS.tenantA, IDS.projectA1],
  );
  await fixture.asParty(IDS.contractor, (tx) =>
    new TemplateRepository().publish(tx, {
      tenantId: IDS.tenantA,
      templateKey: '02.submittal_review',
      definition: DEFAULT_SUBMITTAL_CHAIN,
      publishedBy: null,
    }),
  );
  app = await startAuthApp({}, undefined, fixture.database);
  for (const name of Object.keys(PEOPLE) as Person[]) {
    await seat(name);
    const browser = new Browser(app);
    await browser.signIn(name);
    browsers.set(name, browser);
  }
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

function call(
  who: Person,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  options: { body?: object; version?: number } = {},
) {
  const browser = browsers.get(who);
  if (browser === undefined) throw new Error(`${who} is not signed in`);
  const headers = {
    'x-pm-csrf': '1',
    origin: ORIGIN,
    // A key is a quoted string (conventions section 4).
    ...(method === 'POST' ? { 'idempotency-key': `"${randomUUID()}"` } : {}),
    ...(options.version === undefined ? {} : { 'if-match': `"${String(options.version)}"` }),
  };
  return browser.request(
    method,
    `${BASE}${path}`,
    method === 'GET' ? {} : headers,
    undefined,
    options.body,
  );
}

async function read(who: Person, id: string): Promise<SubmittalDetail> {
  const response = await call(who, 'GET', `/submittals/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<SubmittalDetail>();
}

/** What an upload and a clean scan leave behind, by the engineer. */
async function uploaded(revisionId: string): Promise<string> {
  const id = randomUUID();
  await run(
    `insert into grt_attachments (id, tenant_id, project_id, record_type, record_id,
       uploaded_org_id, uploaded_by, original_filename, declared_content_type, size_bytes,
       storage_key)
     values ($1, $2, $3, 'submittal_revision', $4, $5, $6, 'a.pdf', 'application/pdf', $7, $8)`,
    [
      id,
      IDS.tenantA,
      IDS.projectA1,
      revisionId,
      IDS.contractor,
      users.get('engineer'),
      FILE_BYTES,
      `test/protected-${id}`,
    ],
  );
  await run(`update grt_attachments set status = 'quarantined', sha256 = $2 where id = $1`, [
    id,
    'a'.repeat(64),
  ]);
  await run(`update grt_attachments set status = 'clean' where id = $1`, [id]);
  await makeCopy(fixture, {
    attachmentId: id,
    revisionId,
    userId: users.get('engineer') ?? '',
    copySha256: sha256(COPY),
  });
  return id;
}

async function decide(who: Person, id: string, body: object) {
  const open = (await read(who, id)).reviewSteps.find((step) => step.status === 'open');
  if (open === undefined) throw new Error('No open step to decide.');
  const response = await call(who, 'POST', `/workflow/steps/${open.stepId}/decisions`, {
    body,
    version: open.rowVersion,
  });
  expect(response.statusCode, response.body).toBe(200);
}

describe('a material submittal, from draft to sent back', () => {
  it('goes through the contractor to the consultant and returns with code C', async () => {
    const created = await call('engineer', 'POST', '/submittals', {
      body: {
        kind: 'mas',
        titleEn: 'Lobby floor stone',
        disciplineCode: 'ARC',
        specSection: '09 30 00',
        countryOfOrigin: 'AE',
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const { id, revisionId } = created.json<SubmittalDetail>();

    for (const role of ['datasheet', 'compliance_statement']) {
      const { rowVersion } = await read('engineer', id);
      const named = await call(
        'engineer',
        'PUT',
        `/submittals/${id}/files/${await uploaded(revisionId)}`,
        { body: { role }, version: rowVersion },
      );
      expect(named.statusCode, named.body).toBe(200);
    }
    const sent = await call('engineer', 'POST', `/submittals/${id}/submit`, {
      version: (await read('engineer', id)).rowVersion,
    });
    expect(sent.statusCode, sent.body).toBe(200);
    expect((await call('resident', 'GET', `/submittals/${id}`)).statusCode).toBe(404);

    await decide('checker', id, { outcome: 'approved' });
    expect(
      (await read('resident', id)).reviewSteps.at(-1)?.choices.map((c) => c.outcomeCode),
    ).toEqual(['A', 'B', 'C', 'D']);
    expect((await read('engineer', id)).state).toBe('in_review');

    await decide('resident', id, { outcome: 'revise_and_resubmit', comment: COMMENT });

    const back = await read('engineer', id);
    expect(back).toMatchObject({ state: 'returned', outcomeCode: 'C', workMayProceed: false });
    expect(back.reviewSteps.at(-1)).toMatchObject({
      organisationId: IDS.consultant,
      outcomeCode: 'C',
      comment: COMMENT,
    });

    await theDocumentsAreMadeAndReachTheContractor(id);
  });
});

/** The bytes of a canonical copy, which the worker reads before it draws on them. */
const COPY = new TextEncoder().encode('%PDF canonical copy of the data sheet');
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
/** What each job asked the renderer to draw. */
const renderer = new InMemoryDocumentRenderer();
const storage = new InMemoryObjectStorage();

/** The worker's turn: the jobs the decision asked for, each delivered as the relay would. */
async function renderAsked(): Promise<void> {
  const copies = await run(
    `select storage_key from grt_attachments
      where id in (select result_attachment_id from grt_document_jobs)`,
    [],
  );
  for (const { storage_key: key } of copies.rows as { storage_key: string }[]) {
    storage.simulateUpload(key, COPY, 'application/pdf');
  }
  const { rows } = await run(
    `select id, requested_org_id from grt_document_render_jobs where status = 'queued'`,
    [],
  );
  const keys = new InMemoryEventKeys();
  keys.rotateTo('k1');
  const consumer = documentRenderConsumer({
    renderer,
    storage,
    // The real compositor and renderer draw together in `document-render.consumer`.
    compositor: {
      pageFrames: () => Promise.resolve([{ width: 2384, height: 1684 }]),
      compose: ({ canonical }) => Promise.resolve(new Uint8Array([...canonical, 1])),
    },
    maxSourceBytes: 1024,
    audit: new AuditWriter(),
  });
  const quiet = () => undefined;
  for (const job of rows as { id: string; requested_org_id: string }[]) {
    const envelope = await signEnvelope(
      {
        eventId: randomUUID(),
        eventType: documentRenderRequestedV1.type,
        consumer: consumer.name,
        tenantId: IDS.tenantA,
        projectId: IDS.projectA1,
        aggregateType: 'document_job',
        aggregateId: job.id,
        aggregateVersion: 1,
        occurredAt: new Date().toISOString(),
        correlationId: 'req-story',
        causationId: null,
        traceparent: null,
        tracestate: null,
        actor: { type: 'organisation', id: job.requested_org_id },
        rulePackVersion: null,
        payload: { job_id: job.id, org_id: job.requested_org_id },
      },
      keys,
    );
    await runConsumerDelivery(
      {
        database: fixture.database,
        keys,
        clock: systemClock,
        logger: { info: quiet, warn: quiet, error: quiet },
      },
      consumer,
      envelope,
    );
  }
}

async function theDocumentsAreMadeAndReachTheContractor(id: string) {
  const preparing = await read('engineer', id);
  for (const list of [preparing.reviewSheets, preparing.stampedFiles]) {
    expect(list).toEqual([expect.objectContaining({ state: 'preparing', file: null })]);
  }

  await renderAsked();

  const back = await read('engineer', id);
  const [sheet] = back.reviewSheets;
  const [stamped] = back.stampedFiles;
  expect(sheet).toMatchObject({ state: 'ready', organisationId: IDS.consultant, revisionNo: 1 });
  expect(stamped).toMatchObject({
    state: 'ready',
    organisationId: IDS.consultant,
    // The data sheet of the material, not the compliance statement.
    sourceAttachmentId: back.files.find((file) => file.role === 'datasheet')?.attachmentId,
    file: { filename: 'copy (reviewed).pdf' },
  });
  const stamp = renderer.requests.find((r) => r.bundle.template.id === 'review-stamp')?.bundle;
  expect(stamp?.textFields).toMatchObject({
    'data.outcome': 'revise_and_resubmit',
    'data.reference': back.ref,
    'data.revision': '1',
    'data.sourceSha256': sha256(COPY),
  });
  // No claim of a signature, and nothing about going ahead with a returned record.
  expect(stamp?.indexHtml).toContain('Not an electronic signature');
  expect(stamp?.indexHtml).toContain('Work and ordering must not proceed.');

  const ids = [sheet?.file?.attachmentId, stamped?.file?.attachmentId] as string[];
  const download = (who: Person, fileId: string) =>
    call(who, 'GET', `/attachments/${fileId}/download`);
  for (const fileId of ids) {
    for (const who of ['engineer', 'checker', 'resident'] as const) {
      expect((await download(who, fileId)).statusCode, who).toBe(200);
    }
    expect((await download('developer', fileId)).statusCode).toBe(404);
    // Neither is a file of the draft: nothing lists it as one.
    expect(back.files.map((file) => file.attachmentId)).not.toContain(fileId);
  }
  expect((await call('developer', 'GET', `/submittals/${id}`)).statusCode).toBe(404);

  // While another approval is open the result, and so both documents, are the reviewer's alone.
  await run(`update submittal_revisions set state = 'in_review' where submittal_id = $1`, [id]);
  const open = await read('engineer', id);
  expect([open.reviewSheets, open.stampedFiles]).toEqual([[], []]);
  const reviewers = await read('resident', id);
  expect([reviewers.reviewSheets.length, reviewers.stampedFiles.length]).toEqual([1, 1]);
  for (const fileId of ids) {
    expect((await download('engineer', fileId)).statusCode).toBe(404);
    expect((await call('engineer', 'GET', `/attachments/${fileId}`)).statusCode).toBe(404);
    expect((await download('resident', fileId)).statusCode).toBe(200);
  }
}

describe('a draft in a real session', () => {
  it('is edited, gets and loses a file, and shows in its company register alone', async () => {
    const created = await call('engineer', 'POST', '/submittals', {
      body: { kind: 'mas', titleEn: 'Skirting' },
    });
    const { id, revisionId, rowVersion } = created.json<SubmittalDetail>();
    const listed = async (who: Person) => {
      const response = await call(who, 'GET', '/submittals');
      expect(response.statusCode, response.body).toBe(200);
      return response.json<{ data: { id: string }[] }>().data.map((row) => row.id);
    };

    const edited = await call('engineer', 'PATCH', `/submittals/${id}`, {
      body: { titleEn: 'Stone skirting' },
      version: rowVersion,
    });
    expect(edited.statusCode, edited.body).toBe(200);
    const file = await uploaded(revisionId);
    const named = await call('engineer', 'PUT', `/submittals/${id}/files/${file}`, {
      body: { role: 'datasheet' },
      version: edited.json<SubmittalDetail>().rowVersion,
    });
    expect(named.statusCode, named.body).toBe(200);
    const removed = await call('engineer', 'DELETE', `/submittals/${id}/files/${file}`, {
      version: named.json<SubmittalDetail>().rowVersion,
    });
    expect(removed.statusCode, removed.body).toBe(200);
    expect(removed.json<SubmittalDetail>().files).toEqual([]);

    expect(await listed('engineer')).toContain(id);
    expect(await listed('resident')).not.toContain(id);
  });
});

/**
 * The contract between `SERIES_TOKENS` and the callers: a pattern that prints every listed code is
 * accepted, so creating a record through its route must work.
 */
describe('a pattern that prints every code its series lists', () => {
  async function store(series: string): Promise<void> {
    const codes = (SERIES_TOKENS[series] ?? []).map((token) => `-{${token}}`).join('');
    const { rowVersion } = (await call('checker', 'GET', `/numbering-schemes/${series}`)).json<{
      rowVersion: number;
    }>();
    const stored = await call('checker', 'PUT', `/numbering-schemes/${series}`, {
      body: { pattern: `${series}-{PROJ}${codes}-{SEQ:4}`, reason: 'numbering procedure' },
      version: rowVersion,
    });
    expect(stored.statusCode, stored.body).toBe(200);
  }

  const shortCode = async (): Promise<string> => {
    const found = await run(
      `select short_code from participants where project_id = $1 and organisation_id = $2`,
      [IDS.projectA1, IDS.contractor],
    );
    return (found.rows[0] as { short_code: string }).short_code;
  };

  const drawing = (disciplineCode: string) =>
    call('checker', 'POST', '/drawings', {
      body: { titleEn: 'Plan', disciplineCode, drawingType: 'shop_drawing' },
    });

  it('covers every series that lists a code', () => {
    const listing = Object.entries(SERIES_TOKENS).filter(([, codes]) => codes.length > 0);
    expect(listing.map(([series]) => series).sort()).toEqual(['DWG', 'SUB']);
  });

  it('numbers a drawing with them, and refuses a discipline that cannot be printed', async () => {
    await store('DWG');

    const created = await drawing('ARC');
    expect(created.statusCode, created.body).toBe(201);
    expect(created.json<{ ref: string }>().ref).toContain(`-${await shortCode()}-`);
    expect(created.json<{ ref: string }>().ref).toContain('-ARC-SD-');

    const refused = await drawing('AR-C');
    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json()).toMatchObject({ code: 'NUMBERING_VALUE_MISSING' });
    expect(refused.body).toContain('{DISC}');
  });

  it('numbers a submittal with them', async () => {
    await store('SUB');
    const created = await call('engineer', 'POST', '/submittals', {
      body: {
        kind: 'mas',
        titleEn: 'Ceiling tile',
        disciplineCode: 'ARC',
        specSection: '09 50 00',
        countryOfOrigin: 'AE',
      },
    });
    const { id, revisionId } = created.json<SubmittalDetail>();
    for (const role of ['datasheet', 'compliance_statement']) {
      const { rowVersion } = await read('engineer', id);
      await call('engineer', 'PUT', `/submittals/${id}/files/${await uploaded(revisionId)}`, {
        body: { role },
        version: rowVersion,
      });
    }

    const sent = await call('engineer', 'POST', `/submittals/${id}/submit`, {
      version: (await read('engineer', id)).rowVersion,
    });

    expect(sent.statusCode, sent.body).toBe(200);
    expect((await read('engineer', id)).ref).toContain(`-${await shortCode()}-ARC-MAS-`);
  });
});
