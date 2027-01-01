import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Company,
  type CompanyPapers,
  NUMBER,
  startCompanyPapers,
} from './support/company-papers.js';

/** What the paper screens need from the server, through real sessions. */

let world: CompanyPapers;
let hr: Company;

beforeAll(async () => {
  world = await startCompanyPapers();
  hr = await world.signedIn(['hr_officer']);
});

afterAll(() => world.stop());

const passport = async (extra: object = {}) => ({
  documentTypeId: await world.typeId('P-PASSPORT'),
  number: NUMBER,
  expiryDate: '2030-01-01',
  ...extra,
});

describe('adding a paper and submitting it in one step', () => {
  it('leaves a submitted paper', async () => {
    const person = await world.newPerson(hr);
    const base = `people/${person.id}/documents`;

    const made = await hr.post(base, await passport({ submit: true }));

    expect([made.status, made.body.state]).toEqual([201, 'submitted']);
    const renewed = await hr.post(`${base}/${made.body.id}/renewals`, {
      number: NUMBER,
      expiryDate: '2035-01-01',
      submit: true,
    });
    expect([renewed.status, renewed.body.state]).toEqual([201, 'submitted']);
    const held = (await hr.get(base)).body.data;
    expect(held.map((paper) => paper.state).sort()).toEqual(['submitted', 'superseded']);
  });

  it('keeps no draft when the submission is refused', async () => {
    const person = await world.newPerson(hr);
    const base = `people/${person.id}/documents`;

    const refused = await hr.post(base, await passport({ number: null, submit: true }));

    expect([refused.status, refused.body.code]).toEqual([422, 'DOCUMENT_NUMBER_REQUIRED']);
    expect((await hr.get(base)).body.data).toEqual([]);
  });

  it('keeps no renewal draft either, so it can be tried again', async () => {
    const person = await world.newPerson(hr);
    const base = `people/${person.id}/documents`;
    const made = await hr.post(base, await passport({ submit: true }));

    const refused = await hr.post(`${base}/${made.body.id}/renewals`, {
      expiryDate: '2035-01-01',
      submit: true,
    });
    const again = await hr.post(`${base}/${made.body.id}/renewals`, {
      number: NUMBER,
      expiryDate: '2035-01-01',
      submit: true,
    });

    expect([refused.status, again.status]).toEqual([422, 201]);
  });

  it('works the same for a company document', async () => {
    const values = { documentTypeId: await world.typeId('O-CLASS-DM'), submit: true };

    const refused = await hr.post('company-documents', values);
    const made = await hr.post('company-documents', { ...values, expiryDate: '2030-01-01' });

    expect(refused.status).toBe(422);
    expect([made.status, made.body.state]).toEqual([201, 'submitted']);
    const drafts = (await hr.get('company-documents')).body.data.filter(
      (paper) => paper.state === 'draft',
    );
    expect(drafts).toEqual([]);
  });
});

describe('the company names the screens read', () => {
  it('carry the licence expiry of each company, or none', async () => {
    const sub = await world.recordOnlySubcontractor();
    await world.run(`update organisations set licence_expiry = '2026-03-31' where id = $1`, [sub]);

    const held = (await hr.get('held-companies')).body.data as unknown as {
      organisationId: string;
      licenceExpiry: string | null;
    }[];

    const dates = Object.fromEntries(held.map((row) => [row.organisationId, row.licenceExpiry]));
    expect(dates[sub]).toBe('2026-03-31');
    expect(dates[hr.who.organisationId]).toBeNull();
  });
});

describe('a person in the list', () => {
  it('names the current paper that expires first', async () => {
    const person = await world.newPerson(hr);
    const base = `people/${person.id}/documents`;
    await hr.post(base, await passport({ submit: true, expiryDate: '2031-05-01' }));
    await hr.post(base, {
      documentTypeId: await world.typeId('P-EID'),
      number: '784-1',
      expiryDate: '2029-02-01',
      submit: true,
    });
    // A draft does not count, however soon it ends.
    await hr.post(base, {
      documentTypeId: await world.typeId('P-VISA'),
      number: '1',
      expiryDate: '2027-02-01',
    });

    const listed = (await hr.get('people')).body.data.find(
      (row) => row.id === person.id,
    ) as unknown as {
      papers: { next: { documentTypeId: string; expiryDate: string } | null };
    };

    expect(listed.papers.next).toEqual({
      documentTypeId: await world.typeId('P-EID'),
      expiryDate: '2029-02-01',
    });
  });

  it('names none without a dated current paper', async () => {
    const person = await world.newPerson(hr);

    const read = (await hr.get(`people/${person.id}`)).body as unknown as {
      papers: { next: unknown };
    };

    expect(read.papers.next).toBeNull();
  });
});
