import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dubaiDateOf } from '../src/platform/calendar/civil-date.js';
import {
  type Company,
  type CompanyPapers,
  NUMBER,
  startCompanyPapers,
} from './support/company-papers.js';

/**
 * A company that has left the project is read-only: what its holder keeps about it stays readable
 * and takes no change. Every write is sent by a signed-in holder, as the screens are not the guard.
 */
let world: CompanyPapers;
let hr: Company;
let subcontractor: string;

interface Draft {
  readonly id: string;
}
let personId: string;
let documents: { draft: Draft; submitted: Draft };
let companyPapers: { draft: Draft; submitted: Draft };

const people = () => `people/${personId}/documents`;

beforeAll(async () => {
  world = await startCompanyPapers();
  hr = await world.signedIn(['hr_officer']);
  subcontractor = await world.recordOnlySubcontractor();
  personId = (await world.newPerson(hr, { employerOrganisationId: subcontractor })).id;

  const passport = {
    documentTypeId: await world.typeId('P-PASSPORT'),
    number: NUMBER,
    issueDate: '2020-01-01',
    expiryDate: '2031-01-01',
  };
  const submitted = await world.submitted(hr, people(), passport);
  const draft = await hr.post(people(), {
    ...passport,
    documentTypeId: await world.typeId('P-RESVISA'),
  });
  expect(draft.status, draft.text).toBe(201);
  documents = { draft: draft.body, submitted: { id: submitted } };

  const classification = {
    companyOrganisationId: subcontractor,
    documentTypeId: await world.typeId('O-CLASS-DM'),
    referenceNo: '999-CLASS-001',
    issueDate: '2026-01-01',
    expiryDate: '2031-01-01',
  };
  const held = await world.submitted(hr, 'company-documents', classification);
  const heldDraft = await hr.post('company-documents', {
    ...classification,
    documentTypeId: await world.typeId('O-DCD'),
  });
  expect(heldDraft.status, heldDraft.text).toBe(201);
  companyPapers = { draft: heldDraft.body, submitted: { id: held } };

  await world.run(`update participants set status = 'removed' where organisation_id = $1`, [
    subcontractor,
  ]);
});

afterAll(() => world.stop());

const WRITES: readonly (readonly [string, () => ReturnType<Company['get']>])[] = [
  ['the person is changed', () => hr.patch(`people/${personId}`, 1, { emirateProfile: 'dubai' })],
  [
    'a worker is added',
    async () =>
      hr.post('people', {
        staffRoleId: await world.roleId(),
        fullName: 'Another Worker',
        employerOrganisationId: subcontractor,
        emirateProfile: 'dubai',
        residencyRegime: 'expatriate',
      }),
  ],
  [
    'their service is ended',
    () =>
      hr.call(
        'POST',
        hr.path(`people/${personId}/offboard`),
        { 'idempotency-key': `"${randomUUID()}"`, 'if-match': '"1"' },
        { endOfServiceAt: dubaiDateOf(new Date()) },
      ),
  ],
  [
    'a document is added',
    async () =>
      hr.post(people(), {
        documentTypeId: await world.typeId('P-EID'),
        issueDate: '2026-01-01',
        expiryDate: '2031-01-01',
      }),
  ],
  ['a document is renewed', () => hr.post(`${people()}/${documents.submitted.id}/renewals`, {})],
  [
    'a draft is changed',
    () => hr.patch(`${people()}/${documents.draft.id}`, 1, { issueDate: '2021-01-01' }),
  ],
  ['a draft is submitted', () => hr.command(`${people()}/${documents.draft.id}/submit`, 1)],
  ['a document is archived', () => hr.command(`${people()}/${documents.submitted.id}/archive`, 2)],
  [
    'a draft is removed',
    () => hr.call('DELETE', hr.path(`${people()}/${documents.draft.id}`), { 'if-match': '"1"' }),
  ],
  [
    'a company document is added',
    async () =>
      hr.post('company-documents', {
        companyOrganisationId: subcontractor,
        documentTypeId: await world.typeId('O-CLASS-DM'),
        issueDate: '2026-01-01',
        expiryDate: '2031-01-01',
      }),
  ],
  [
    'a company document is renewed',
    () => hr.post(`company-documents/${companyPapers.submitted.id}/renewals`, {}),
  ],
  [
    'a company draft is changed',
    () => hr.patch(`company-documents/${companyPapers.draft.id}`, 1, { issuer: 'Municipality' }),
  ],
  [
    'a company draft is submitted',
    () => hr.command(`company-documents/${companyPapers.draft.id}/submit`, 1),
  ],
  [
    'a company document is archived',
    () => hr.command(`company-documents/${companyPapers.submitted.id}/archive`, 2),
  ],
  [
    'a company draft is removed',
    () =>
      hr.call('DELETE', hr.path(`company-documents/${companyPapers.draft.id}`), {
        'if-match': '"1"',
      }),
  ],
];

describe('the papers of a company that left the project', () => {
  it.each(WRITES)('are kept as they are when %s', async (_what, send) => {
    const reply = await send();

    expect([reply.status, reply.body.code], reply.text).toEqual([422, 'REFERENCE_INVALID']);
  });

  it('stay readable', async () => {
    for (const path of [
      `people/${personId}`,
      `${people()}/${documents.submitted.id}`,
      `company-documents/${companyPapers.submitted.id}`,
    ]) {
      const reply = await hr.get(path);
      expect([path, reply.status], reply.text).toEqual([path, 200]);
    }
  });
});
