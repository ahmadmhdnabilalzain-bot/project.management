import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
 * The work on a PRO case through real sessions (staff documents design sections 6.3 and 6.4): the
 * PRO reads the files of what the case names and uploads the renewal, HR submits it and hands the
 * case on, and the case is the PRO's only way to any of it.
 */
const storage = new InMemoryObjectStorage();
const scanner = new ScriptedScanner();
const BYTES = Buffer.from('%PDF-1.7\n% a scanned paper\n%%EOF\n');
const FILE = { filename: 'eid.pdf', contentType: 'application/pdf', sizeBytes: BYTES.length };
const RENEWAL = { number: '784-1990-7654321-9', issueDate: '2026-12-01', expiryDate: '2033-01-01' };

let world: CompanyPapers;
let hr: Company;
let pro: Company;
let otherPro: Company;
let stranger: Company;
let strangerPro: Company;

type Reply = Awaited<ReturnType<Company['get']>>;
interface Item {
  readonly id: string;
  readonly documentId: string;
  readonly role: string;
  readonly state: string;
  readonly reference: string | null;
}
interface Case {
  readonly id: string;
  readonly status: string;
  readonly rowVersion: number;
  readonly assignedProUserId: string | null;
  readonly items: readonly Item[];
}
const asCase = (reply: Reply) => reply.body as unknown as Case;

const colleague = async (of: Company, role: string): Promise<Company> => {
  const made = await world.people.colleague(world.projectId, of.who);
  await world.run(
    `insert into organisation_member_roles (tenant_id, membership_id, role_key)
     select tenant_id, id, $2 from memberships where user_id = $1`,
    [made.userId, role],
  );
  return world.browserOf(made);
};

interface Paper {
  readonly personId: string;
  readonly documentId: string;
  readonly base: string;
}

async function newPaper(code = 'P-EID'): Promise<Paper> {
  const { id: personId } = await world.newPerson(hr);
  const base = `people/${personId}/documents`;
  const documentId = await world.submitted(hr, base, {
    documentTypeId: await world.typeId(code),
    number: NUMBER,
    issueDate: '2026-01-01',
    expiryDate: '2031-03-15',
  });
  return { personId, documentId, base };
}

const companyPaper = async () =>
  world.submitted(hr, 'company-documents', {
    companyOrganisationId: hr.who.organisationId,
    documentTypeId: await world.typeId('O-CLASS-DM'),
    referenceNo: '999-CLASS-002',
    issueDate: '2026-01-01',
    expiryDate: '2031-01-01',
  });

const read = async (by: Company, id: string) => {
  const reply = await by.get(`pro-cases/${id}`);
  expect(reply.status, reply.text).toBe(200);
  return asCase(reply);
};

const share = async (url: string) => {
  const reply = await hr.post(`${url}/share-with-pro`, {});
  expect(reply.status, reply.text).toBe(201);
  const detail = await read(hr, reply.body.id);
  const subject = detail.items[0];
  if (subject === undefined) throw new Error('A new case names its paper.');
  return { ...detail, subject };
};

const opened = async () => {
  const paper = await newPaper();
  return { paper, ...(await share(`${paper.base}/${paper.documentId}`)) };
};

const move = (by: Company, caseId: string, version: number, command: string, note?: string) =>
  by.call(
    'POST',
    by.path(`pro-cases/${caseId}/commands/${command}`),
    { 'idempotency-key': `"${randomUUID()}"`, 'if-match': `"${String(version)}"` },
    note === undefined ? {} : { note },
  );

/** A case the PRO has started, and so works. */
const started = async () => {
  const row = await opened();
  const reply = await move(pro, row.id, row.rowVersion, 'start');
  expect(reply.status, reply.text).toBe(200);
  return { ...row, rowVersion: asCase(reply).rowVersion };
};

const renew = (by: Company, caseId: string, itemId: string, body: object = RENEWAL) =>
  by.post(`pro-cases/${caseId}/items/${itemId}/person-renewal`, body);

const renewed = async (caseId: string, itemId: string) => {
  const reply = await renew(pro, caseId, itemId);
  expect(reply.status, reply.text).toBe(201);
  return reply.body as unknown as Item;
};

const assign = (by: Company, caseId: string, version: number, proUserId: string | null) =>
  by.call(
    'POST',
    by.path(`pro-cases/${caseId}/assignee`),
    { 'idempotency-key': `"${randomUUID()}"`, 'if-match': `"${String(version)}"` },
    { proUserId },
  );

const keyOf = (url: string) => new URL(url).pathname.slice(1);

/** Adds one file the way a browser does: slot, upload, confirm. */
async function addFile(by: Company, files: string) {
  const asked = await by.post(files, FILE);
  expect(asked.status, asked.text).toBe(201);
  const slot = asked.body as unknown as { scan: { id: string }; upload: { url: string } };
  storage.simulateUpload(keyOf(slot.upload.url), BYTES, FILE.contentType);
  const done = await by.call(
    'POST',
    by.path(`${files}/${slot.scan.id}/complete`),
    {},
    { sha256: createHash('sha256').update(BYTES).digest('hex') },
  );
  expect(done.status, done.text).toBe(200);
  return slot.scan.id;
}

const filesOf = (caseId: string, itemId: string) => `pro-cases/${caseId}/items/${itemId}/scans`;
const openFile = (by: Company, files: string, scanId: string) =>
  by.call('POST', by.path(`${files}/${scanId}/link`), {});
const dropFile = (by: Company, files: string, scanId: string) =>
  by.call('DELETE', by.path(`${files}/${scanId}`));

beforeAll(async () => {
  world = await startCompanyPapers((builder) => {
    builder
      .overrideProvider(ObjectStorage)
      .useValue(storage)
      .overrideProvider(VirusScanner)
      .useValue(scanner);
  });
  hr = await world.signedIn(['hr_officer']);
  stranger = await world.signedIn(['hr_officer']);
  pro = await colleague(hr, 'pro');
  otherPro = await colleague(hr, 'pro');
  strangerPro = await colleague(stranger, 'pro');
}, 240_000);

afterAll(() => world.stop());

describe('the renewal the PRO uploads', () => {
  it('needs the case started by whoever uploads it', async () => {
    const row = await opened();

    const early = await renew(pro, row.id, row.subject.id);

    expect([early.status, early.body.code], early.text).toEqual([422, 'PRO_CASE_STATE_INVALID']);
  });

  it('is a draft that HR submits, and only then is the case complete', async () => {
    const row = await started();

    const draft = await renewed(row.id, row.subject.id);

    expect(draft).toMatchObject({ role: 'renewal', state: 'draft' });
    expect(JSON.stringify(draft)).not.toContain(RENEWAL.number);
    const early = await move(pro, row.id, row.rowVersion, 'complete');
    expect(early.body.code, early.text).toBe('PRO_RENEWAL_MISSING');
    const twice = await renew(pro, row.id, row.subject.id);
    expect([twice.status, twice.body.code], twice.text).toEqual([422, 'DOCUMENT_STATE_INVALID']);
    const ofDraft = await renew(pro, row.id, draft.id);
    expect(ofDraft.status, ofDraft.text).toBe(422);

    const submitted = await hr.command(`${row.paper.base}/${draft.documentId}/submit`, 1);
    expect(submitted.status, submitted.text).toBe(200);
    // The renewal is not itself renewed through the case that made it.
    const ofRenewal = await renew(pro, row.id, draft.id);
    expect([ofRenewal.status, ofRenewal.body.code]).toEqual([422, 'DOCUMENT_STATE_INVALID']);
    const done = await move(pro, row.id, row.rowVersion, 'complete');
    expect([done.status, asCase(done).status], done.text).toEqual([200, 'completed']);
    const after = await renew(pro, row.id, row.subject.id);
    expect(after.status, after.text).toBe(404);
  });

  it('leaves the case when HR removes the draft, and may then be uploaded again', async () => {
    const row = await started();
    const draft = await renewed(row.id, row.subject.id);

    const removed = await hr.call('DELETE', hr.path(`${row.paper.base}/${draft.documentId}`), {
      'if-match': '"1"',
    });

    expect(removed.status, removed.text).toBe(200);
    expect((await read(pro, row.id)).items.map((item) => item.role)).toEqual(['subject']);
    await renewed(row.id, row.subject.id);
  });

  it('is nobody else’s to upload', async () => {
    const row = await started();

    for (const [who, status] of [
      [otherPro, 404],
      [hr, 403],
      [strangerPro, 404],
    ] as const) {
      const reply = await who.post(
        `pro-cases/${row.id}/items/${row.subject.id}/person-renewal`,
        RENEWAL,
      );
      expect(reply.status, reply.text).toBe(status);
    }
    const ofCompany = await pro.post(
      `pro-cases/${row.id}/items/${row.subject.id}/company-renewal`,
      {},
    );
    expect([ofCompany.status, ofCompany.body.code], ofCompany.text).toEqual([
      422,
      'DOCUMENT_TYPE_NOT_APPLICABLE',
    ]);
  });

  it('takes a paper of the company as well', async () => {
    const documentId = await companyPaper();
    const row = await share(`company-documents/${documentId}`);
    const moved = await move(pro, row.id, row.rowVersion, 'start');
    expect(moved.status, moved.text).toBe(200);

    const reply = await pro.post(`pro-cases/${row.id}/items/${row.subject.id}/company-renewal`, {
      referenceNo: '999-CLASS-003',
      issueDate: '2026-12-01',
      expiryDate: '2033-01-01',
    });

    expect(reply.status, reply.text).toBe(201);
    expect(reply.body).toMatchObject({ role: 'renewal', state: 'draft' });
    const mine = await hr.get(`company-documents/${(reply.body as unknown as Item).documentId}`);
    expect(mine.body).toMatchObject({ supersedesId: documentId, state: 'draft' });
  });
});

describe('the files of what the case names', () => {
  it('are read by the PRO, counted as a reveal and audited on the case', async () => {
    const row = await opened();
    const scanId = await addFile(hr, `${row.paper.base}/${row.paper.documentId}/scans`);
    const files = filesOf(row.id, row.subject.id);

    const listed = await pro.get(files);
    expect(listed.status, listed.text).toBe(200);
    expect(listed.text).toContain(scanId);
    const link = await openFile(pro, files, scanId);

    expect(link.status, link.text).toBe(200);
    expect(link.headers['cache-control']).toBe('no-store');
    for (const [action, record] of [
      ['person_document.revealed.scan.renewal_filing', row.paper.documentId],
      ['pro_case.file_opened', row.id],
    ] as const) {
      const lines = await world.scalar(
        `select count(*) as value from audit_event
          where action = $1 and record_id = $2 and actor_id = $3`,
        [action, record, pro.who.userId],
      );
      expect([action, lines]).toEqual([action, '1']);
    }
  });

  it('take no change on the paper being renewed', async () => {
    const row = await started();
    const scanId = await addFile(hr, `${row.paper.base}/${row.paper.documentId}/scans`);
    const files = filesOf(row.id, row.subject.id);

    const added = await pro.post(files, FILE);
    expect([added.status, added.body.code], added.text).toEqual([422, 'DOCUMENT_STATE_INVALID']);
    const removed = await dropFile(pro, files, scanId);
    expect(removed.status, removed.text).toBe(422);
  });

  it('are the PRO’s to add and remove on a draft renewal only', async () => {
    const row = await started();
    const draft = await renewed(row.id, row.subject.id);
    const files = filesOf(row.id, draft.id);

    const scanId = await addFile(pro, files);
    const dropped = await dropFile(pro, files, scanId);
    expect(dropped.status, dropped.text).toBe(200);
    const kept = await addFile(pro, files);
    const submitted = await hr.command(`${row.paper.base}/${draft.documentId}/submit`, 1);
    expect(submitted.status, submitted.text).toBe(200);

    const late = await pro.post(files, FILE);
    expect([late.status, late.body.code], late.text).toEqual([422, 'DOCUMENT_STATE_INVALID']);
    const removed = await dropFile(pro, files, kept);
    expect(removed.status, removed.text).toBe(422);
    const mine = await hr.get(`${row.paper.base}/${draft.documentId}/scans`);
    expect(mine.text).toContain(kept);
  });

  it('close with the case, and are reached by no other case or company', async () => {
    const row = await started();
    const other = await opened();
    const scanId = await addFile(hr, `${row.paper.base}/${row.paper.documentId}/scans`);
    const files = filesOf(row.id, row.subject.id);

    for (const [who, url] of [
      // An item of another case under this one.
      [pro, filesOf(row.id, other.subject.id)],
      // Another PRO: the case is taken.
      [otherPro, files],
      [strangerPro, files],
    ] as const) {
      const reply = await who.get(url);
      expect([url, reply.status]).toEqual([url, 404]);
    }
    const byHr = await hr.get(files);
    expect(byHr.status, byHr.text).toBe(403);

    const cancelled = await move(hr, row.id, row.rowVersion, 'cancel', 'No longer needed');
    expect(cancelled.status, cancelled.text).toBe(200);
    const listed = await pro.get(files);
    expect(listed.status, listed.text).toBe(404);
    const link = await openFile(pro, files, scanId);
    expect(link.status, link.text).toBe(404);
  });
});

describe('who works a case', () => {
  it('is handed on by HR, and back to the pool', async () => {
    const row = await started();
    const pros = await hr.get('pros');
    expect(pros.status, pros.text).toBe(200);
    expect(
      (pros.body as unknown as { data: { userId: string }[] }).data.map((p) => p.userId),
    ).toEqual(expect.arrayContaining([pro.who.userId, otherPro.who.userId]));

    const handed = await assign(hr, row.id, row.rowVersion, otherPro.who.userId);

    expect(handed.status, handed.text).toBe(200);
    expect(asCase(handed).assignedProUserId).toBe(otherPro.who.userId);
    expect((await pro.get(`pro-cases/${row.id}`)).status).toBe(404);
    expect((await read(otherPro, row.id)).items).toHaveLength(1);

    const pooled = await assign(hr, row.id, asCase(handed).rowVersion, null);
    expect(asCase(pooled).assignedProUserId, pooled.text).toBeNull();
    expect((await pro.get(`pro-cases/${row.id}`)).status).toBe(200);
  });

  it('is only somebody who holds the role, in a live case, with its current version', async () => {
    const row = await opened();

    const toHr = await assign(hr, row.id, row.rowVersion, hr.who.userId);
    expect([toHr.status, toHr.body.code], toHr.text).toEqual([422, 'PRO_ROLE_REQUIRED']);
    const toOutsider = await assign(hr, row.id, row.rowVersion, strangerPro.who.userId);
    expect(toOutsider.body.code, toOutsider.text).toBe('PRO_ROLE_REQUIRED');
    const stale = await assign(hr, row.id, 9, pro.who.userId);
    expect(stale.status, stale.text).toBe(409);
    const byPro = await assign(pro, row.id, row.rowVersion, pro.who.userId);
    expect(byPro.status, byPro.text).toBe(403);
    expect((await pro.get('pros')).status).toBe(403);
    expect((await stranger.get(`pro-cases/${row.id}`)).status).toBe(404);

    await move(hr, row.id, row.rowVersion, 'cancel', 'Done elsewhere');
    const closed = await assign(hr, row.id, row.rowVersion + 1, pro.who.userId);
    expect(closed.body.code, closed.text).toBe('PRO_CASE_STATE_INVALID');
  });

  it('is handed on when the first PRO has left', async () => {
    const leaver = await colleague(hr, 'pro');
    const row = await opened();
    const taken = await move(leaver, row.id, row.rowVersion, 'start');
    expect(taken.status, taken.text).toBe(200);
    await world.run(
      `delete from organisation_member_roles r using memberships m
        where m.id = r.membership_id and m.user_id = $1`,
      [leaver.who.userId],
    );

    const handed = await assign(hr, row.id, asCase(taken).rowVersion, pro.who.userId);

    expect(asCase(handed).assignedProUserId, handed.text).toBe(pro.who.userId);
    const moved = await move(pro, row.id, asCase(handed).rowVersion, 'submit-to-authority');
    expect(moved.status, moved.text).toBe(200);
  });
});
