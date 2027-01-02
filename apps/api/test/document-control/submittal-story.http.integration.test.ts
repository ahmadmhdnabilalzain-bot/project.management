/**
 * The demo story end to end: a signed-in engineer sends material for review, the contractor checks
 * it, the consultant sends it back with a code and a comment. Real application, real sessions, the
 * real decision route; only the identity provider and the uploaded bytes are stand-ins.
 */
import { createHash, randomUUID } from 'node:crypto';
import {
  documentRenderAgainRequestedV1,
  documentRenderRequestedV1,
  type SubmittalDetail,
} from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SUBMITTAL_CHAIN_WITHOUT_SIGNATURE } from '../../src/modules/document-control/submittals/domain/review-chain.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { documentRenderConsumer } from '../../src/platform/documents/jobs/document-render.consumer.js';
import { InMemoryDocumentRenderer } from '../../src/platform/documents/renderer/index.js';
import { renderAgainConsumer } from '../../src/platform/documents/jobs/render-again.js';
import { systemClock } from '../../src/platform/events/clock.js';
import type { ConsumerDefinition } from '../../src/platform/events/consumers/define-consumer.js';
import { Outbox } from '../../src/platform/events/outbox.js';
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

const OTHER_CONTRACTOR = 'e8e8e8e8-e8e8-4e8e-8e8e-e8e8e8e8e8e8';

const PEOPLE = {
  engineer: { org: IDS.contractor, role: 'site_engineer' },
  checker: { org: IDS.contractor, role: 'contractor_document_controller' },
  resident: { org: IDS.consultant, role: 'resident_engineer' },
  /** A company of the project that holds no grant on the submittal. */
  developer: { org: IDS.client, role: 'developer_representative' },
  /** Another contractor on the project: it has no part in this submittal and reads none. */
  rival: { org: OTHER_CONTRACTOR, role: 'contractor_document_controller' },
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

/**
 * The consultant has a review stamp and the resident may draw it. The chain here asks no signature,
 * so no document of these sessions may carry it.
 */
async function registeredStampOf(userId: string): Promise<void> {
  const stampId = randomUUID();
  const owner = [IDS.tenantA, IDS.consultant];
  await run(
    `insert into org_stamp (id, tenant_id, owner_org_id, purpose, name, status, created_by)
     values ($1, $2, $3, 'review', 'Review stamp', 'active', gen_random_uuid())`,
    [stampId, ...owner],
  );
  await run(
    `insert into org_stamp_version (tenant_id, owner_org_id, stamp_id, version_no, image,
       image_sha256, text_en, text_ar, created_by)
     values ($1, $2, $3, 1, '\\x89504e47', $4, 'Consultant', 'استشاري', gen_random_uuid())`,
    [...owner, stampId, 'ab'.repeat(32)],
  );
  await run(
    `insert into org_stamp_signatory (tenant_id, owner_org_id, stamp_id, user_id, role_label,
       authorised_by)
     values ($1, $2, $3, $4, 'Resident engineer', gen_random_uuid())`,
    [...owner, stampId, userId],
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
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, 'Rival Contracting', '{enabling_contractor}')`,
    [OTHER_CONTRACTOR, IDS.tenantA],
  );
  await run(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, status,
       access_mode)
     values ($1, $2, $3, 'enabling_contractor', 'active', 'user')`,
    [IDS.tenantA, IDS.projectA1, OTHER_CONTRACTOR],
  );
  await fixture.asParty(IDS.contractor, (tx) =>
    new TemplateRepository().publish(tx, {
      tenantId: IDS.tenantA,
      templateKey: '02.submittal_review',
      // The tenant's own chain without a signature: these sessions are about the record's life,
      // and signing has its own story (`signature-decision-session`).
      definition: SUBMITTAL_CHAIN_WITHOUT_SIGNATURE,
      publishedBy: randomUUID(),
    }),
  );
  app = await startAuthApp({}, undefined, fixture.database);
  for (const name of Object.keys(PEOPLE) as Person[]) {
    await seat(name);
    const browser = new Browser(app);
    await browser.signIn(name);
    browsers.set(name, browser);
  }
  await registeredStampOf(users.get('resident') ?? '');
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

/** Delivers one event to a consumer, as the relay would. */
async function deliver(
  consumer: ConsumerDefinition,
  event: {
    readonly eventType: string;
    readonly aggregateId: string;
    readonly payload: { readonly job_id: string; readonly org_id: string };
  },
): Promise<void> {
  const keys = new InMemoryEventKeys();
  keys.rotateTo('k1');
  const envelope = await signEnvelope(
    {
      ...event,
      eventId: randomUUID(),
      consumer: consumer.name,
      tenantId: IDS.tenantA,
      projectId: IDS.projectA1,
      aggregateType: 'document_job',
      aggregateVersion: 1,
      occurredAt: new Date().toISOString(),
      correlationId: 'req-story',
      causationId: null,
      traceparent: null,
      tracestate: null,
      actor: { type: 'organisation', id: event.payload.org_id },
      rulePackVersion: null,
    },
    keys,
  );
  const quiet = () => undefined;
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
  for (const job of rows as { id: string; requested_org_id: string }[]) {
    await deliver(consumer, {
      eventType: documentRenderRequestedV1.type,
      aggregateId: job.id,
      payload: { job_id: job.id, org_id: job.requested_org_id },
    });
  }
}

/** Runs the consumer that puts jobs back, on the events the route emitted. */
async function askedAgain(): Promise<void> {
  const { rows } = await run(
    `select aggregate_id, payload from outbox_event
      where event_type = 'document.render_again_requested.v1' order by seq`,
    [],
  );
  const events = rows as {
    aggregate_id: string;
    payload: { job_id: string; org_id: string };
  }[];
  if (events.length === 0) throw new Error('Nothing was asked for again.');
  for (const event of events) {
    await deliver(renderAgainConsumer(new Outbox()), {
      eventType: documentRenderAgainRequestedV1.type,
      aggregateId: event.aggregate_id,
      payload: event.payload,
    });
  }
}

/** A failed or late document is asked for again by someone who may read the result, and nobody else. */
async function documentsThatFailedAreAskedForAgain(id: string, stepId: string) {
  const ask = (who: Person) =>
    call(who, 'POST', `/submittals/${id}/steps/${stepId}/documents/ask-again`);
  const sheetOf = async () => (await read('engineer', id)).reviewSheets[0];
  const asked = async (who: Person) => {
    const response = await ask(who);
    expect(response.statusCode, response.body).toBe(202);
    return response.json<{ asked: number }>().asked;
  };
  // Just asked for: it is neither failed nor late, so there is nothing to do.
  expect(await asked('engineer')).toBe(0);
  // The developer reads the answer of an ended round, so may ask for its documents too (L-083).
  expect(await asked('developer')).toBe(0);

  await run(
    `update grt_document_render_jobs set status = 'failed', failure_code = 'DOCGEN_FAILED'
      where status = 'queued'`,
    [],
  );
  expect((await ask('rival')).statusCode).toBe(404);
  // The sheet and the stamped file.
  expect(await asked('engineer')).toBe(2);
  await askedAgain();
  expect(await sheetOf()).toMatchObject({ state: 'preparing' });
  expect(await sheetOf()).not.toHaveProperty('isLate');

  // A job nobody takes says that it is late, and may be asked for again until the limit.
  await run(
    `update grt_document_render_jobs set requested_at = now() - interval '6 minutes'
      where status = 'queued'`,
    [],
  );
  expect(await sheetOf()).toMatchObject({ state: 'preparing', isLate: true });
  // Each company has its own limit: the reader that has used up its own leaves the contractor's.
  const usedUp = (who: Person) =>
    run(
      `update grt_document_render_jobs set asks_by_org = jsonb_build_object($1::text, 5)
        where status = 'queued'`,
      [PEOPLE[who].org],
    );
  await usedUp('developer');
  expect((await ask('developer')).statusCode).toBe(422);
  expect(await asked('engineer')).toBe(2);
  await usedUp('engineer');
  expect((await ask('engineer')).statusCode).toBe(422);
  await run(`update grt_document_render_jobs set asks_by_org = '{}' where status = 'queued'`, []);
  const audited = await run(
    `select count(*)::int as n from audit_event where action = 'submittal.documents_asked_again'`,
    [],
  );
  expect(audited.rows).toEqual([{ n: 2 }]);
}

async function theDocumentsAreMadeAndReachTheContractor(id: string) {
  const preparing = await read('engineer', id);
  for (const list of [preparing.reviewSheets, preparing.stampedFiles]) {
    expect(list).toEqual([expect.objectContaining({ state: 'preparing', file: null })]);
  }
  await documentsThatFailedAreAskedForAgain(id, preparing.reviewSheets[0]?.stepId ?? '');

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
  // Without a signature the company's registered seal is not drawn, whoever decided.
  expect(stamp?.indexHtml).not.toContain('seal.png');
  // No claim of a signature, and nothing about going ahead with a returned record.
  expect(stamp?.indexHtml).toContain('Not an electronic signature');
  expect(stamp?.indexHtml).not.toContain('Signed electronically');
  expect(stamp?.indexHtml).toContain('Work and ordering must not proceed.');
  // The role of the reviewer's seat, and the date the record keeps, on both documents.
  const sheetPage = renderer.requests.find((r) => r.bundle.template.id === 'review-sheet')?.bundle
    .indexHtml;
  const again = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(`${back.resubmissionDueOn ?? ''}T00:00:00Z`),
  );
  for (const page of [stamp?.indexHtml, sheetPage]) {
    expect(page).toContain('Resident engineer');
    expect(page).not.toContain('Consultant reviewer');
    expect(page).toContain('Send again by');
    expect(page).toContain(again);
  }
  for (const label of ['Received for review', 'Review due', 'Answered']) {
    expect(sheetPage).toContain(label);
  }

  const ids = [sheet?.file?.attachmentId, stamped?.file?.attachmentId] as string[];
  const download = (who: Person, fileId: string) =>
    call(who, 'GET', `/attachments/${fileId}/download`);
  for (const fileId of ids) {
    for (const who of ['engineer', 'checker', 'resident'] as const) {
      expect((await download(who, fileId)).statusCode, who).toBe(200);
    }
    // The developer reads the answer once the round has ended (L-083).
    expect((await download('developer', fileId)).statusCode).toBe(200);
    // Neither is a file of the draft: nothing lists it as one.
    expect(back.files.map((file) => file.attachmentId)).not.toContain(fileId);
  }
  expect((await call('developer', 'GET', `/submittals/${id}`)).statusCode).toBe(200);

  // While another approval is open the result, and so both documents, are the reviewer's alone.
  await run(`update submittal_revisions set state = 'in_review' where submittal_id = $1`, [id]);
  const open = await read('engineer', id);
  expect([open.reviewSheets, open.stampedFiles]).toEqual([[], []]);
  const reviewers = await read('resident', id);
  expect([reviewers.reviewSheets.length, reviewers.stampedFiles.length]).toEqual([1, 1]);
  for (const fileId of ids) {
    expect((await download('engineer', fileId)).statusCode).toBe(404);
    expect((await download('developer', fileId)).statusCode).toBe(404);
    expect((await call('engineer', 'GET', `/attachments/${fileId}`)).statusCode).toBe(404);
    expect((await download('resident', fileId)).statusCode).toBe(200);
  }
  // Nor can a company that is told nothing of the documents ask for them.
  const [hidden] = reviewers.reviewSheets;
  const ask = `/submittals/${id}/steps/${hidden?.stepId ?? ''}/documents/ask-again`;
  expect((await call('engineer', 'POST', ask)).statusCode).toBe(404);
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

  async function sentForReview(titleEn: string): Promise<{ id: string }> {
    const created = await call('engineer', 'POST', '/submittals', {
      body: {
        kind: 'mas',
        titleEn,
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
    return { id };
  }

  it('numbers a submittal with them', async () => {
    await store('SUB');

    const { id } = await sentForReview('Ceiling tile');

    expect((await read('engineer', id)).ref).toContain(`-${await shortCode()}-ARC-MAS-`);
  });

  it('reports a decision on a number as long as a pattern makes, on its sheet', async () => {
    const { rowVersion } = (await call('checker', 'GET', '/numbering-schemes/SUB')).json<{
      rowVersion: number;
    }>();
    const stored = await call('checker', 'PUT', '/numbering-schemes/SUB', {
      body: {
        pattern: 'REGISTER/OF/MATERIAL/SUBMITTALS/{PROJ}-{ORG}-{DISC}-{SEQ:8}',
        reason: 'numbering procedure',
      },
      version: rowVersion,
    });
    expect(stored.statusCode, stored.body).toBe(200);
    const { id } = await sentForReview('Cladding panel');
    expect((await read('engineer', id)).ref?.length).toBeGreaterThan(40);

    await decide('checker', id, { outcome: 'approved' });
    await decide('resident', id, { outcome: 'revise_and_resubmit', comment: COMMENT });
    await renderAsked();

    expect((await read('engineer', id)).reviewSheets).toMatchObject([{ state: 'ready' }]);
  });
});
