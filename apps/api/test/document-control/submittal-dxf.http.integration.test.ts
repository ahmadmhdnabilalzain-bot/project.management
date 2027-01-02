/**
 * A shop drawing sent for review as a DXF, with real sessions: the PDF made from it stands for it,
 * once the company that uploaded it has compared the two. Only the identity provider, the stored
 * bytes and the converter are stand-ins.
 */
import { createHash, randomUUID } from 'node:crypto';
import { documentDrawingConversionRequestedV1, type SubmittalDetail } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { signableSubmittal } from '../../src/modules/document-control/submittals/submittal-signable.js';
import { CadError } from '../../src/platform/documents/cad/dxf-converter.js';
import { dxfConversionConsumer } from '../../src/platform/documents/jobs/dxf-conversion.consumer.js';
import { requestDrawingConversion } from '../../src/platform/documents/jobs/request-drawing-conversion.js';
import { systemClock } from '../../src/platform/events/clock.js';
import { runConsumerDelivery } from '../../src/platform/events/consumers/run-consumer.js';
import { signEnvelope } from '../../src/platform/events/envelope.js';
import { Outbox } from '../../src/platform/events/outbox.js';
import { InMemoryEventKeys } from '../../src/platform/events/testing/in-memory-key-port.js';
import { InMemoryObjectStorage } from '../../src/platform/storage/index.js';
import { IDS } from '../grants/grants-fixture.js';
import { createCapturingLogger } from '../support/capturing-logger.js';
import {
  addFile,
  call,
  command,
  create,
  decided,
  fixture,
  read,
  run,
  startStory,
  stopStory,
  userOf,
  type Person,
} from './submittal-story.fixture.js';

const SOURCE = new TextEncoder().encode('0\nSECTION');
const HASH = createHash('sha256').update(SOURCE).digest('hex');
const storage = new InMemoryObjectStorage();
let trade: string;

/** A scanned DXF on the revision, as the scan leaves it. */
async function storedDxf(revisionId: string): Promise<string> {
  const id = randomUUID();
  const key = `t/${IDS.tenantA}/${IDS.projectA1}/stored/protected-${id}`;
  await run(
    `insert into grt_attachments (id, tenant_id, project_id, record_type, record_id,
       uploaded_org_id, uploaded_by, original_filename, declared_content_type, size_bytes,
       storage_key)
     values ($1, $2, $3, 'submittal_revision', $4, $5, $6, 'S-101.dxf', 'image/vnd.dxf', 9, $7)`,
    [id, IDS.tenantA, IDS.projectA1, revisionId, IDS.contractor, userOf('engineer'), key],
  );
  await run(`update grt_attachments set status = 'quarantined', sha256 = $2 where id = $1`, [
    id,
    HASH,
  ]);
  await run(`update grt_attachments set status = 'clean' where id = $1`, [id]);
  await storage.put({ key, contentType: 'image/vnd.dxf', body: SOURCE });
  return id;
}

const jobs = new Map<string, string>();

/** What the scan's clean verdict asks for, on an installation that has the converter. */
async function askPdf(revisionId: string, attachmentId: string): Promise<void> {
  const orgId = IDS.contractor;
  const jobId = await fixture.asParty(orgId, (tx) =>
    requestDrawingConversion(tx, new Outbox(), {
      projectId: IDS.projectA1,
      recordType: 'submittal_revision',
      recordId: revisionId,
      attachmentId,
      orgId,
      sourceSha256: HASH,
    }),
  );
  jobs.set(attachmentId, jobId);
}

/** The worker's job, as the relay delivers it. */
async function convert(attachmentId: string, failure?: 'TOO_LARGE') {
  const orgId = IDS.contractor;
  const jobId = jobs.get(attachmentId) ?? '';
  const keys = new InMemoryEventKeys();
  keys.rotateTo('k1');
  const consumer = dxfConversionConsumer({
    convert: () =>
      failure === undefined
        ? Promise.resolve({
            pdf: new TextEncoder().encode(`%PDF-1.7 ${jobId}`),
            pages: [{ name: 'Layout1', widthMm: 297, heightMm: 210, scale: 'as-drawn' as const }],
            problems: [{ kind: 'replaced-font', name: 'romans.shx', count: 1 }],
          })
        : Promise.reject(new CadError(failure)),
    storage,
    maxSourceBytes: 1024,
  });
  const envelope = await signEnvelope(
    {
      eventId: randomUUID(),
      eventType: documentDrawingConversionRequestedV1.type,
      consumer: consumer.name,
      tenantId: IDS.tenantA,
      projectId: IDS.projectA1,
      aggregateType: 'conversion_job',
      aggregateId: jobId,
      aggregateVersion: 1,
      occurredAt: new Date().toISOString(),
      correlationId: 'req-convert',
      causationId: null,
      traceparent: null,
      tracestate: null,
      actor: { type: 'organisation', id: orgId },
      rulePackVersion: null,
      payload: { job_id: jobId, attachment_id: attachmentId, org_id: orgId },
    },
    keys,
  );
  const delivered = runConsumerDelivery(
    {
      database: fixture.database,
      keys,
      clock: systemClock,
      logger: createCapturingLogger().logger,
    },
    consumer,
    envelope,
  );
  // A file that cannot be converted ends the job and dead-letters the delivery.
  if (failure === undefined) await delivered;
  else await expect(delivered).rejects.toThrow();
}

interface Draft {
  readonly id: string;
  readonly revisionId: string;
  readonly dxf: string;
}

/** A shop drawing draft that holds a DXF with the given role; a PDF is its drawing otherwise. */
async function draft(role: 'primary' | 'supporting' = 'primary', converts = true): Promise<Draft> {
  const id = await create({ kind: 'shop_drawing', wbsNodeId: trade, drawingRef: 'S-101' });
  if (role === 'supporting') await addFile(id, 'primary');
  const { revisionId, rowVersion } = await read('engineer', id);
  const dxf = await storedDxf(revisionId);
  if (converts) await askPdf(revisionId, dxf);
  const named = await call('engineer', 'PUT', `/submittals/${id}/files/${dxf}`, {
    body: { role },
    version: rowVersion,
  });
  expect(named.statusCode, named.body).toBe(200);
  return { id, revisionId, dxf };
}

const fileOf = async (who: Person, { id, dxf }: Draft) =>
  (await read(who, id)).files.find((file) => file.attachmentId === dxf);

async function compare(who: Person, { id, dxf }: Draft, version?: number) {
  const at = version ?? (await read('engineer', id)).rowVersion;
  return call(who, 'PUT', `/submittals/${id}/files/${dxf}/comparison`, { version: at });
}

const code = (answer: { json: () => unknown }) => (answer.json() as { code?: string }).code;

const download = (who: Person, attachmentId: string) =>
  call(who, 'GET', `/attachments/${attachmentId}/download`);

async function pdfOf(of: Draft): Promise<string> {
  const id = (await fileOf('engineer', of))?.drawing?.pdfAttachmentId;
  if (id === null || id === undefined) throw new Error('No PDF was made.');
  return id;
}

async function sent(role: 'primary' | 'supporting' = 'primary'): Promise<Draft> {
  const made = await draft(role);
  await convert(made.dxf);
  if (role === 'primary') expect((await compare('engineer', made)).statusCode).toBe(200);
  const answer = await command('engineer', made.id, 'submit');
  expect(answer.statusCode, answer.body).toBe(200);
  return made;
}

beforeAll(async () => {
  await startStory();
  const project = randomUUID();
  trade = randomUUID();
  const node = `insert into wbs_nodes (id, tenant_id, project_id, parent_id, node_type, code,
     name_en, path, depth, created_by, updated_by)
   values ($1, $2, $3, $4, $5, $6, $6, $7, $8, $9, $9)`;
  const author = userOf('engineer');
  const at = [IDS.tenantA, IDS.projectA1];
  await run(node, [project, ...at, null, 'project', 'TWR', '/TWR', 0, author]);
  await run(node, [trade, ...at, project, 'package', 'STR', '/TWR/STR', 1, author]);
}, 300_000);

afterAll(stopStory);

describe('a shop drawing uploaded as DXF', () => {
  it('is not sent while its PDF is being made, nor before the two were compared', async () => {
    const made = await draft();

    const early = await command('engineer', made.id, 'submit');
    const preparing = await fileOf('engineer', made);
    await convert(made.dxf);
    const uncompared = await command('engineer', made.id, 'submit');
    const ready = await fileOf('engineer', made);
    const compared = await compare('engineer', made);
    const answer = await command('engineer', made.id, 'submit');

    expect([early.statusCode, code(early)]).toEqual([422, 'SUBMITTAL_COPY_NOT_READY']);
    expect(preparing).toMatchObject({
      copyState: 'pending',
      drawing: { status: 'preparing', mayConfirm: false, pdfAttachmentId: null },
    });
    expect([uncompared.statusCode, code(uncompared)]).toEqual([
      422,
      'DRAWING_CONVERSION_NOT_CONFIRMED',
    ]);
    expect(ready).toMatchObject({
      copyState: 'ready',
      drawing: {
        status: 'ready',
        mayConfirm: true,
        confirmedAt: null,
        fitted: false,
        problems: [{ kind: 'replaced-font', name: 'romans.shx', count: 1 }],
      },
    });
    expect(compared.statusCode, compared.body).toBe(200);
    expect(compared.json<SubmittalDetail>().files[0]?.drawing).toMatchObject({
      mayConfirm: false,
      confirmedAt: expect.any(String) as string,
    });
    expect(answer.statusCode, answer.body).toBe(200);
    const audited = await run(
      `select 1 from audit_event where record_id = $1 and action = 'submittal.conversion_confirmed'`,
      [made.id],
    );
    expect(audited.rows).toHaveLength(1);
  });

  it('says why a file could not be converted, and is not sent', async () => {
    const made = await draft();
    await convert(made.dxf, 'TOO_LARGE');

    const file = await fileOf('engineer', made);
    const answer = await command('engineer', made.id, 'submit');
    const compared = await compare('engineer', made);

    expect(file).toMatchObject({
      copyState: 'refused',
      drawing: { status: 'failed', failureCode: 'TOO_LARGE', pdfAttachmentId: null },
    });
    expect([answer.statusCode, code(answer)]).toEqual([422, 'SUBMITTAL_COPY_REFUSED']);
    expect(compared.statusCode).toBe(422);
  });

  it('is compared by nobody but the company that uploaded it, on the version it read', async () => {
    const made = await draft();
    await convert(made.dxf);
    const { rowVersion } = await read('engineer', made.id);

    const stranger = await compare('stranger', made, rowVersion);
    const consultant = await compare('resident', made, rowVersion);
    const stale = await compare('engineer', made, rowVersion + 5);

    expect(stranger.statusCode).toBe(404);
    expect([403, 404]).toContain(consultant.statusCode);
    expect([stale.statusCode, code(stale)]).toEqual([409, 'STALE_VERSION']);
    const { rows } = await run(
      'select confirmed_by from grt_conversion_jobs where attachment_id = $1',
      [made.dxf],
    );
    expect(rows).toEqual([{ confirmed_by: null }]);
  });

  it('is read by the other companies as its PDF, and its stamp is drawn on that', async () => {
    const made = await sent();
    const pdf = await pdfOf(made);

    await decided('checker', made.id, { outcome: 'approved' });
    const cad = await download('resident', made.dxf);
    const shown = await download('resident', pdf);
    const own = await download('engineer', made.dxf);
    const seen = await fileOf('resident', made);
    await decided('resident', made.id, { outcome: 'approved' });

    // The consultant who reviews it may take the CAD file too.
    expect(cad.statusCode, cad.body).toBe(200);
    expect(shown.statusCode, shown.body).toBe(200);
    expect(own.statusCode).toBe(200);
    expect(seen).toMatchObject({
      drawing: { status: 'ready', mayConfirm: false, pdfAttachmentId: pdf },
    });
    const { rows } = await run(
      `select source_attachment_id from grt_document_render_jobs
        where record_id = $1 and source_attachment_id is not null`,
      [made.revisionId],
    );
    expect(rows).toEqual([{ source_attachment_id: pdf }]);
    // What a signature covers is the PDF that was read, not the CAD file.
    const step = (await read('engineer', made.id)).reviewSteps.at(-1);
    const signed = await fixture.asParty(IDS.contractor, async (tx) =>
      signableSubmittal.storedFiles?.(tx, { recordId: made.id, stepId: step?.stepId ?? '' }),
    );
    const stored = await run('select sha256 from grt_attachments where id = $1', [pdf]);
    expect(signed?.blobSha256[made.dxf]).toBe((stored.rows[0] as { sha256: string }).sha256);
    const stamped = (await read('engineer', made.id)).stampedFiles;
    expect(stamped.map((file) => file.sourceAttachmentId)).toEqual([made.dxf]);
  });

  it('gives its CAD file to its own company and to the consultant who reviews it', async () => {
    const made = await sent();
    const statusOf = async (who: Person) => (await download(who, made.dxf)).statusCode;

    const offered = async (who: Person) => (await fileOf(who, made))?.drawing?.mayDownloadSource;
    const beforeTheirStep = await statusOf('resident');
    await decided('checker', made.id, { outcome: 'approved' });
    const whileReviewing = await statusOf('resident');
    await decided('resident', made.id, { outcome: 'approved' });

    // The screen offers what the download gives.
    expect([await offered('resident'), await offered('engineer')]).toEqual([true, true]);
    expect({
      beforeTheirStep,
      whileReviewing,
      afterTheirDecision: await statusOf('resident'),
      author: await statusOf('engineer'),
      client: await statusOf('developer'),
      otherContractor: await statusOf('stranger'),
    }).toEqual({
      beforeTheirStep: 404,
      whileReviewing: 200,
      afterTheirDecision: 200,
      author: 200,
      client: 404,
      otherContractor: 404,
    });
  });

  it.each([
    ['suspended', 200],
    ['removed', 404],
  ] as const)('answers a consultant who was %s with %i', async (status, answer) => {
    const made = await sent();
    await decided('checker', made.id, { outcome: 'approved' });
    const setStatus = (to: string) =>
      run('update participants set status = $3 where project_id = $1 and organisation_id = $2', [
        IDS.projectA1,
        IDS.consultant,
        to,
      ]);

    if (status === 'removed') {
      // Its answers went out as its own transmittals, so it leaves only once those are handed
      // over (GR015). There is no hand-over yet: the test takes the grants away instead.
      await expect(setStatus(status)).rejects.toThrow('hand its records over first');
      await run(
        `delete from record_party_grant
          where org_id = $1 and record_type = 'transmittal' and grant_role = 'originator'`,
        [IDS.consultant],
      );
    }
    await setStatus(status);
    try {
      expect((await download('resident', made.dxf)).statusCode).toBe(answer);
    } finally {
      await setStatus('active');
    }
  });

  // No chain of this story gives the client a step, so one is written as a step that opens would be.
  it('keeps the CAD file from a client, also one that reviews the drawing', async () => {
    const made = await sent();
    await decided('checker', made.id, { outcome: 'approved' });
    await run(
      `insert into submittal_review_steps (tenant_id, project_id, submittal_revision_id,
         workflow_step_id, step_key, stage_index, organisation_id)
       values ($1, $2, $3, $4, 'client_review', 9, $5)`,
      [IDS.tenantA, IDS.projectA1, made.revisionId, randomUUID(), IDS.client],
    );

    expect((await download('developer', made.dxf)).statusCode).toBe(404);
    expect((await fileOf('developer', made))?.drawing?.mayDownloadSource).toBe(false);
    expect((await download('developer', await pdfOf(made))).statusCode).toBe(200);
  });

  it('sends a supporting DXF as it is, and asks nobody to compare it', async () => {
    const made = await sent('supporting');

    await decided('checker', made.id, { outcome: 'approved' });
    const file = await fileOf('resident', made);

    expect(file).toMatchObject({ copyState: 'not_needed' });
    expect(file?.drawing).toBeUndefined();
    expect((await download('resident', made.dxf)).statusCode).toBe(200);
  });

  it('is not sent as the drawing where no PDF was made of it, or a client could take it', async () => {
    const made = await draft('primary', false);

    const answer = await command('engineer', made.id, 'submit');

    expect([answer.statusCode, code(answer)]).toEqual([422, 'SUBMITTAL_DRAWING_NOT_CONVERTED']);
    expect((await download('resident', made.dxf)).statusCode).toBe(404);
  });

  it('takes its PDF away with it', async () => {
    const made = await draft();
    await convert(made.dxf);
    const pdf = await pdfOf(made);
    const { rowVersion } = await read('engineer', made.id);

    const removed = await call('engineer', 'DELETE', `/submittals/${made.id}/files/${made.dxf}`, {
      version: rowVersion,
    });

    expect(removed.statusCode, removed.body).toBe(200);
    expect((await download('engineer', pdf)).statusCode).toBe(404);
  });

  it('is not compared by a person who lost their role', async () => {
    const made = await draft();
    await convert(made.dxf);
    const { rowVersion } = await read('engineer', made.id);
    await run(
      `delete from project_member_roles where project_member_id in
       (select id from project_members where user_id = $1)`,
      [userOf('engineer')],
    );

    const answer = await compare('engineer', made, rowVersion);

    expect([403, 404]).toContain(answer.statusCode);
    const { rows } = await run(
      'select confirmed_by from grt_conversion_jobs where attachment_id = $1',
      [made.dxf],
    );
    expect(rows).toEqual([{ confirmed_by: null }]);
  });
});
