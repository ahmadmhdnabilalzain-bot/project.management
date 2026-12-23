import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { sealDocumentNumber } from '../src/modules/staff-documents/person-document-number.js';
import { ColumnEncryption } from '../src/platform/crypto/column-encryption.js';
import { DevelopmentKeyPort } from '../src/platform/crypto/development-key-port.js';
import { DrizzlePersonDataKeyStore } from '../src/platform/crypto/person-data-key-store.js';
import { PersonDataKeys } from '../src/platform/crypto/person-data-keys.js';
import {
  documentTypes,
  personDocuments,
  personRecords,
} from '../src/platform/database/schema/index.js';
import {
  type PersonDocumentFixture,
  sealed,
  startPersonDocumentFixture,
  USER_ID,
} from './support/person-document-fixture.js';
import { type Appointment, refusal } from './support/roster-fixture.js';

// `person_record` and `person_document` (M11-2a): private to the holding company, and the life of a
// document. Each policy, trigger condition, key, check and grant has a case that fails without it.

const MAIN: Appointment = { partyType: 'main_contractor' };
const SUB: Appointment = { partyType: 'domestic_subcontractor', accessMode: 'record_only' };
const PERMISSION_DENIED = '42501';

let fixture: PersonDocumentFixture;
let A: string;
let B: string;
let ALI: string;

beforeAll(async () => {
  fixture = await startPersonDocumentFixture();
  A = await fixture.company(MAIN);
  B = await fixture.company({ partyType: 'enabling_contractor' });
  ALI = await fixture.person(A);
});

afterAll(async () => {
  await fixture.postgres.stop();
});

const create = (change = {}, personId = ALI) => fixture.createDocument(A, personId, change);
const change = (id: string, set: object) => fixture.changeDocument(A, id, set);
const submit = (id: string) => fixture.submitDocument(A, id);
const submitted = async (values = {}, personId = ALI) => {
  // One current document for each person and type: the one a test left before goes first.
  await fixture.postgres.adminPool.query(
    `update person_document set state = 'archived' where person_id = $1 and state = 'submitted'`,
    [personId],
  );
  const id = await create(values, personId);
  await submit(id);
  return id;
};
const offboard = (personId: string) =>
  fixture.admin
    .update(personRecords)
    .set({ status: 'offboarded', offboardedAt: new Date(), endOfServiceAt: '2026-03-01' })
    .where(eq(personRecords.id, personId));

describe('two companies', () => {
  it('shows a person and their documents to the holder and to nobody else', async () => {
    const id = await create();
    const counts = (org: string) =>
      fixture.asCompany(org, async (transaction) => [
        (await transaction.select().from(personRecords).where(eq(personRecords.id, ALI))).length,
        (await transaction.select().from(personDocuments).where(eq(personDocuments.id, id))).length,
      ]);

    expect(await counts(A)).toEqual([1, 1]);
    expect(await counts(B)).toEqual([0, 0]);
    const unbound = await fixture.database.withTenant(fixture.tenantId, async (transaction) => [
      (await transaction.select().from(personRecords)).length,
      (await transaction.select().from(personDocuments)).length,
    ]);
    expect(unbound).toEqual([0, 0]);
  });

  it('shows nothing to another tenant', async () => {
    await create();

    const rows = await fixture.database.withScope(
      { tenantId: randomUUID(), partyOrgId: A },
      async (transaction) => [
        (await transaction.select().from(personRecords)).length,
        (await transaction.select().from(personDocuments)).length,
      ],
    );

    expect(rows).toEqual([0, 0]);
  });

  it('changes nothing of another company', async () => {
    const id = await create();

    expect(await fixture.changeDocument(B, id, { issuingBody: 'x' })).toEqual([]);
    const moved = await fixture.asCompany(B, (transaction) =>
      transaction
        .update(personRecords)
        .set({ emirateProfile: 'other' })
        .where(eq(personRecords.id, ALI))
        .returning(),
    );
    expect(moved).toEqual([]);
  });

  it('writes no person and no document for another holder', async () => {
    const workerId = await fixture.bareWorker(A);
    const person = fixture.insertPerson(B, fixture.personValues(A, A, { workerId }));
    expect(await refusal(person)).toBe(PERMISSION_DENIED);

    const userId = await fixture.member(A);
    const userPerson = fixture.insertPerson(B, fixture.personValues(A, A, { userId }));
    expect(await refusal(userPerson)).toBe(PERMISSION_DENIED);
  });

  it('adds no document to a person of another company', async () => {
    const own = fixture.createDocument(B, ALI);

    expect(await refusal(own)).toBe('person_document_person');
  });
});

describe('a person record', () => {
  it('is held by the main contractor for a record-only employer, as the worker is', async () => {
    const sub = await fixture.company(SUB);

    await expect(fixture.person(A, sub)).resolves.toEqual(expect.any(String));
  });

  it('takes its holder and employer from the worker', async () => {
    const workerId = await fixture.bareWorker(A);
    const sub = await fixture.company(SUB);

    const work = fixture.insertPerson(A, fixture.personValues(A, sub, { workerId }));

    expect(await refusal(work)).toBe('person_record_worker_fk');
  });

  it('is made for a member of the company only, employed by it', async () => {
    const userId = await fixture.member(A);
    await expect(
      fixture.insertPerson(A, fixture.personValues(A, A, { userId })),
    ).resolves.toBeDefined();

    const stranger = await fixture.member(B);
    const other = fixture.insertPerson(A, fixture.personValues(A, A, { userId: stranger }));
    expect(await refusal(other)).toBe('person_record_member');

    const sub = await fixture.company(SUB);
    const second = await fixture.member(A);
    const lent = fixture.insertPerson(A, fixture.personValues(A, sub, { userId: second }));
    expect(await refusal(lent)).toBe('person_record_member');
  });

  it('is one per person and holder', async () => {
    const workerId = await fixture.bareWorker(A);
    await fixture.insertPerson(A, fixture.personValues(A, A, { workerId }));
    const again = fixture.insertPerson(A, fixture.personValues(A, A, { workerId }));
    expect(await refusal(again)).toBe('person_record_worker_unique');

    const userId = await fixture.member(A);
    await fixture.insertPerson(A, fixture.personValues(A, A, { userId }));
    const twice = fixture.insertPerson(A, fixture.personValues(A, A, { userId }));
    expect(await refusal(twice)).toBe('person_record_user_unique');
  });

  it('starts active', async () => {
    const workerId = await fixture.bareWorker(A);
    const work = fixture.insertPerson(
      A,
      fixture.personValues(
        A,
        A,
        { workerId },
        {
          status: 'offboarded',
          offboardedAt: new Date(),
          endOfServiceAt: '2026-01-01',
        },
      ),
    );

    expect(await refusal(work)).toBe('person_record_state');
  });

  it('no longer changes once offboarded', async () => {
    const personId = await fixture.person(A);
    await offboard(personId);

    const work = fixture.asCompany(A, (transaction) =>
      transaction
        .update(personRecords)
        .set({ emirateProfile: 'other' })
        .where(eq(personRecords.id, personId)),
    );

    expect(await refusal(work)).toBe('person_record_state');
  });

  it.each([
    'owner_org_id',
    'employer_org_id',
    'subject_kind',
    'user_id',
    'worker_id',
    'status',
    'offboarded_at',
    'end_of_service_at',
    'is_synthetic',
    'created_by',
    'tenant_id',
  ])('lets the application never change %s', async (column) => {
    const work = fixture.asCompany(A, (transaction) =>
      transaction.execute(
        sql`update person_record set ${sql.identifier(column)} = ${sql.identifier(column)}
          where id = ${ALI}`,
      ),
    );

    expect(await refusal(work)).toBe(PERMISSION_DENIED);
  });
});

describe('the document type', () => {
  it.each(['O-ISO', 'P-INDUCTION'])('refuses the type %s', async (code) => {
    const work = create({ documentTypeId: fixture.typeId(code) });

    expect(await refusal(work)).toBe('person_document_type');
  });

  it('copies health from the type, whatever the writer says', async () => {
    const medical = await create({
      documentTypeId: fixture.typeId('P-MEDFIT'),
      numberEnc: null,
      numberMask: null,
      health: false,
    });
    const passport = await create({ health: true });

    expect((await fixture.readDocument(medical))?.health).toBe(true);
    expect((await fixture.readDocument(passport))?.health).toBe(false);
  });

  it('takes no number for a type that has none', async () => {
    const { rows } = await fixture.postgres.adminPool.query<{ id: string }>(
      `select id from document_type where subject_kind = 'person' and not has_number limit 1`,
    );

    const work = create({ documentTypeId: rows[0]?.id ?? '' });

    expect(await refusal(work)).toBe('person_document_number_not_taken');
  });

  it('refuses a new document of a type switched off, and still renews one', async () => {
    const source = await submitted();
    const type = eq(documentTypes.id, fixture.typeId('P-PASSPORT'));
    await fixture.admin.update(documentTypes).set({ active: false }).where(type);
    try {
      expect(await refusal(create())).toBe('person_document_type');
      await expect(create({ supersedesId: source })).resolves.toEqual(expect.any(String));
    } finally {
      await fixture.admin.update(documentTypes).set({ active: true }).where(type);
    }
  });
});

describe('the number', () => {
  it.each([
    ['as text', Buffer.from('A1234567 and enough further characters to be long')],
    ['cut short', Buffer.from([1, 2, 3])],
  ])('is never stored %s', async (_how, numberEnc) => {
    expect(await refusal(create({ numberEnc }))).toBe('person_document_number_sealed');
  });

  it.each(['A1234567', '••••12345'])('is never stored as the mask %s', async (numberMask) => {
    expect(await refusal(create({ numberMask }))).toBe('person_document_mask_shape');
  });

  it('has a mask exactly when it is there', async () => {
    expect(await refusal(create({ numberMask: null }))).toBe('person_document_number_has_mask');
    expect(await refusal(create({ numberEnc: null }))).toBe('person_document_number_has_mask');
  });

  it('is needed to submit, when the type requires it', async () => {
    const id = await create({ numberEnc: null, numberMask: null }, await fixture.person(A));

    expect(await refusal(submit(id))).toBe('person_document_number_required');
  });

  it('is gone from a draft that is removed', async () => {
    const id = await create();

    await change(id, { deletedAt: new Date() });

    expect(await fixture.readDocument(id)).toMatchObject({ numberEnc: null, numberMask: null });
  });

  it('is sealed under the person’s own key, which another company cannot reach', async () => {
    const logger = { info: vi.fn(), debug: vi.fn(), error: vi.fn() };
    const keys = new PersonDataKeys(
      new DevelopmentKeyPort(new Uint8Array(32).fill(7)),
      new DrizzlePersonDataKeyStore(),
      logger,
    );
    const encryption = new ColumnEncryption(keys, logger);
    const documentId = randomUUID();
    const columns = await fixture.asCompany(A, (transaction) =>
      sealDocumentNumber(encryption, transaction, {
        personId: ALI,
        documentId,
        number: 'X7731905',
      }),
    );
    await create({ id: documentId, ...columns });

    const stored = await fixture.readDocument(documentId);
    expect(stored?.numberMask).toBe('••••1905');
    expect(Buffer.from(stored?.numberEnc ?? []).includes('X7731905')).toBe(false);
    const open = (org: string) =>
      fixture.asCompany(org, (transaction) =>
        encryption.decryptText(transaction, {
          subjectId: ALI,
          envelope: stored?.numberEnc ?? new Uint8Array(),
          binding: { table: 'person_document', column: 'number_enc', rowId: documentId },
        }),
      );
    expect(await open(A)).toBe('X7731905');
    await expect(open(B)).rejects.toMatchObject({ reason: 'DATA_KEY_NOT_FOUND' });
  });
});

describe('the life cycle of a document', () => {
  it.each([
    ['submitted', { state: 'submitted', submittedBy: USER_ID, submittedAt: new Date() }],
    ['in another state', { state: 'archived' }],
    ['removed already', { deletedAt: new Date() }],
    ['with a submitter', { submittedBy: USER_ID }],
    ['with a submission time', { submittedAt: new Date() }],
  ])('cannot be created %s', async (_how, values) => {
    expect(await refusal(create(values))).toBe('person_document_state');
  });

  it('is added to no offboarded person, and submitted for none', async () => {
    const personId = await fixture.person(A);
    const draft = await create({}, personId);
    await offboard(personId);

    expect(await refusal(create({}, personId))).toBe('person_document_offboarded');
    expect(await refusal(submit(draft))).toBe('person_document_offboarded');
  });

  it('waits for an offboarding under way, and then sees it', async () => {
    const personId = await fixture.person(A);
    const changer = await fixture.postgres.adminPool.connect();
    try {
      await changer.query('begin');
      await changer.query(
        `update person_record set status = 'offboarded', offboarded_at = now(),
           end_of_service_at = '2026-03-01' where id = $1`,
        [personId],
      );
      const progress = { settled: false };
      const outcome = refusal(create({}, personId)).finally(() => (progress.settled = true));
      // Until the write waits on the changed row, or finishes without waiting.
      for (;;) {
        const { rows } = await fixture.postgres.adminPool.query(
          "select 1 from pg_stat_activity where wait_event_type = 'Lock'",
        );
        if (progress.settled || rows.length > 0) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await changer.query('commit');

      expect(await outcome).toBe('person_document_offboarded');
    } finally {
      await changer.query('rollback');
      changer.release();
    }
  });

  it('records when it was submitted by the database clock', async () => {
    const id = await create({}, await fixture.person(A));
    await change(id, {
      state: 'submitted',
      submittedBy: USER_ID,
      submittedAt: new Date('2001-01-01T00:00:00Z'),
    });

    expect((await fixture.readDocument(id))?.submittedAt?.getUTCFullYear()).toBeGreaterThan(2001);
  });

  it('needs an expiry date to be submitted, when the type has one', async () => {
    const id = await create({ expiryDate: null }, await fixture.person(A));

    expect(await refusal(submit(id))).toBe('person_document_expiry_required');
  });

  it('refuses an expiry before the issue', async () => {
    const work = create({ issueDate: '2026-02-01', expiryDate: '2026-01-31' });

    expect(await refusal(work)).toBe('person_document_dates_ordered');
  });

  it('keeps a submitted document as it is, except the issuing body', async () => {
    const id = await submitted();

    await expect(change(id, { issuingBody: 'ICP' })).resolves.toHaveLength(1);
    for (const set of [
      { numberEnc: sealed() },
      { numberMask: '••••0000' },
      { expiryDate: '2040-01-01' },
      { issueDate: '2025-01-01' },
      { submittedBy: randomUUID() },
      { deletedAt: new Date() },
      { state: 'draft' },
    ]) {
      expect(await refusal(change(id, set))).toBe('person_document_state');
    }
  });

  it('archives a submitted document, never a draft, and then freezes it', async () => {
    const draft = await create();
    expect(await refusal(change(draft, { state: 'archived' }))).toBe('person_document_state');

    const id = await submitted();
    await change(id, { state: 'archived' });
    for (const set of [{ state: 'submitted' }, { issuingBody: 'x' }]) {
      expect(await refusal(change(id, set))).toBe('person_document_state');
    }
  });

  it('leaves a removed draft as it is', async () => {
    const id = await create();
    await change(id, { deletedAt: new Date() });

    expect(await refusal(change(id, { deletedAt: null }))).toBe('person_document_state');
    expect(await refusal(submit(id))).toBe('person_document_state');
  });

  it('is never deleted by the application, and neither is a person', async () => {
    const id = await create();

    const document = fixture.asCompany(A, (transaction) =>
      transaction.delete(personDocuments).where(eq(personDocuments.id, id)),
    );
    const person = fixture.asCompany(A, (transaction) =>
      transaction.delete(personRecords).where(eq(personRecords.id, ALI)),
    );

    expect(await refusal(document)).toBe(PERMISSION_DENIED);
    expect(await refusal(person)).toBe(PERMISSION_DENIED);
  });

  it.each([
    'owner_org_id',
    'person_id',
    'document_type_id',
    'supersedes_id',
    'health',
    'created_by',
    'tenant_id',
  ])('lets the application never change %s', async (column) => {
    const id = await create();
    const work = fixture.asCompany(A, (transaction) =>
      transaction.execute(
        sql`update person_document set ${sql.identifier(column)} = ${sql.identifier(column)}
          where id = ${id}`,
      ),
    );

    expect(await refusal(work)).toBe(PERMISSION_DENIED);
  });
});

describe('renewals', () => {
  it('keeps the old document current until the new one is submitted', async () => {
    const old = await submitted();
    const next = await create({ supersedesId: old });
    expect((await fixture.readDocument(old))?.state).toBe('submitted');

    await submit(next);

    expect((await fixture.readDocument(old))?.state).toBe('superseded');
  });

  it('supersedes nothing without a submitted successor', async () => {
    const old = await submitted();
    await create({ supersedesId: old });

    expect(await refusal(change(old, { state: 'superseded' }))).toBe('person_document_state');
  });

  it('renews only a current document', async () => {
    const draft = await create();
    expect(await refusal(create({ supersedesId: draft }))).toBe('person_document_not_current');
  });

  it('refuses to submit a renewal of a document archived meanwhile', async () => {
    const old = await submitted();
    const next = await create({ supersedesId: old });
    await change(old, { state: 'archived' });

    expect(await refusal(submit(next))).toBe('person_document_not_current');
  });

  it('has one renewal open at a time', async () => {
    const old = await submitted();
    await create({ supersedesId: old });

    expect(await refusal(create({ supersedesId: old }))).toBe('person_document_one_renewal');
  });

  it('renews the same type of the same person only', async () => {
    const old = await submitted();
    const other = await fixture.person(A);

    const otherType = create({ supersedesId: old, documentTypeId: fixture.typeId('P-EID') });
    expect(await refusal(otherType)).toBe('person_document_not_current');
    const otherPerson = create({ supersedesId: old }, other);
    expect(await refusal(otherPerson)).toBe('person_document_not_current');
  });
});
