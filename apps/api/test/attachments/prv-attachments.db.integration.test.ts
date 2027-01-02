import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ATTACHMENT_STATUSES,
  type AttachmentStatus,
} from '../../src/platform/database/schema/index.js';
import { canTransition } from '../../src/modules/attachments/attachment-status.js';
import { type Company, type CompanyPapers, startCompanyPapers } from '../support/company-papers.js';

// What the database guarantees about a company's private files (P-PRVATT), whatever the service
// does. Every statement here runs as the application's own login.

let world: CompanyPapers;
let hr: Company;
let other: Company;
let document: string;

beforeAll(async () => {
  world = await startCompanyPapers();
  hr = await world.signedIn(['hr_officer']);
  other = await world.signedIn(['hr_officer']);
  document = await companyDocument();
});

afterAll(() => world.stop());

const sqlState = (code: string) => ({ cause: { code } });

async function companyDocument(who: Company = hr): Promise<string> {
  const made = await who.post('company-documents', {
    documentTypeId: await world.typeId('O-CLASS-DM'),
    expiryDate: '2030-01-01',
  });
  expect(made.status, made.text).toBe(201);
  return made.body.id;
}

type Statement = ReturnType<typeof sql>;

const as = (company: Company, statement: Statement) =>
  world.database.withScope(
    { tenantId: world.tenantId, partyOrgId: company.who.organisationId },
    (tx) => tx.execute(statement),
  );

interface FileInput {
  readonly record?: string;
  readonly recordType?: string;
  readonly owner?: string;
  readonly status?: AttachmentStatus;
}

async function addFile(company: Company, input: FileInput = {}): Promise<string> {
  const id = randomUUID();
  await as(
    company,
    sql`insert into prv_attachments (id, tenant_id, owner_org_id, record_type, record_id,
        uploaded_by, original_filename, declared_content_type, size_bytes, status, storage_key)
      values (${id}, ${world.tenantId}, ${input.owner ?? company.who.organisationId},
        ${input.recordType ?? 'company_document'}, ${input.record ?? document},
        ${company.who.userId}, 'licence.pdf', 'application/pdf', 10,
        ${input.status ?? 'pending_upload'}, ${`k/${id}`})`,
  );
  return id;
}

const HASH = 'a'.repeat(64);

const move = (company: Company, id: string, status: AttachmentStatus) =>
  as(
    company,
    sql`update prv_attachments set status = ${status},
        sha256 = case when status = 'pending_upload' and ${status}::text = 'quarantined'
                      then ${HASH} else sha256 end
      where id = ${id}`,
  );

const visible = async (company: Company, record: string = document) =>
  (await as(company, sql`select id from prv_attachments where record_id = ${record}`)).rows.map(
    (row) => row['id'],
  );

const statusOf = (id: string) =>
  world.scalar(`select status as value from prv_attachments where id = $1`, [id]);

describe('who sees a private file', () => {
  it('is the company that holds it and no other', async () => {
    const record = await companyDocument();
    const file = await addFile(hr, { record });

    expect(await visible(hr, record)).toEqual([file]);
    expect(await visible(other, record)).toEqual([]);
    expect((await move(other, file, 'deleted')).rowCount).toBe(0);
  });

  it('is nobody who names no company', async () => {
    await addFile(hr);

    const found = await world.database.withTenant(world.tenantId, (tx) =>
      tx.execute(sql`select id from prv_attachments`),
    );

    expect(found.rows).toEqual([]);
  });
});

describe('what a file may hang on', () => {
  it.each([
    ['another company’s record', () => addFile(other)],
    ['a record that is not there', () => addFile(hr, { record: randomUUID() })],
    ['a record of an unknown type', () => addFile(hr, { recordType: 'incident' })],
  ])('is never %s', async (_what, add) => {
    await expect(add()).rejects.toMatchObject(sqlState('AT003'));
  });

  it('is never a file in another company’s name', async () => {
    await expect(addFile(hr, { owner: other.who.organisationId })).rejects.toMatchObject({
      cause: { code: expect.stringMatching(/^(42501|AT003)$/) as string },
    });
  });

  it('starts as a pending upload', async () => {
    await expect(addFile(hr, { status: 'clean' })).rejects.toMatchObject(sqlState('AT003'));
  });
});

async function personPaper(): Promise<string> {
  const person = await world.newPerson(hr);
  const made = await hr.post(`people/${person.id}/documents`, {
    documentTypeId: await world.typeId('P-RESVISA'),
    number: 'X7731905',
    issueDate: '2026-01-01',
    expiryDate: '2030-01-01',
  });
  expect(made.status, made.text).toBe(201);
  return `people/${person.id}/documents/${made.body.id}`;
}

describe.each([
  ['company_document', async () => `company-documents/${await companyDocument()}`],
  ['person_document', personPaper],
] as const)('a %s that is no longer a draft or current', (recordType, make) => {
  it('takes no new file, and no upload started before', async () => {
    const path = await make();
    const record = path.slice(path.lastIndexOf('/') + 1);
    const pending = await addFile(hr, { record, recordType });
    expect((await hr.command(`${path}/submit`, 1)).status).toBe(200);
    // A current document still takes one.
    await addFile(hr, { record, recordType });
    expect((await hr.command(`${path}/archive`, 2)).status).toBe(200);

    await expect(addFile(hr, { record, recordType })).rejects.toMatchObject(sqlState('AT003'));
    await expect(move(hr, pending, 'quarantined')).rejects.toMatchObject(sqlState('AT003'));
  });
});

describe('how a file changes', () => {
  it('moves only along the transitions of the application', async () => {
    const differs: string[] = [];
    for (const from of ATTACHMENT_STATUSES) {
      for (const to of ATTACHMENT_STATUSES.filter((status) => status !== from)) {
        const file = await addFile(hr);
        // Puts the row in `from` past the guard, which is what is under test.
        await world.run(`alter table prv_attachments disable trigger prv_attachments_guard`);
        await world.run(`update prv_attachments set status = $2, sha256 = $3 where id = $1`, [
          file,
          from,
          HASH,
        ]);
        await world.run(`alter table prv_attachments enable trigger prv_attachments_guard`);
        const moved = await move(hr, file, to).then(
          () => true,
          () => false,
        );
        if (moved !== canTransition(from, to)) differs.push(`${from} to ${to}`);
      }
    }
    expect(differs).toEqual([]);
  });

  it.each([
    ['name', sql`original_filename = 'other.pdf'`],
    ['parent', sql`record_id = gen_random_uuid()`],
    ['key', sql`storage_key = 'k/elsewhere'`],
    ['hash', sql`sha256 = ${'b'.repeat(64)}`],
  ])('never changes its %s once added', async (_what, set) => {
    const file = await addFile(hr);

    await expect(
      as(hr, sql`update prv_attachments set ${set} where id = ${file}`),
    ).rejects.toMatchObject(sqlState('AT001'));
  });

  it('is never deleted by the application', async () => {
    const file = await addFile(hr);

    await expect(as(hr, sql`delete from prv_attachments where id = ${file}`)).rejects.toMatchObject(
      sqlState('42501'),
    );
  });
});

describe('a record that goes', () => {
  it('takes its files with it, and no file joins it after', async () => {
    const record = await companyDocument();
    const pending = await addFile(hr, { record });
    const clean = await addFile(hr, { record });
    await move(hr, clean, 'quarantined');
    await move(hr, clean, 'clean');

    const removed = await hr.call('DELETE', hr.path(`company-documents/${record}`), {
      'if-match': '"1"',
    });

    expect(removed.status, removed.text).toBe(200);
    expect([await statusOf(pending), await statusOf(clean)]).toEqual(['deleted', 'deleted']);
    await expect(addFile(hr, { record })).rejects.toMatchObject(sqlState('AT003'));
  });

  it('takes no upload that was started before it went', async () => {
    const record = await companyDocument();
    const pending = await addFile(hr, { record });
    // As if the removal had not seen the row: the confirmation still asks for the parent.
    await world.run(`alter table company_document disable trigger company_document_files_follow`);
    await hr.call('DELETE', hr.path(`company-documents/${record}`), { 'if-match': '"1"' });
    await world.run(`alter table company_document enable trigger company_document_files_follow`);

    await expect(move(hr, pending, 'quarantined')).rejects.toMatchObject(sqlState('AT003'));
  });
});

describe('the sweeper of abandoned uploads', () => {
  it('closes a pending private file, and no confirmed one', async () => {
    const pending = await addFile(hr);
    const confirmed = await addFile(hr);
    await move(hr, confirmed, 'quarantined');
    const sweeper = world.fixture.createSweeperDatabase(1);

    const close = (id: string) =>
      sweeper.client.execute(
        sql`update prv_attachments set status = 'deleted', row_version = row_version + 1
          where id = ${id}`,
      );

    expect((await close(pending)).rowCount).toBe(1);
    expect((await close(confirmed)).rowCount).toBe(0);
    expect(await statusOf(pending)).toBe('deleted');
  });
});
