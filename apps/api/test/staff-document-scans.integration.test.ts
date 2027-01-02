import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dubaiDateOf } from '../src/platform/calendar/civil-date.js';
import { VirusScanner } from '../src/modules/attachments/scan/virus-scanner.js';
import { InMemoryObjectStorage, ObjectStorage } from '../src/platform/storage/index.js';
import { ScriptedScanner } from './support/attachments-fixtures.js';
import {
  type Company,
  type CompanyPapers,
  NUMBER,
  startCompanyPapers,
} from './support/company-papers.js';

/**
 * The scans of a company's papers, by signed-in browsers over the real database: who may add,
 * open and remove one, what a virus does, and that a removal takes the bytes.
 */
const storage = new InMemoryObjectStorage();
const scanner = new ScriptedScanner();
const BYTES = Buffer.from('%PDF-1.7\n% a scanned paper\n%%EOF\n');
const FILE = { filename: 'visa.pdf', contentType: 'application/pdf', sizeBytes: BYTES.length };
const REASON = { reasonCode: 'document_check' };

let world: CompanyPapers;
let employer: Company;
let other: Company;
let tenantAdmin: Company;

beforeAll(async () => {
  world = await startCompanyPapers((builder) => {
    builder
      .overrideProvider(ObjectStorage)
      .useValue(storage)
      .overrideProvider(VirusScanner)
      .useValue(scanner);
  });
  employer = await world.signedIn(['hr_officer']);
  other = await world.signedIn(['hr_officer']);
  tenantAdmin = await world.signedIn(['tenant_admin'], { host: true, partyType: 'developer' });
}, 240_000);

afterAll(async () => {
  await world.stop();
});

interface Slot {
  readonly scan: { id: string; status: string };
  readonly upload: { url: string };
}

const keyOf = (url: string) => new URL(url).pathname.slice(1);

async function personDocument(company: Company, code = 'P-RESVISA'): Promise<string> {
  const person = await world.newPerson(company);
  const base = `people/${person.id}/documents`;
  const reply = await company.post(base, {
    documentTypeId: await world.typeId(code),
    number: NUMBER,
    issueDate: '2026-01-01',
    expiryDate: '2028-01-01',
  });
  expect(reply.status, reply.text).toBe(201);
  return `${base}/${reply.body.id}`;
}

/** Adds one file to a document the way a browser does: slot, upload, confirm. */
async function addScan(company: Company, document: string) {
  const asked = await company.post(`${document}/scans`, FILE);
  expect(asked.status, asked.text).toBe(201);
  const slot = asked.body as unknown as Slot;
  const key = keyOf(slot.upload.url);
  storage.simulateUpload(key, BYTES, FILE.contentType);
  const confirmed = await company.call(
    'POST',
    company.path(`${document}/scans/${slot.scan.id}/complete`),
    {},
    { sha256: createHash('sha256').update(BYTES).digest('hex') },
  );
  return { id: slot.scan.id, confirmed };
}

const listed = async (company: Company, document: string) =>
  (await company.get(`${document}/scans`)).body as unknown as {
    items: { id: string; status: string }[];
  };

const open = (company: Company, document: string, scanId: string, body: object = {}) =>
  company.call('POST', company.path(`${document}/scans/${scanId}/link`), {}, body);

const remove = (company: Company, document: string, scanId: string) =>
  company.call('DELETE', company.path(`${document}/scans/${scanId}`));

const storedKeys = async (scanId: string) =>
  (
    await world.run<{ storage_key: string; status: string }>(
      'select storage_key, status from prv_attachments where id = $1',
      [scanId],
    )
  ).rows[0];

const auditActions = async (recordId: string) =>
  (
    await world.run<{ action: string }>(
      'select action from audit_event where record_id = $1 order by seq',
      [recordId],
    )
  ).rows.map((row) => row.action);

describe('the scan of a person’s document', () => {
  it('is added, checked and opened by the employer’s own people, with an audit line', async () => {
    const document = await personDocument(employer);
    const { id, confirmed } = await addScan(employer, document);

    expect(confirmed.status, confirmed.text).toBe(200);
    expect((await listed(employer, document)).items).toMatchObject([{ id, status: 'clean' }]);

    const opened = await open(employer, document, id, REASON);
    expect(opened.status, opened.text).toBe(200);
    expect(opened.headers['cache-control']).toBe('no-store');
    const documentId = document.split('/').at(-1) ?? '';
    expect(await auditActions(documentId)).toEqual(
      expect.arrayContaining([
        'person_document.scan_added',
        'person_document.revealed.scan.document_check',
      ]),
    );
  });

  it('is not opened without a reason', async () => {
    const document = await personDocument(employer);
    const { id } = await addScan(employer, document);

    expect((await open(employer, document, id)).status).toBe(400);
  });

  it('is not there for another company, nor for a host administrator', async () => {
    const document = await personDocument(employer);
    const { id } = await addScan(employer, document);
    const under = (company: Company) =>
      `/api/v1/organisations/${company.who.organisationId}/${document}`;

    for (const stranger of [other, tenantAdmin]) {
      const calls = [
        stranger.call('GET', `${under(stranger)}/scans`),
        stranger.call(
          'POST',
          `${under(stranger)}/scans`,
          { 'idempotency-key': `"${randomUUID()}"` },
          FILE,
        ),
        stranger.call('POST', `${under(stranger)}/scans/${id}/link`, {}, REASON),
        stranger.call('DELETE', `${under(stranger)}/scans/${id}`),
        // Nor by naming the employer in the path.
        stranger.call('GET', employer.path(`${document}/scans`)),
      ];
      for (const reply of await Promise.all(calls)) {
        expect([403, 404], reply.text).toContain(reply.status);
        expect(reply.text).not.toContain('visa.pdf');
      }
    }
  });

  it('is not opened by a colleague whose role is a project seat alone', async () => {
    const document = await personDocument(employer, 'C-FIRSTAID');
    const { id } = await addScan(employer, document);
    const colleague = await world.colleagueIn(employer, 'hse_manager');
    const path = colleague.path(`${document}/scans`);

    for (const reply of [
      await colleague.call('GET', path),
      await colleague.call('POST', path, { 'idempotency-key': `"${randomUUID()}"` }, FILE),
      await colleague.call('POST', `${path}/${id}/link`, {}, REASON),
      await colleague.call('DELETE', `${path}/${id}`),
    ]) {
      expect([403, 404], reply.text).toContain(reply.status);
      expect(reply.text).not.toContain('visa.pdf');
    }
  });

  it('is not added to a document that is archived', async () => {
    const document = await personDocument(employer);
    const { id } = await addScan(employer, document);
    await employer.command(`${document}/submit`, 1);
    const archived = await employer.command(`${document}/archive`, 2);
    expect(archived.status, archived.text).toBe(200);

    const added = await employer.post(`${document}/scans`, FILE);
    const removed = await remove(employer, document, id);

    expect([added.status, removed.status]).toEqual([422, 422]);
    // It can still be read.
    expect((await open(employer, document, id, REASON)).status).toBe(200);
  });

  it('that holds a virus is never served', async () => {
    const document = await personDocument(employer);
    scanner.next = 'infected';
    const { id } = await addScan(employer, document);
    scanner.next = 'clean';

    expect((await open(employer, document, id, REASON)).status).toBe(404);
    const documentId = document.split('/').at(-1) ?? '';
    // A link that was not handed out leaves no line.
    expect(await auditActions(documentId)).not.toContain(
      'person_document.revealed.scan.document_check',
    );
  });

  it('is removed with its bytes', async () => {
    const document = await personDocument(employer);
    const { id } = await addScan(employer, document);
    const before = await storedKeys(id);

    const reply = await remove(employer, document, id);

    expect(reply.status, reply.text).toBe(200);
    expect((await listed(employer, document)).items).toEqual([]);
    expect(storage.keys()).not.toContain(before?.storage_key);
  });

  it('goes with a draft that is removed, and its bytes with it', async () => {
    const document = await personDocument(employer);
    const { id } = await addScan(employer, document);
    const before = await storedKeys(id);

    const reply = await employer.call('DELETE', employer.path(document), {
      'if-match': '"1"',
    });

    expect(reply.status, reply.text).toBe(200);
    expect(await storedKeys(id)).toMatchObject({ status: 'deleted' });
    expect(storage.keys()).not.toContain(before?.storage_key);
  });

  it('of a draft goes when the person leaves the company', async () => {
    const document = await personDocument(employer);
    const { id } = await addScan(employer, document);
    const before = await storedKeys(id);
    const personPath = document.split('/documents/')[0] ?? '';
    const person = await employer.get(personPath);

    const reply = await employer.call(
      'POST',
      employer.path(`${personPath}/offboard`),
      { 'idempotency-key': `"${randomUUID()}"`, 'if-match': `"${String(person.body.rowVersion)}"` },
      { endOfServiceAt: dubaiDateOf(new Date()) },
    );

    expect(reply.status, reply.text).toBe(200);
    expect(storage.keys()).not.toContain(before?.storage_key);
  });
});

describe('the scan of a company document', () => {
  const companyDocument = async (): Promise<string> => {
    const reply = await employer.post('company-documents', {
      documentTypeId: await world.typeId('O-ISO'),
      referenceNo: 'TRN-100',
      issueDate: '2026-01-01',
      expiryDate: '2028-01-01',
    });
    expect(reply.status, reply.text).toBe(201);
    return `company-documents/${reply.body.id}`;
  };

  it('is added, opened and removed by the holder, and is not there for another company', async () => {
    const document = await companyDocument();
    const { id, confirmed } = await addScan(employer, document);

    expect(confirmed.status, confirmed.text).toBe(200);
    expect((await open(employer, document, id)).status).toBe(200);
    for (const stranger of [other, tenantAdmin]) {
      expect([403, 404]).toContain((await open(stranger, document, id)).status);
    }
    expect((await remove(employer, document, id)).status).toBe(200);
    expect((await open(employer, document, id)).status).toBe(404);
  });
});

describe('the scans of a company that left the project', () => {
  it('can be opened, and none is added, confirmed or removed', async () => {
    const subcontractor = await world.recordOnlySubcontractor();
    const person = await world.newPerson(employer, { employerOrganisationId: subcontractor });
    const made = await employer.post(`people/${person.id}/documents`, {
      documentTypeId: await world.typeId('P-RESVISA'),
      number: NUMBER,
      issueDate: '2026-01-01',
      expiryDate: '2028-01-01',
    });
    const paper = await employer.post('company-documents', {
      companyOrganisationId: subcontractor,
      documentTypeId: await world.typeId('O-CLASS-DM'),
      expiryDate: '2028-01-01',
    });
    expect([made.status, paper.status], made.text + paper.text).toEqual([201, 201]);
    const documents = [
      `people/${person.id}/documents/${made.body.id}`,
      `company-documents/${paper.body.id}`,
    ];
    const scans: { document: string; added: string; pending: string }[] = [];
    for (const document of documents) {
      const added = await addScan(employer, document);
      const asked = await employer.post(`${document}/scans`, FILE);
      expect(asked.status, asked.text).toBe(201);
      const slot = asked.body as unknown as Slot;
      storage.simulateUpload(keyOf(slot.upload.url), BYTES, FILE.contentType);
      scans.push({ document, added: added.id, pending: slot.scan.id });
    }

    await world.run(`update participants set status = 'removed' where organisation_id = $1`, [
      subcontractor,
    ]);

    for (const { document, added, pending } of scans) {
      const refused = [
        await employer.post(`${document}/scans`, FILE),
        await employer.call(
          'POST',
          employer.path(`${document}/scans/${pending}/complete`),
          {},
          { sha256: createHash('sha256').update(BYTES).digest('hex') },
        ),
        await remove(employer, document, added),
      ];
      expect(refused.map((reply) => [reply.status, reply.body.code])).toEqual(
        refused.map(() => [422, 'REFERENCE_INVALID']),
      );
      const reason = document.startsWith('people/') ? REASON : {};
      expect((await open(employer, document, added, reason)).status).toBe(200);
    }
  });
});
