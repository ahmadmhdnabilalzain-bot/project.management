import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { expiryWarningRun } from '../src/modules/staff-documents/expiry/expiry-warning.js';
import { dubaiDateOf } from '../src/platform/calendar/civil-date.js';
import { Outbox } from '../src/platform/events/outbox.js';
import { recordingLogger } from './events/support.js';
import {
  type Company,
  type CompanyPapers,
  NAME,
  NUMBER,
  startCompanyPapers,
} from './support/company-papers.js';

/**
 * The PRO cases of a company through real sessions (staff documents design section 6). HR asks,
 * the PRO works the case and reads only the papers it names, and no other company learns of it.
 */
let world: CompanyPapers;
let hr: Company;
let pro: Company;
let otherPro: Company;

type Reply = Awaited<ReturnType<Company['get']>>;
interface Case {
  readonly id: string;
  readonly status: string;
  readonly rowVersion: number;
  readonly requestedAction: string;
  readonly targetDate: string | null;
  readonly personName: string | null;
  readonly assignedProUserId: string | null;
  readonly items: readonly {
    readonly id: string;
    readonly documentId: string;
    readonly role: string;
  }[];
  readonly timeline: readonly { readonly kind: string; readonly note: string | null }[];
  readonly data: readonly Case[];
}
const asCase = (reply: Reply) => reply.body as unknown as Case;

const colleague = async (of: Company, role?: string): Promise<Company> => {
  const made = await world.people.colleague(world.projectId, of.who);
  if (role !== undefined) {
    await world.run(
      `insert into organisation_member_roles (tenant_id, membership_id, role_key)
       select tenant_id, id, $2 from memberships where user_id = $1`,
      [made.userId, role],
    );
  }
  return world.browserOf(made);
};

interface Paper {
  readonly personId: string;
  readonly documentId: string;
  readonly base: string;
}

async function newPaper(code = 'P-EID', expiryDate = '2031-03-15'): Promise<Paper> {
  const { id: personId } = await world.newPerson(hr);
  return { personId, ...(await addPaper(personId, code, expiryDate)) };
}

async function addPaper(personId: string, code: string, expiryDate = '2031-03-15') {
  const base = `people/${personId}/documents`;
  const documentId = await world.submitted(hr, base, {
    documentTypeId: await world.typeId(code),
    number: NUMBER,
    issueDate: '2026-01-01',
    expiryDate,
  });
  return { documentId, base };
}

const share = (paper: Pick<Paper, 'base' | 'documentId'>, body: object = {}, by = hr) =>
  by.post(`${paper.base}/${paper.documentId}/share-with-pro`, body);

const move = (
  by: Company,
  of: Pick<Case, 'id' | 'rowVersion'>,
  command: string,
  note?: string,
  key: string = randomUUID(),
) =>
  by.call(
    'POST',
    by.path(`pro-cases/${of.id}/commands/${command}`),
    { 'idempotency-key': `"${key}"`, 'if-match': `"${String(of.rowVersion)}"` },
    note === undefined ? {} : { note },
  );

const read = async (by: Company, id: string) => {
  const reply = await by.get(`pro-cases/${id}`);
  expect(reply.status, reply.text).toBe(200);
  return asCase(reply);
};

/** The expiry warning job, as it runs on a given day. */
const warnAt = (at: string) =>
  expiryWarningRun({
    database: world.database,
    outbox: new Outbox(),
    logger: recordingLogger(),
    now: () => new Date(at),
  })({
    signal: new AbortController().signal,
    state: { read: () => Promise.resolve(undefined), write: () => Promise.resolve() },
  });

const warnings = async (paper: Pick<Paper, 'documentId'>): Promise<number> =>
  Number(
    await world.scalar(
      `select count(*) as value from outbox_event
        where event_type = 'compliance.expiry_alert_due.v1' and payload->>'document_id' = $1`,
      [paper.documentId],
    ),
  );

const opened = async (paper: Paper, body: object = {}) => {
  const reply = await share(paper, body);
  expect(reply.status, reply.text).toBe(201);
  return asCase(reply);
};

beforeAll(async () => {
  world = await startCompanyPapers();
  hr = await world.signedIn(['hr_officer']);
});

afterAll(() => world.stop());

describe('before anybody holds the PRO role', () => {
  it('a share opens nothing', async () => {
    const reply = await share(await newPaper());

    expect(reply.status, reply.text).toBe(422);
    expect(reply.body.code).toBe('PRO_ROLE_REQUIRED');
    expect(await world.scalar('select count(*) as value from pro_case')).toBe('0');
  });
});

describe('with a PRO in the company', () => {
  beforeAll(async () => {
    pro = await colleague(hr, 'pro');
    otherPro = await colleague(hr, 'pro');
  });

  it('opens one case for a person and action, and later papers join it', async () => {
    const paper = await newPaper();
    const made = await opened(paper, { note: 'Renew before the site audit' });
    expect(made).toMatchObject({
      status: 'open',
      requestedAction: 'renew_emirates_id',
      targetDate: '2031-03-01',
      personName: NAME,
      companyName: await world.scalar(
        'select legal_name_en as value from organisations where id = $1',
        [hr.who.organisationId],
      ),
      assignedProUserId: null,
      assignedProName: null,
    });

    const again = await share(paper);
    expect([again.status, again.body.id], again.text).toEqual([200, made.id]);

    const visa = await addPaper(paper.personId, 'P-RESVISA');
    const joined = await share(visa, { requestedAction: 'renew_emirates_id' });
    expect([joined.status, joined.body.id], joined.text).toEqual([200, made.id]);

    const detail = await read(hr, made.id);
    expect(detail.items.map((item) => item.documentId).sort()).toEqual(
      [paper.documentId, visa.documentId].sort(),
    );
    expect(detail.timeline.map((line) => line.kind)).toEqual(['created', 'item_added']);
    expect(detail.timeline[0]?.note).toBe('Renew before the site audit');
  });

  it('keeps a note sent with a paper the case already names', async () => {
    const paper = await newPaper();
    const made = await opened(paper);

    const again = await share(paper, { note: 'The old one is lost' });
    const silent = await share(paper);

    expect([again.status, silent.status], again.text).toEqual([200, 200]);
    const { timeline } = await read(hr, made.id);
    expect(timeline.map((line) => [line.kind, line.note])).toEqual([
      ['created', null],
      ['note_added', 'The old one is lost'],
    ]);
  });

  it('answers a repeated share with the first reply', async () => {
    const paper = await newPaper();
    const key = randomUUID();
    const url = `${paper.base}/${paper.documentId}/share-with-pro`;

    const first = await hr.post(url, {}, key);
    const second = await hr.post(url, {}, key);

    expect([first.status, second.status, second.body.id]).toEqual([201, 201, first.body.id]);
  });

  it('takes no draft, and no paper of another person on the path', async () => {
    const paper = await newPaper();
    const other = await newPaper();
    const draft = await hr.post(paper.base, {
      documentTypeId: await world.typeId('P-PASSPORT'),
      number: NUMBER,
      issueDate: '2026-01-01',
      expiryDate: '2031-01-01',
    });

    const ofDraft = await share({ base: paper.base, documentId: draft.body.id });
    expect([ofDraft.status, ofDraft.body.code], ofDraft.text).toEqual([
      422,
      'DOCUMENT_STATE_INVALID',
    ]);
    const crossed = await share({ base: paper.base, documentId: other.documentId });
    expect(crossed.status, crossed.text).toBe(404);
  });

  it('gives the PRO the mask of what the case names, and audits the reading', async () => {
    const paper = await newPaper();
    const made = await opened(paper);

    const reply = await pro.get(`pro-cases/${made.id}`);

    expect(reply.status, reply.text).toBe(200);
    expect(reply.text).toContain(paper.documentId);
    expect(reply.text).not.toContain(NUMBER);
    const views = await world.scalar(
      `select count(*) as value from audit_event
        where action = 'pro_case.viewed' and record_id = $1 and actor_id = $2`,
      [made.id, pro.who.userId],
    );
    expect(views).toBe('1');
    const list = await pro.get('pro-cases?status=open');
    expect(asCase(list).data.map((row) => row.id)).toContain(made.id);
  });

  it('opens no paper to the PRO by the document routes', async () => {
    const paper = await newPaper();
    await opened(paper);

    for (const url of [paper.base, `${paper.base}/${paper.documentId}`, 'people']) {
      const reply = await pro.get(url);
      expect([url, reply.status]).toEqual([url, 404]);
    }
  });

  it('lets the PRO work the case to its end, once the renewal is on record', async () => {
    const paper = await newPaper();
    let row = await opened(paper);

    const early = await move(pro, row, 'submit-to-authority');
    expect(early.body.code, early.text).toBe('PRO_CASE_STATE_INVALID');

    for (const [command, note, status] of [
      ['start', undefined, 'in_progress'],
      ['block', 'Passport is with the employee', 'blocked'],
      ['resume', undefined, 'in_progress'],
      ['submit-to-authority', undefined, 'submitted_to_authority'],
    ] as const) {
      const reply = await move(pro, row, command, note);
      expect(reply.status, reply.text).toBe(200);
      row = asCase(reply);
      expect(row.status).toBe(status);
    }
    expect(row.assignedProUserId).toBe(pro.who.userId);
    const proName = await world.scalar('select display_name as value from users where id = $1', [
      pro.who.userId,
    ]);
    const seen = (await read(hr, row.id)) as unknown as {
      assignedProName: string;
      timeline: { actorName: string }[];
    };
    expect(seen.assignedProName).toBe(proName);
    expect(seen.timeline.at(-1)?.actorName).toBe(proName);
    const taken = await otherPro.get(`pro-cases/${row.id}`);
    expect(taken.status).toBe(404);

    const missing = await move(pro, row, 'complete');
    expect(missing.body.code, missing.text).toBe('PRO_RENEWAL_MISSING');

    const renewal = await hr.command(`${paper.base}/${paper.documentId}/renewals`, 2);
    expect(renewal.status, renewal.text).toBe(201);
    const patched = await hr.patch(`${paper.base}/${renewal.body.id}`, 1, {
      number: NUMBER,
      issueDate: '2026-12-01',
      expiryDate: '2033-01-01',
    });
    expect(patched.status, patched.text).toBe(200);
    const submitted = await hr.command(`${paper.base}/${renewal.body.id}/submit`, 2);
    expect(submitted.status, submitted.text).toBe(200);

    const done = await move(pro, row, 'complete');
    expect([done.status, asCase(done).status], done.text).toEqual([200, 'completed']);

    // The access ends with the case: the PRO keeps the line of it, not the papers.
    expect((await read(pro, row.id)).items).toEqual([]);
    expect((await read(hr, row.id)).items.map((item) => item.role).sort()).toEqual([
      'renewal',
      'subject',
    ]);
    const closed = await move(hr, asCase(done), 'cancel', 'Too late');
    expect(closed.body.code, closed.text).toBe('PRO_CASE_STATE_INVALID');
  });

  const workedToTheEnd = async (row: Case) => {
    const started = await move(pro, row, 'start');
    expect(started.status, started.text).toBe(200);
    return move(pro, asCase(started), 'complete');
  };

  it('opens a passport case as a renewal, which needs the renewed passport', async () => {
    const row = await opened(await newPaper('P-PASSPORT'));

    expect(row.requestedAction).toBe('renew_passport');
    const done = await workedToTheEnd(row);
    expect(done.body.code, done.text).toBe('PRO_RENEWAL_MISSING');
  });

  it.each(['cancel_document', 'correct_document'])(
    'completes a %s case without a renewed paper',
    async (requestedAction) => {
      const row = await opened(await newPaper('P-PASSPORT'), { requestedAction });

      const done = await workedToTheEnd(row);

      expect([done.status, asCase(done).status], done.text).toEqual([200, 'completed']);
    },
  );

  it('stops the expiry warnings of a paper once its cancellation is done', async () => {
    const cancelled = await newPaper('P-PASSPORT', '2026-06-20');
    const kept = await newPaper('P-PASSPORT', '2026-06-20');
    const asked = await opened(cancelled, { requestedAction: 'cancel_document' });
    const corrected = await opened(kept, { requestedAction: 'correct_document' });
    // A correction done the same way leaves the paper wanted.
    expect((await workedToTheEnd(corrected)).status).toBe(200);
    // Asking is not cancelling: until it is done the paper is chased.
    await warnAt('2026-06-01T08:00:00Z');
    expect([await warnings(cancelled), await warnings(kept)]).toEqual([1, 1]);
    const done = await workedToTheEnd(asked);
    expect(done.status, done.text).toBe(200);

    // The day it expires is a new step for the paper that is still wanted.
    await warnAt('2026-06-21T08:00:00Z');
    expect([await warnings(cancelled), await warnings(kept)]).toEqual([1, 2]);
  });

  it('takes "other" only with a note, and keeps that note on the completed case', async () => {
    const paper = await newPaper('P-PASSPORT');

    const silent = await share(paper, { requestedAction: 'other' });
    expect(silent.status, silent.text).toBe(400);

    const row = await opened(paper, { requestedAction: 'other', note: 'Attest the translation' });
    const done = await workedToTheEnd(row);
    expect([done.status, asCase(done).status], done.text).toEqual([200, 'completed']);
    const seen = (await read(hr, row.id)) as unknown as { timeline: { note: string | null }[] };
    expect(seen.timeline.map((line) => line.note)).toContain('Attest the translation');
  });

  it('asks the current version and a reason, and moves once for one key', async () => {
    const row = await opened(await newPaper());

    const stale = await move(pro, { id: row.id, rowVersion: 7 }, 'start');
    expect(stale.status, stale.text).toBe(409);
    const silent = await move(pro, row, 'block');
    expect(silent.status, silent.text).toBe(400);

    const key = randomUUID();
    const first = await move(pro, row, 'start', undefined, key);
    const second = await move(pro, row, 'start', undefined, key);
    expect([first.status, second.status]).toEqual([200, 200]);
    expect((await read(hr, row.id)).timeline).toHaveLength(2);
  });

  it('lets only the PRO work a case, and only the company cancel it', async () => {
    const row = await opened(await newPaper());

    const worked = await move(hr, row, 'start');
    expect(worked.status, worked.text).toBe(403);
    const dropped = await move(pro, row, 'cancel', 'Not mine');
    expect(dropped.status, dropped.text).toBe(403);
    const asked = await share(await newPaper(), {}, pro);
    expect(asked.status, asked.text).toBe(403);

    const cancelled = await move(hr, row, 'cancel', 'Person is leaving');
    expect([cancelled.status, asCase(cancelled).status], cancelled.text).toEqual([
      200,
      'cancelled',
    ]);
  });

  it('cancels the cases of a person whose service ends', async () => {
    const paper = await newPaper();
    const row = await opened(paper);

    const ended = await hr.call(
      'POST',
      hr.path(`people/${paper.personId}/offboard`),
      { 'idempotency-key': `"${randomUUID()}"`, 'if-match': '"1"' },
      { endOfServiceAt: dubaiDateOf(new Date()) },
    );
    expect(ended.status, ended.text).toBe(200);

    expect((await read(hr, row.id)).status).toBe('cancelled');
  });

  it('takes a paper of the company, for a case of the company', async () => {
    const documentId = await world.submitted(hr, 'company-documents', {
      companyOrganisationId: hr.who.organisationId,
      documentTypeId: await world.typeId('O-CLASS-DM'),
      referenceNo: '999-CLASS-002',
      issueDate: '2026-01-01',
      expiryDate: '2031-01-01',
    });

    const row = await opened({ base: 'company-documents', documentId, personId: '' });

    expect(row).toMatchObject({ requestedAction: 'renew_company_document', personName: null });
    const detail = await read(pro, row.id);
    expect(detail.items.map((item) => item.documentId)).toEqual([documentId]);
  });

  it('pages through the list, soonest target first', async () => {
    const all: Case[] = [];
    let cursor: string | null = null;
    do {
      const reply: Reply = await hr.get(`pro-cases?limit=2${cursor ? `&cursor=${cursor}` : ''}`);
      expect(reply.status, reply.text).toBe(200);
      all.push(...asCase(reply).data);
      cursor = (reply.body as unknown as { page: { nextCursor: string | null } }).page.nextCursor;
    } while (cursor !== null);

    const total = await world.scalar(
      'select count(*) as value from pro_case where owner_org_id = $1',
      [hr.who.organisationId],
    );
    expect(new Set(all.map((row) => row.id)).size).toBe(Number(total));
    const targets = all.map((row) => row.targetDate ?? '9999-12-31');
    expect(targets).toEqual([...targets].sort());
  });

  it('takes no health paper, which HR renews itself', async () => {
    const { id: personId } = await world.newPerson(hr);
    const base = `people/${personId}/documents`;
    const documentId = await world.submitted(hr, base, {
      documentTypeId: await world.typeId('P-MEDFIT'),
      issueDate: '2026-01-01',
      expiryDate: '2031-01-01',
    });

    const reply = await share({ base, documentId });

    expect([reply.status, reply.body.code], reply.text).toEqual([
      422,
      'DOCUMENT_TYPE_NOT_APPLICABLE',
    ]);
  });

  const takeOff = (
    by: Company,
    of: Pick<Case, 'id' | 'rowVersion'>,
    itemId: string,
    reason: string,
  ) =>
    by.call(
      'POST',
      by.path(`pro-cases/${of.id}/items/${itemId}/removal`),
      { 'idempotency-key': `"${randomUUID()}"`, 'if-match': `"${String(of.rowVersion)}"` },
      { reason },
    );

  const itemOf = (detail: Case, documentId: string) => {
    const found = detail.items.find((item) => item.documentId === documentId);
    if (found === undefined) throw new Error('The paper is not on the case.');
    return found.id;
  };

  /** HR renews a paper and submits the renewal. */
  const renewed = async (paper: Pick<Paper, 'base' | 'documentId'>) => {
    const renewal = await hr.command(`${paper.base}/${paper.documentId}/renewals`, 2);
    expect(renewal.status, renewal.text).toBe(201);
    const patched = await hr.patch(`${paper.base}/${renewal.body.id}`, 1, {
      number: NUMBER,
      issueDate: '2026-12-01',
      expiryDate: '2033-01-01',
    });
    expect(patched.status, patched.text).toBe(200);
    const submitted = await hr.command(`${paper.base}/${renewal.body.id}/submit`, 2);
    expect(submitted.status, submitted.text).toBe(200);
    return renewal.body.id;
  };

  /** A started case of one person that names two papers. */
  const twoPapers = async () => {
    const eid = await newPaper();
    const visa = await addPaper(eid.personId, 'P-RESVISA');
    const made = await opened(eid);
    const joined = await share(visa, { requestedAction: 'renew_emirates_id' });
    expect(joined.status, joined.text).toBe(200);
    const started = await move(pro, made, 'start');
    expect(started.status, started.text).toBe(200);
    return { eid, visa, row: asCase(started) };
  };

  it('chases a paper taken off a cancellation, and stops for a company paper on one', async () => {
    const dropped = await newPaper('P-EID', '2026-06-20');
    const cancelled = await addPaper(dropped.personId, 'P-PASSPORT', '2026-06-20');
    const row = await opened(dropped, { requestedAction: 'cancel_document' });
    expect((await share(cancelled, { requestedAction: 'cancel_document' })).status).toBe(200);
    const companyPaper = {
      base: 'company-documents',
      personId: '',
      documentId: await world.submitted(hr, 'company-documents', {
        companyOrganisationId: hr.who.organisationId,
        documentTypeId: await world.typeId('O-DCD'),
        referenceNo: '999-DCD-020',
        issueDate: '2026-01-01',
        expiryDate: '2026-06-20',
      }),
    };
    const ofCompany = await opened(companyPaper, { requestedAction: 'cancel_document' });
    const detail = await read(hr, row.id);
    const taken = await takeOff(hr, row, itemOf(detail, dropped.documentId), 'Keep this one');
    expect(taken.status, taken.text).toBe(200);
    for (const each of [asCase(taken), ofCompany]) {
      expect((await workedToTheEnd(each)).status).toBe(200);
    }

    await warnAt('2026-06-01T08:00:00Z');

    const seen = [dropped, cancelled, companyPaper].map((paper) => warnings(paper));
    expect(await Promise.all(seen)).toEqual([1, 0, 0]);
  });

  it('chases the renewed paper that a cancellation case was given', async () => {
    const paper = await newPaper('P-EID', '2031-03-15');
    const row = await opened(paper, { requestedAction: 'cancel_document' });
    const started = await move(pro, row, 'start');
    const subject = itemOf(await read(hr, row.id), paper.documentId);
    const upload = await pro.post(`pro-cases/${row.id}/items/${subject}/person-renewal`, {
      number: NUMBER,
      issueDate: '2026-01-02',
      expiryDate: '2026-06-20',
    });
    expect(upload.status, upload.text).toBe(201);
    const detail = await read(hr, row.id);
    const renewal = detail.items.find((item) => item.role === 'renewal')?.documentId ?? '';
    const submitted = await hr.command(`${paper.base}/${renewal}/submit`, 1);
    expect(submitted.status, submitted.text).toBe(200);
    const current = await read(hr, row.id);
    const done = await move(
      pro,
      { ...asCase(started), rowVersion: current.rowVersion },
      'complete',
    );
    expect(done.status, done.text).toBe(200);

    await warnAt('2026-06-01T08:00:00Z');

    expect(await warnings({ ...paper, documentId: renewal })).toBe(1);
  });

  it('completes a case of two papers only when each has a submitted renewal', async () => {
    const { eid, visa, row } = await twoPapers();
    await renewed(eid);

    const early = await move(pro, row, 'complete');
    expect(early.body.code, early.text).toBe('PRO_RENEWAL_MISSING');
    expect((await read(hr, row.id)).items.map((item) => item.role)).toEqual(['subject', 'subject']);

    await renewed(visa);
    const done = await move(pro, row, 'complete');
    expect([done.status, asCase(done).status], done.text).toEqual([200, 'completed']);
  });

  it('lets HR take a paper off a case, with a reason, and completes on what is left', async () => {
    const { eid, visa, row } = await twoPapers();
    await renewed(eid);
    const itemId = itemOf(await read(hr, row.id), visa.documentId);
    const files = `pro-cases/${row.id}/items/${itemId}/scans`;
    expect((await pro.get(files)).status).toBe(200);

    const noReason = await takeOff(hr, row, itemId, ' ');
    expect(noReason.status, noReason.text).toBe(400);
    const byPro = await takeOff(pro, row, itemId, 'Not mine to decide');
    expect(byPro.status, byPro.text).toBe(403);
    const stale = await takeOff(hr, { id: row.id, rowVersion: 1 }, itemId, 'Old page');
    expect(stale.body.code, stale.text).toBe('STALE_VERSION');

    const taken = await takeOff(hr, row, itemId, 'The visa is being cancelled');
    expect([taken.status, asCase(taken).rowVersion], taken.text).toEqual([200, row.rowVersion + 1]);
    const detail = await read(hr, row.id);
    expect(detail.items.map((item) => item.documentId)).toEqual([eid.documentId]);
    expect(detail.timeline.at(-1)).toMatchObject({
      kind: 'paper_removed',
      note: 'The visa is being cancelled',
    });
    // The case was the PRO's only permission on the paper.
    expect((await pro.get(files)).status).toBe(404);

    const done = await move(pro, asCase(taken), 'complete');
    expect([done.status, asCase(done).status], done.text).toEqual([200, 'completed']);
  });

  it('takes the renewal of a removed paper off with it, and lets the paper back', async () => {
    const { visa, row } = await twoPapers();
    const itemId = itemOf(await read(hr, row.id), visa.documentId);
    const upload = await pro.post(`pro-cases/${row.id}/items/${itemId}/person-renewal`, {
      number: NUMBER,
      issueDate: '2026-12-01',
      expiryDate: '2033-01-01',
    });
    expect(upload.status, upload.text).toBe(201);

    const renewalId = (await read(hr, row.id)).items.find((item) => item.role === 'renewal')?.id;
    const alone = await takeOff(hr, await read(hr, row.id), renewalId ?? '', 'Only the renewal');
    expect(alone.body.code, alone.text).toBe('PRO_CASE_STATE_INVALID');

    const taken = await takeOff(hr, await read(hr, row.id), itemId, 'Wrong paper');
    expect(taken.status, taken.text).toBe(200);
    expect((await read(hr, row.id)).items.map((item) => item.role)).toEqual(['subject']);

    const back = await share(visa, { requestedAction: 'renew_emirates_id' });
    expect([back.status, back.body.id], back.text).toEqual([200, row.id]);
    expect((await read(hr, row.id)).items.map((item) => item.documentId)).toContain(
      visa.documentId,
    );
  });

  it('keeps the last paper on its case, and takes nothing off a closed one', async () => {
    const { eid, visa, row } = await twoPapers();
    const detail = await read(hr, row.id);
    const [first, last] = [itemOf(detail, visa.documentId), itemOf(detail, eid.documentId)];
    const taken = await takeOff(hr, row, first, 'Not needed');
    expect(taken.status, taken.text).toBe(200);

    const emptied = await takeOff(hr, asCase(taken), last, 'Nothing left');
    expect(emptied.body.code, emptied.text).toBe('PRO_CASE_STATE_INVALID');
    const closing = await twoPapers();
    const itemId = itemOf(await read(hr, closing.row.id), closing.visa.documentId);
    const cancelled = await move(hr, closing.row, 'cancel', 'Not needed');
    expect(cancelled.status, cancelled.text).toBe(200);
    const late = await takeOff(hr, asCase(cancelled), itemId, 'Too late');
    expect(late.body.code, late.text).toBe('PRO_CASE_STATE_INVALID');
  });

  it('does not count a draft company renewal as the renewed paper', async () => {
    const documentId = await world.submitted(hr, 'company-documents', {
      companyOrganisationId: hr.who.organisationId,
      documentTypeId: await world.typeId('O-DCD'),
      referenceNo: '999-DCD-009',
      issueDate: '2026-01-01',
      expiryDate: '2031-01-01',
    });
    const made = await opened(
      { base: 'company-documents', documentId, personId: '' },
      { requestedAction: 'renew_trade_licence' },
    );
    const started = await move(pro, made, 'start');
    const draft = await hr.command(`company-documents/${documentId}/renewals`, 2);
    expect(draft.status, draft.text).toBe(201);

    const reply = await move(pro, asCase(started), 'complete');

    expect(reply.body.code, reply.text).toBe('PRO_RENEWAL_MISSING');
  });

  it('takes no draft of a company paper', async () => {
    const draft = await hr.post('company-documents', {
      companyOrganisationId: hr.who.organisationId,
      documentTypeId: await world.typeId('O-DCD'),
      referenceNo: '999-DCD-001',
      issueDate: '2026-01-01',
    });
    expect(draft.status, draft.text).toBe(201);

    const reply = await share({ base: 'company-documents', documentId: draft.body.id });

    expect([reply.status, reply.body.code], reply.text).toEqual([422, 'DOCUMENT_STATE_INVALID']);
  });

  // The database keeps these whatever the code above it does.
  it('keeps a closed case closed, and an item to a paper of its own subject', async () => {
    const paper = await newPaper();
    const other = await newPaper();
    const row = await opened(paper);
    const add = (documentId: string) =>
      world.run(
        `insert into pro_case_item
           (tenant_id, owner_org_id, case_id, person_document_id, item_role, added_by_user_id)
         select tenant_id, owner_org_id, id, $2, 'subject', initiated_by_user_id
           from pro_case where id = $1`,
        [row.id, documentId],
      );

    await expect(add(other.documentId)).rejects.toMatchObject({
      constraint: 'pro_case_item_subject',
    });
    expect((await move(hr, row, 'cancel', 'Not needed')).status).toBe(200);
    const visa = await addPaper(paper.personId, 'P-RESVISA');
    await expect(add(visa.documentId)).rejects.toMatchObject({ constraint: 'pro_case_item_live' });
    await expect(
      world.run(`update pro_case set status = 'open', closed_at = null where id = $1`, [row.id]),
    ).rejects.toMatchObject({ constraint: 'pro_case_stays_closed' });
  });

  it('only lets a case be cancelled once the company has left the project', async () => {
    const subcontractor = await world.recordOnlySubcontractor();
    const { id: personId } = await world.newPerson(hr, { employerOrganisationId: subcontractor });
    const paper = { personId, ...(await addPaper(personId, 'P-EID')) };
    const visa = await addPaper(personId, 'P-RESVISA');
    const row = await opened(paper);

    await world.run(`update participants set status = 'removed' where organisation_id = $1`, [
      subcontractor,
    ]);

    for (const reply of [await share(visa), await move(pro, row, 'start')]) {
      expect([reply.status, reply.body.code], reply.text).toEqual([422, 'REFERENCE_INVALID']);
    }
    expect((await move(hr, row, 'cancel', 'Company left')).status).toBe(200);
  });

  describe('everybody else', () => {
    let paper: Paper;
    let row: Case;

    beforeAll(async () => {
      paper = await newPaper();
      row = await opened(paper);
    });

    const shutOut = async (reader: Company, organisationId: string) => {
      for (const [method, rest] of [
        ['GET', 'pro-cases'],
        ['GET', `pro-cases/${row.id}`],
        ['POST', `pro-cases/${row.id}/commands/cancel`],
        ['POST', `${paper.base}/${paper.documentId}/share-with-pro`],
        ['POST', `pro-cases/${row.id}/items/${randomUUID()}/removal`],
      ] as const) {
        const reply = await reader.call(
          method,
          reader.path(rest, organisationId),
          { 'idempotency-key': `"${randomUUID()}"`, 'if-match': '"1"' },
          method !== 'POST'
            ? undefined
            : rest.endsWith('removal')
              ? { reason: 'x' }
              : { note: 'x' },
        );
        expect([rest, reply.status], reply.text).toEqual([rest, 404]);
        // The refusal repeats the path that was asked for, and may say nothing else about the paper.
        if (!rest.includes(paper.documentId)) expect(reply.text).not.toContain(paper.documentId);
        expect(reply.text).not.toContain(NAME);
      }
    };

    it('in the same company without a job here gets nothing', async () => {
      await shutOut(await colleague(hr), hr.who.organisationId);
      await shutOut(await colleague(hr, 'organisation_admin'), hr.who.organisationId);
    });

    it.each([
      ['another contractor', 'main_contractor'],
      ['the client', 'developer'],
      ['the consultant', 'lead_consultant'],
    ])('at %s gets nothing, on either path', async (_who, partyType) => {
      const reader = await world.signedIn(['hr_officer', 'pro'], { partyType });

      await shutOut(reader, hr.who.organisationId);
      const own = await reader.get(`pro-cases/${row.id}`);
      expect(own.status, own.text).toBe(404);
      expect(own.text).not.toContain(NAME);
    });
  });
});
