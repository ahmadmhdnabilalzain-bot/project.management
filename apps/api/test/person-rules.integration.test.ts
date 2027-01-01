import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { personRecords } from '../src/platform/database/schema/index.js';
import {
  type PersonDocumentFixture,
  startPersonDocumentFixture,
  USER_ID,
} from './support/person-document-fixture.js';
import { type Appointment, refusal } from './support/roster-fixture.js';

// P-PERSONRULES: a worker always has a person record, and a person has one current document of a
// type unless several are normal.

const MAIN: Appointment = { partyType: 'main_contractor' };

let fixture: PersonDocumentFixture;
let A: string;

beforeAll(async () => {
  fixture = await startPersonDocumentFixture();
  A = await fixture.company(MAIN);
});

afterAll(async () => {
  await fixture.postgres.stop();
});

describe('a new worker', () => {
  const recordsOf = (workerId: string) =>
    fixture.admin.select().from(personRecords).where(eq(personRecords.workerId, workerId));

  it('has a record at once, held and employed as the worker is, with nothing guessed', async () => {
    const sub = await fixture.company({
      partyType: 'domestic_subcontractor',
      accessMode: 'record_only',
    });

    const workerId = await fixture.addWorker(A, sub);

    expect(await recordsOf(workerId)).toMatchObject([
      {
        ownerOrgId: A,
        employerOrgId: sub,
        subjectKind: 'worker',
        status: 'active',
        staffRoleId: null,
        emirateProfile: null,
        residencyRegime: null,
      },
    ]);
  });

  it('is completed by the holder, one detail at a time', async () => {
    const workerId = await fixture.addWorker(A, A);

    await fixture.asCompany(A, (transaction) =>
      transaction
        .update(personRecords)
        .set({ emirateProfile: 'dubai' })
        .where(eq(personRecords.workerId, workerId)),
    );

    expect(await recordsOf(workerId)).toMatchObject([{ emirateProfile: 'dubai' }]);
  });
});

describe('the current document of a type', () => {
  const create = (personId: string, code = 'P-PASSPORT', change = {}) => {
    // A certificate or a training record of these types has no number.
    const numberless = code.startsWith('C-') || code === 'P-SAFETYTRAIN';
    return fixture.createDocument(A, personId, {
      documentTypeId: fixture.typeId(code),
      ...(numberless ? { numberEnc: null, numberMask: null } : {}),
      ...change,
    });
  };
  const submit = (id: string) => fixture.submitDocument(A, id);
  const current = async (personId: string, code?: string) => {
    const id = await create(personId, code);
    await submit(id);
    return id;
  };

  it('is one: a second is refused when it is submitted, not when it is drafted', async () => {
    const personId = await fixture.person(A);
    await current(personId);
    const second = await create(personId);

    expect(await refusal(submit(second))).toBe('person_document_one_current');
  });

  it('is replaced by its renewal', async () => {
    const personId = await fixture.person(A);
    const old = await current(personId);
    const next = await create(personId, 'P-PASSPORT', { supersedesId: old });

    await expect(submit(next)).resolves.toHaveLength(1);
  });

  it('can be another once the old one is archived', async () => {
    const personId = await fixture.person(A);
    const old = await current(personId);
    await fixture.changeDocument(A, old, { state: 'archived' });

    await expect(current(personId)).resolves.toEqual(expect.any(String));
  });

  it('is counted for each person and each type', async () => {
    const [one, two] = [await fixture.person(A), await fixture.person(A)];
    await current(one);

    await expect(current(two)).resolves.toEqual(expect.any(String));
    await expect(current(one, 'P-EID')).resolves.toEqual(expect.any(String));
  });

  it.each(['C-FIRSTAID', 'P-SAFETYTRAIN'])('may be several of %s', async (code) => {
    const personId = await fixture.person(A);
    await current(personId, code);

    await expect(current(personId, code)).resolves.toEqual(expect.any(String));
  });

  it('waits for another one being submitted, and then sees it', async () => {
    const personId = await fixture.person(A);
    const [first, second] = [await create(personId), await create(personId)];
    const changer = await fixture.postgres.adminPool.connect();
    try {
      await changer.query('begin');
      await changer.query(
        `update person_document set state = 'submitted', submitted_by_user_id = $2 where id = $1`,
        [first, USER_ID],
      );
      const progress = { settled: false };
      const outcome = refusal(submit(second)).finally(() => (progress.settled = true));
      // Until the write waits on the person, or finishes without waiting.
      for (;;) {
        const { rows } = await fixture.postgres.adminPool.query(
          "select 1 from pg_stat_activity where wait_event_type = 'Lock'",
        );
        if (progress.settled || rows.length > 0) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await changer.query('commit');

      expect(await outcome).toBe('person_document_one_current');
    } finally {
      await changer.query('rollback');
      changer.release();
    }
  });
});
