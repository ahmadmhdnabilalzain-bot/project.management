import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, dubaiDateOf } from '../src/platform/calendar/civil-date.js';
import { REVEALS_PER_HOUR } from '../src/modules/staff-documents/person-document-reveal.js';
import {
  type Company,
  type CompanyPapers,
  NUMBER,
  startCompanyPapers,
} from './support/company-papers.js';
import { ORIGIN } from './support/auth-session-harness.js';

/**
 * The actions on a company's papers, through real sessions: removing a draft. Only the holder's
 * people with a staff-paper job, and nobody else (RULINGS §29).
 */

/** The UAE date: the last day of service may not be after it. */
const today = () => dubaiDateOf(new Date());

let world: CompanyPapers;
let hr: Company;

beforeAll(async () => {
  world = await startCompanyPapers();
  hr = await world.signedIn(['hr_officer']);
});

afterAll(() => world.stop());

const remove = (who: Company, url: string, version?: number) =>
  who.call('DELETE', url, {
    origin: ORIGIN,
    ...(version === undefined ? {} : { 'if-match': `"${String(version)}"` }),
  });

async function personPaper(values: object = {}) {
  const person = await world.newPerson(hr);
  const base = `people/${person.id}/documents`;
  const draft = await hr.post(base, {
    documentTypeId: await world.typeId('P-PASSPORT'),
    number: NUMBER,
    expiryDate: '2030-01-01',
    ...values,
  });
  expect(draft.status, draft.text).toBe(201);
  return { base, path: `${base}/${draft.body.id}`, id: draft.body.id };
}

async function companyPaper() {
  const draft = await hr.post('company-documents', {
    documentTypeId: await world.typeId('O-CLASS-DM'),
    expiryDate: '2030-01-01',
  });
  expect(draft.status, draft.text).toBe(201);
  return {
    base: 'company-documents',
    path: `company-documents/${draft.body.id}`,
    id: draft.body.id,
  };
}

describe.each([
  ['a document of a person', () => personPaper(), 'person_document'],
  ['a company document', () => companyPaper(), 'company_document'],
] as const)('removing the draft of %s', (_what, make, recordType) => {
  it('takes it out of every read and audits it', async () => {
    const paper = await make();

    const removed = await remove(hr, hr.path(paper.path), 1);

    expect([removed.status, removed.body]).toEqual([200, { documentId: paper.id }]);
    expect((await hr.get(paper.path)).status).toBe(404);
    expect((await hr.get(paper.base)).body.data.map((row) => row.id)).not.toContain(paper.id);
    const audited = await world.scalar(
      `select count(*) as value from audit_event where record_id = $1 and action = $2`,
      [paper.id, `${recordType}.removed`],
    );
    expect(audited).toBe('1');
    expect((await remove(hr, hr.path(paper.path), 2)).status).toBe(404);
  });

  it('needs the version the caller read', async () => {
    const paper = await make();

    expect((await remove(hr, hr.path(paper.path))).status).toBe(428);
    const stale = await remove(hr, hr.path(paper.path), 7);
    expect([stale.status, stale.body.code]).toEqual([409, 'STALE_VERSION']);
    expect((await hr.get(paper.path)).status).toBe(200);
  });

  it('is refused once the document was submitted', async () => {
    const paper = await make();
    expect((await hr.command(`${paper.path}/submit`, 1)).status).toBe(200);

    const refused = await remove(hr, hr.path(paper.path), 2);

    expect([refused.status, refused.body.code]).toEqual([422, 'DOCUMENT_STATE_INVALID']);
    expect((await hr.get(paper.path)).status).toBe(200);
  });

  it('frees a renewal to be started again', async () => {
    const paper = await make();
    expect((await hr.command(`${paper.path}/submit`, 1)).status).toBe(200);
    const first = await hr.post(`${paper.path}/renewals`, { expiryDate: '2031-01-01' });
    expect(first.status, first.text).toBe(201);

    expect((await remove(hr, hr.path(`${paper.base}/${first.body.id}`), 1)).status).toBe(200);

    const second = await hr.post(`${paper.path}/renewals`, { expiryDate: '2031-01-01' });
    expect(second.status, second.text).toBe(201);
  });

  it.each([
    ['another contractor’s HR officer', ['hr_officer'], 'main_contractor'],
    ['a contractor with no staff-paper job', [], 'main_contractor'],
    ['the client', [], 'developer'],
    ['the consultant', [], 'lead_consultant'],
  ])('is not there for %s', async (_who, roles, partyType) => {
    const paper = await make();
    const stranger = await world.signedIn(roles, { partyType });

    const refused = await remove(stranger, stranger.path(paper.path, hr.who.organisationId), 1);

    expect(refused.status).toBe(404);
    expect((await hr.get(paper.path)).status).toBe(200);
  });

  it('is open to the timekeeper of the holder', async () => {
    const paper = await make();
    const colleague = await world.people.colleague(world.projectId, hr.who);
    await world.run(
      `insert into organisation_member_roles (tenant_id, membership_id, role_key)
       select tenant_id, id, 'timekeeper_hr' from memberships where user_id = $1`,
      [colleague.userId],
    );
    const timekeeper = await world.browserOf(colleague);

    expect((await remove(timekeeper, timekeeper.path(paper.path), 1)).status).toBe(200);
  });
});

describe('revealing the number of a document', () => {
  const reveal = (who: Company, path: string, body: object = { reasonCode: 'document_check' }) =>
    who.post(`${path}/reveal`, body);

  it('answers the holder’s people the full number, audited with the reason and never cached', async () => {
    const paper = await personPaper();

    const shown = await reveal(hr, paper.path);

    expect([shown.status, shown.body]).toEqual([200, { number: NUMBER }]);
    expect(shown.headers['cache-control']).toBe('no-store');
    const audited = await world.run<{ actor_id: string; row: string }>(
      `select actor_id, row_to_json(e)::text as row from audit_event e
        where record_id = $1 and action = 'person_document.revealed.document_check'`,
      [paper.id],
    );
    expect(audited.rows.map((row) => row.actor_id)).toEqual([hr.who.userId]);
    expect(audited.rows[0]?.row).not.toContain(NUMBER);
    expect(world.lines.join('\n')).not.toContain(NUMBER);
  });

  it('needs a reason from the list', async () => {
    const paper = await personPaper();

    for (const body of [{}, { reasonCode: 'curiosity' }]) {
      const refused = await reveal(hr, paper.path, body);
      expect(refused.status).toBe(400);
      expect(refused.text).not.toContain(NUMBER);
    }
  });

  it('is not there when the document belongs to another person', async () => {
    const paper = await personPaper();
    const other = await world.newPerson(hr);

    const refused = await reveal(hr, `people/${other.id}/documents/${paper.id}`);

    expect(refused.status).toBe(404);
    expect(refused.text).not.toContain(NUMBER);
  });

  it('says so when the document has no number', async () => {
    const person = await world.newPerson(hr);
    const draft = await hr.post(`people/${person.id}/documents`, {
      documentTypeId: await world.typeId('P-PASSPORT'),
      expiryDate: '2030-01-01',
    });

    const refused = await reveal(hr, `people/${person.id}/documents/${draft.body.id}`);

    expect([refused.status, refused.body.code]).toEqual([422, 'DOCUMENT_TYPE_NOT_APPLICABLE']);
  });

  it.each([
    ['another contractor’s HR officer', ['hr_officer'], 'main_contractor'],
    ['a contractor with no staff-paper job', [], 'main_contractor'],
    ['the client', [], 'developer'],
    ['the consultant', [], 'lead_consultant'],
  ])('tells %s nothing', async (_who, roles, partyType) => {
    const paper = await personPaper();
    const stranger = await world.signedIn(roles, { partyType });
    const url = stranger.path(`${paper.path}/reveal`, hr.who.organisationId);

    const refused = await stranger.call(
      'POST',
      url,
      { 'idempotency-key': `"${randomUUID()}"` },
      { reasonCode: 'audit' },
    );

    expect(refused.status).toBe(404);
    expect(refused.text).not.toContain(NUMBER);
  });

  it('counts only the last hour toward the limit', async () => {
    const officer = await world.signedIn(['hr_officer']);
    const person = await world.newPerson(officer);
    const draft = await officer.post(`people/${person.id}/documents`, {
      documentTypeId: await world.typeId('P-PASSPORT'),
      number: NUMBER,
      expiryDate: '2030-01-01',
    });
    const path = `people/${person.id}/documents/${draft.body.id}`;
    await Promise.all(Array.from({ length: REVEALS_PER_HOUR }, () => reveal(officer, path)));
    expect((await reveal(officer, path)).status).toBe(429);
    // The log is append-only for the product; the test moves the clock of those entries.
    await world.run(`alter table audit_event disable trigger user`);
    await world.run(
      `update audit_event set occurred_at = occurred_at - interval '61 minutes' where actor_id = $1`,
      [officer.who.userId],
    );
    await world.run(`alter table audit_event enable trigger user`);

    expect((await reveal(officer, path)).status).toBe(200);
  });

  it('shows no number to a suspended company', async () => {
    const officer = await world.signedIn(['hr_officer']);
    const person = await world.newPerson(officer);
    const draft = await officer.post(`people/${person.id}/documents`, {
      documentTypeId: await world.typeId('P-PASSPORT'),
      number: NUMBER,
      expiryDate: '2030-01-01',
    });
    await world.run(`update participants set status = 'suspended' where id = $1`, [
      officer.who.participantId,
    ]);

    const refused = await reveal(officer, `people/${person.id}/documents/${draft.body.id}`);

    expect(refused.status).toBe(403);
    expect(refused.text).not.toContain(NUMBER);
  });

  it('stops at the hourly limit of one person, and says when to try again', async () => {
    const officer = await world.signedIn(['hr_officer']);
    const person = await world.newPerson(officer);
    const draft = await officer.post(`people/${person.id}/documents`, {
      documentTypeId: await world.typeId('P-PASSPORT'),
      number: NUMBER,
      expiryDate: '2030-01-01',
    });
    const path = `people/${person.id}/documents/${draft.body.id}`;
    const answers = await Promise.all(
      Array.from({ length: REVEALS_PER_HOUR + 2 }, () => reveal(officer, path)),
    );

    const refused = answers.filter((answer) => answer.status === 429);
    expect(answers.filter((answer) => answer.status === 200)).toHaveLength(REVEALS_PER_HOUR);
    expect(refused).toHaveLength(2);
    expect(refused[0]?.headers['retry-after']).toBe('3600');
    expect(refused[0]?.text).not.toContain(NUMBER);
  });
});

describe('offboarding a person', () => {
  const offboard = (
    who: Company,
    personId: string,
    version = 1,
    body: object = { endOfServiceAt: today() },
    organisationId = who.who.organisationId,
    key: string = randomUUID(),
  ) =>
    who.call(
      'POST',
      who.path(`people/${personId}/offboard`, organisationId),
      { 'idempotency-key': `"${key}"`, 'if-match': `"${String(version)}"` },
      body,
    );

  /** A person with a current passport, a renewal of it in draft and an Emirates ID in draft. */
  async function personWithPapers() {
    const person = await world.newPerson(hr);
    const base = `people/${person.id}/documents`;
    const passport = await world.submitted(hr, base, {
      documentTypeId: await world.typeId('P-PASSPORT'),
      number: NUMBER,
      expiryDate: '2030-01-01',
    });
    const renewal = await hr.post(`${base}/${passport}/renewals`, { number: NUMBER });
    expect(renewal.status, renewal.text).toBe(201);
    return { person, base, passport };
  }

  it('closes the record, archives the current documents and removes the drafts', async () => {
    const { person, base, passport } = await personWithPapers();

    const done = await offboard(hr, person.id);

    expect([done.status, done.body.status]).toEqual([200, 'offboarded']);
    expect(done.body.residencyRegime).toBeUndefined();
    const papers = (await hr.get(base)).body.data;
    expect(papers.map((paper) => [paper.id, paper.state])).toEqual([[passport, 'archived']]);
    const stored = await world.run<{ ended: string; open: string }>(
      `select end_of_service_at::text as ended,
              (select count(*) from person_document d
                where d.person_id = p.id and d.deleted_at is not null and d.number_enc is null) as open
         from person_record p where p.id = $1`,
      [person.id],
    );
    expect(stored.rows[0]).toEqual({ ended: today(), open: '1' });
    const audited = await world.run<{ action: string }>(
      `select action from audit_event where record_id in ($1, $2) order by seq desc limit 2`,
      [person.id, passport],
    );
    expect(audited.rows.map((row) => row.action)).toEqual([
      'person_record.offboarded',
      'person_document.archived',
    ]);
  });

  it('takes nothing new and no change afterwards', async () => {
    const { person, base } = await personWithPapers();
    expect((await offboard(hr, person.id)).status).toBe(200);

    const added = await hr.post(base, {
      documentTypeId: await world.typeId('P-EID'),
      expiryDate: '2030-01-01',
    });
    const changed = await hr.patch(`people/${person.id}`, 2, { emirateProfile: 'abu_dhabi' });
    const again = await offboard(hr, person.id, 2);

    for (const refused of [added, changed, again]) {
      expect([refused.status, refused.body.code]).toEqual([422, 'PERSON_OFFBOARDED']);
    }
  });

  it('refuses a last day in the future, no last day and a stale version', async () => {
    const person = await world.newPerson(hr);

    const future = await offboard(hr, person.id, 1, { endOfServiceAt: '2090-01-01' });
    const missing = await offboard(hr, person.id, 1, {});
    const stale = await offboard(hr, person.id, 7);

    expect([future.status, future.body.code]).toEqual([422, 'PERSON_LAST_DAY_NOT_ALLOWED']);
    expect(missing.status).toBe(400);
    expect([stale.status, stale.body.code]).toEqual([409, 'STALE_VERSION']);
    expect((await hr.get(`people/${person.id}`)).body).toMatchObject({ status: 'active' });
  });

  const daysAgo = (days: number) => addDays(today(), -days);

  /** A person whose record was made `days` ago. */
  async function enteredDaysAgo(days: number) {
    const person = await world.newPerson(hr);
    await world.run(
      `update person_record set created_at = now() - make_interval(days => $2) where id = $1`,
      [person.id, days],
    );
    return person;
  }

  it('refuses a last day before the record was made', async () => {
    const person = await enteredDaysAgo(30);

    const before = await offboard(hr, person.id, 1, { endOfServiceAt: daysAgo(31) });
    const done = await offboard(hr, person.id, 1, { endOfServiceAt: daysAgo(30) });

    expect([before.status, before.body.code]).toEqual([422, 'PERSON_LAST_DAY_NOT_ALLOWED']);
    expect(done.status, done.text).toBe(200);
  });

  it('refuses a last day more than a year back', async () => {
    const person = await enteredDaysAgo(800);

    const refused = await offboard(hr, person.id, 1, { endOfServiceAt: daysAgo(366) });
    const done = await offboard(hr, person.id, 1, { endOfServiceAt: daysAgo(365) });

    expect([refused.status, done.status]).toEqual([422, 200]);
  });

  it('lets a person who comes back have a new record, and not a second open one', async () => {
    const person = await world.newPerson(hr);
    const again = () =>
      world.run(
        `insert into person_record (tenant_id, owner_org_id, employer_org_id, subject_kind,
                                    worker_id, is_synthetic, created_by, updated_by)
         select tenant_id, owner_org_id, employer_org_id, subject_kind, worker_id, is_synthetic,
                created_by, updated_by
           from person_record where id = $1`,
        [person.id],
      );
    await expect(again()).rejects.toThrow('person_record_worker_unique');

    expect((await offboard(hr, person.id)).status).toBe(200);

    await expect(again()).resolves.toBeDefined();
  });

  it.each([
    ['another contractor’s HR officer', ['hr_officer'], 'main_contractor'],
    ['a contractor with no staff-paper job', [], 'main_contractor'],
    ['the client', [], 'developer'],
    ['the consultant', [], 'lead_consultant'],
  ])('is not there for %s', async (_who, roles, partyType) => {
    const person = await world.newPerson(hr);
    const stranger = await world.signedIn(roles, { partyType });

    const refused = await offboard(
      stranger,
      person.id,
      1,
      { endOfServiceAt: today() },
      hr.who.organisationId,
    );

    expect(refused.status).toBe(404);
    expect((await hr.get(`people/${person.id}`)).body).toMatchObject({ status: 'active' });
  });

  it('is not for the timekeeper, who keeps records but does not end them', async () => {
    const person = await world.newPerson(hr);
    const colleague = await world.people.colleague(world.projectId, hr.who);
    await world.run(
      `insert into organisation_member_roles (tenant_id, membership_id, role_key)
       select tenant_id, id, 'timekeeper_hr' from memberships where user_id = $1`,
      [colleague.userId],
    );
    const timekeeper = await world.browserOf(colleague);

    const refused = await offboard(timekeeper, person.id);

    expect([403, 404]).toContain(refused.status);
    expect((await hr.get(`people/${person.id}`)).body).toMatchObject({ status: 'active' });
  });
});
