import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
