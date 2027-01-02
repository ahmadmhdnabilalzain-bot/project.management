import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { privateDocumentCheckRequestedV1 } from '@pm/contracts';
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { VirusScanner } from '../src/modules/attachments/scan/virus-scanner.js';
import { documentCheckConsumer } from '../src/modules/staff-documents/document-check/check.consumer.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { createTextReader, type TextReader } from '../src/platform/documents/text/index.js';
import { systemClock } from '../src/platform/events/clock.js';
import { runConsumerDelivery } from '../src/platform/events/consumers/run-consumer.js';
import { InMemoryEventKeys } from '../src/platform/events/testing/in-memory-key-port.js';
import { createTurns } from '../src/platform/process/turns.js';
import { InMemoryObjectStorage, ObjectStorage } from '../src/platform/storage/index.js';
import { signedEnvelopeFor } from './events/support.js';
import { ScriptedScanner } from './support/attachments-fixtures.js';
import {
  type Company,
  type CompanyPapers,
  NUMBER,
  startCompanyPapers,
} from './support/company-papers.js';
import { buildTextReader } from './support/text-build.js';

/**
 * A scan added by a signed-in browser is compared with its paper by the worker's job, over the
 * real database. It writes notes and changes nothing else.
 */
const storage = new InMemoryObjectStorage();
const keys = new InMemoryEventKeys();
keys.rotateTo('k1');
const silent = () => undefined;

let world: CompanyPapers;
let employer: Company;
let other: Company;
let reader: TextReader;

beforeAll(async () => {
  reader = createTextReader({ entry: await buildTextReader('document-check-test') });
  world = await startCompanyPapers((builder) => {
    builder
      .overrideProvider(ObjectStorage)
      .useValue(storage)
      .overrideProvider(VirusScanner)
      .useValue(new ScriptedScanner());
  });
  employer = await world.signedIn(['hr_officer']);
  other = await world.signedIn(['hr_officer']);
}, 240_000);

afterAll(async () => {
  await world.stop();
});

const LINES = ['Residence visa', `Number ${NUMBER}`, 'Issued 01/01/2026', 'Expires 01/01/2028'];

async function pdfOf(lines: readonly string[], blankPages = 0): Promise<Buffer> {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const page = document.addPage([400, 400]);
  lines.forEach((line, index) => {
    page.drawText(line, { x: 40, y: 340 - index * 24, size: 12, font });
  });
  // A page without words is a scan to the reader.
  for (let added = 0; added < blankPages; added += 1) document.addPage([400, 400]);
  return Buffer.from(await document.save());
}

async function paper(company: Company): Promise<{ id: string; base: string }> {
  const person = await world.newPerson(company);
  const list = `people/${person.id}/documents`;
  const reply = await company.post(list, {
    documentTypeId: await world.typeId('P-RESVISA'),
    number: NUMBER,
    issueDate: '2026-01-01',
    expiryDate: '2028-01-01',
  });
  expect(reply.status, reply.text).toBe(201);
  return { id: reply.body.id, base: `${list}/${reply.body.id}` };
}

/** Adds a file the way a browser does: slot, upload, confirm. */
async function addScan(company: Company, base: string, bytes: Buffer): Promise<void> {
  const file = { filename: 'visa.pdf', contentType: 'application/pdf', sizeBytes: bytes.length };
  const asked = await company.post(`${base}/scans`, file);
  expect(asked.status, asked.text).toBe(201);
  const slot = asked.body as unknown as { scan: { id: string }; upload: { url: string } };
  storage.simulateUpload(new URL(slot.upload.url).pathname.slice(1), bytes, file.contentType);
  const done = await company.call(
    'POST',
    company.path(`${base}/scans/${slot.scan.id}/complete`),
    {},
    { sha256: createHash('sha256').update(bytes).digest('hex') },
  );
  expect(done.status, done.text).toBe(200);
}

/** Runs the newest check of a paper, as the relay and the worker would. */
async function runCheck(recordId: string): Promise<string> {
  const { rows } = await world.run<{ job_id: string; org_id: string; tenant_id: string }>(
    `select j.id as job_id, j.owner_org_id as org_id, j.tenant_id
       from prv_document_check_jobs j
       join outbox_event e on e.aggregate_id = j.id
      where j.record_id = $1 order by j.check_no desc limit 1`,
    [recordId],
  );
  const [job] = rows;
  if (job === undefined) throw new Error('No check was asked for.');
  const consumer = documentCheckConsumer({
    reader,
    recognise: () => Promise.resolve(''),
    turns: createTurns(),
    storage,
    maxSourceBytes: 1_000_000,
    audit: new AuditWriter(),
  });
  const envelope = await signedEnvelopeFor(consumer.name, keys, {
    eventType: privateDocumentCheckRequestedV1.type,
    tenantId: job.tenant_id,
    aggregateType: 'document_job',
    aggregateId: job.job_id,
    actor: { type: 'organisation', id: job.org_id },
    payload: { job_id: job.job_id, org_id: job.org_id },
  });
  return runConsumerDelivery(
    {
      database: world.database,
      keys,
      clock: systemClock,
      logger: { info: silent, warn: silent, error: silent },
    },
    consumer,
    envelope,
  );
}

const notesOf = async (recordId: string) =>
  (
    await world.run<{ kind: string; field: string | null }>(
      `select kind, field from document_check_notes where record_id = $1 order by field`,
      [recordId],
    )
  ).rows;

describe('the automatic check of a paper', () => {
  it('notes nothing when the scan shows what was entered', async () => {
    const { id, base } = await paper(employer);
    await addScan(employer, base, await pdfOf(LINES));

    expect(await runCheck(id)).toBe('applied');
    expect(await notesOf(id)).toEqual([]);
  });

  it('names the field the scan does not show, and changes nothing of the paper', async () => {
    const { id, base } = await paper(employer);
    const stored = () =>
      world.run('select state, row_version, expiry_date from person_document where id = $1', [id]);
    const before = (await stored()).rows;
    await addScan(employer, base, await pdfOf([...LINES.slice(0, 3), 'Expires 01/01/2027']));

    await runCheck(id);

    expect(await notesOf(id)).toEqual([{ kind: 'mismatch', field: 'expiry_date' }]);
    expect((await stored()).rows).toEqual(before);
    // The whole line: it holds identifiers and no value of the paper.
    const audited = await world.run(
      `select to_jsonb(e) - array['id', 'seq', 'occurred_at', 'hash', 'prev_hash', 'tenant_id',
         'actor_id', 'record_id'] as line
         from audit_event e where record_id = $1 and action = 'person_document.check_noted'`,
      [id],
    );
    expect(audited.rows).toHaveLength(1);
    expect(JSON.stringify(audited.rows)).not.toMatch(/2027|2028|X7731905/);
  });

  it('says that it did not run where nothing could be read', async () => {
    const { id, base } = await paper(employer);
    await addScan(employer, base, await pdfOf([]));

    await runCheck(id);

    expect(await notesOf(id)).toEqual([{ kind: 'not_run', field: null }]);
  });

  it('does not call a field different when part of the scan was not read', async () => {
    const { id, base } = await paper(employer);
    // The expiry date is on none of the words; it may stand on a page past those that are read.
    await addScan(employer, base, await pdfOf(LINES.slice(0, 3), 4));

    await runCheck(id);

    expect(await notesOf(id)).toEqual([{ kind: 'not_run', field: null }]);
  });

  it('is seen by no other company', async () => {
    const { id, base } = await paper(employer);
    await addScan(employer, base, await pdfOf([]));
    await runCheck(id);
    const countAs = (company: Company) =>
      world.database.withScope(
        { tenantId: world.tenantId, partyOrgId: company.who.organisationId },
        async (tx) => {
          const { rows } = await tx.execute<{ n: number }>(
            `select (select count(*) from document_check_notes where record_id = '${id}')::int
              + (select count(*) from prv_document_check_jobs where record_id = '${id}')::int as n`,
          );
          return rows[0]?.n;
        },
      );

    expect(await countAs(employer)).toBe(2);
    expect(await countAs(other)).toBe(0);
  });
});

describe('what the person who holds the paper is shown', () => {
  const shown = async (base: string) =>
    (await employer.get(`${base}/scans`)).body as unknown as {
      items: { id: string }[];
      check: { state: string; differs: string[] } | null;
    };

  it('follows the check from asked for to its notes, and again after a file is removed', async () => {
    const { id, base } = await paper(employer);
    expect((await shown(base)).check).toBeNull();

    await addScan(employer, base, await pdfOf([...LINES.slice(0, 2), 'Issued 01/01/2026']));
    expect((await shown(base)).check).toEqual({ state: 'pending', differs: [] });
    await runCheck(id);
    expect((await shown(base)).check).toEqual({ state: 'done', differs: ['expiry_date'] });

    // The back of the card carries the date.
    await addScan(employer, base, await pdfOf(['Expires 01/01/2028 for the holder']));
    await runCheck(id);
    const both = await shown(base);
    expect(both.check).toEqual({ state: 'done', differs: [] });

    const removed = await employer.call(
      'DELETE',
      employer.path(`${base}/scans/${both.items[1]?.id ?? ''}`),
    );
    expect(removed.status, removed.text).toBe(200);
    expect((await shown(base)).check?.state).toBe('pending');
    await runCheck(id);
    expect((await shown(base)).check).toEqual({ state: 'done', differs: ['expiry_date'] });
  });

  it('is checked again when a draft is changed', async () => {
    const { id, base } = await paper(employer);
    await addScan(employer, base, await pdfOf(LINES));
    await runCheck(id);

    const changed = await employer.patch(base, 1, { expiryDate: '2029-01-01' });
    expect(changed.status, changed.text).toBe(200);
    await runCheck(id);

    expect((await shown(base)).check).toEqual({ state: 'done', differs: ['expiry_date'] });
  });

  it('says that it did not run, and does not wait for ever, when the job failed', async () => {
    const { id, base } = await paper(employer);
    await addScan(employer, base, await pdfOf(LINES));
    await world.run(`update prv_document_check_jobs set status = 'failed' where record_id = $1`, [
      id,
    ]);

    expect((await shown(base)).check).toEqual({ state: 'not_run', differs: [] });
  });

  it('is asked for again when a draft of the company is changed', async () => {
    const created = await employer.post('company-documents', {
      documentTypeId: await world.typeId('O-CLASS-DM'),
      referenceNo: '999-CLASS-001',
      issueDate: '2026-01-01',
      expiryDate: '2028-01-01',
    });
    expect(created.status, created.text).toBe(201);
    const base = `company-documents/${created.body.id}`;
    await addScan(employer, base, await pdfOf(LINES));
    await runCheck(created.body.id);
    expect((await shown(base)).check?.state).toBe('done');

    const changed = await employer.patch(base, 1, { expiryDate: '2029-01-01' });

    expect(changed.status, changed.text).toBe(200);
    expect((await shown(base)).check).toEqual({ state: 'pending', differs: [] });
  });
});
