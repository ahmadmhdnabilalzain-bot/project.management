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

describe('the list of jobs the screens read', () => {
  const JOBS = '/api/v1/compliance/staff-roles?limit=100';

  /** A person of a company whose only job is this company role: no job on any project. */
  const onlyWith = async (roles: readonly string[]) => {
    const person = await world.signedIn(roles);
    await world.run(
      `delete from project_member_roles where project_member_id in
         (select id from project_members where user_id = $1)`,
      [person.who.userId],
    );
    return person;
  };

  it('answers a timekeeper, who has no right to the requirements matrix', async () => {
    const timekeeper = await onlyWith(['timekeeper_hr']);

    const jobs = await timekeeper.call('GET', JOBS);

    expect(jobs.status, jobs.text).toBe(200);
    expect(jobs.body.data.length).toBeGreaterThan(0);
    expect((await timekeeper.call('GET', '/api/v1/compliance/requirements')).status).toBe(403);
  });

  it('is refused to a person with no role', async () => {
    const nobody = await onlyWith([]);

    const jobs = await nobody.call('GET', JOBS);

    expect(jobs.status, jobs.text).toBe(403);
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
    const draft = await hr.post(base, {
      documentTypeId: await world.typeId('P-RESVISA'),
      number: '1',
      expiryDate: '2027-02-01',
    });
    expect([draft.status, draft.body.state]).toEqual([201, 'draft']);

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

describe('the pages of the expiry watch', () => {
  it('loses no paper when two fall due on the same day', async () => {
    const person = await world.newPerson(hr);
    const base = `people/${person.id}/documents`;
    // The earliest date on the watch, so that these two lead it.
    const made = [
      await hr.post(base, await passport({ submit: true, expiryDate: '2001-01-01' })),
      await hr.post(base, {
        documentTypeId: await world.typeId('P-EID'),
        number: '784-2',
        expiryDate: '2001-01-01',
        submit: true,
      }),
    ];
    expect(made.map((answer) => answer.status)).toEqual([201, 201]);

    const first = (await hr.get('expiry-watch?limit=1')).body as unknown as Watch;
    const second = (await hr.get(`expiry-watch?limit=1&cursor=${first.page.nextCursor ?? ''}`))
      .body as unknown as Watch;

    expect([first.data[0]?.documentId, second.data[0]?.documentId].sort()).toEqual(
      made.map((answer) => answer.body.id).sort(),
    );
  });
});

interface Watch {
  readonly data: readonly { readonly documentId: string }[];
  readonly page: { readonly nextCursor: string | null };
}

describe('the list of people', () => {
  interface Listed {
    readonly data: readonly { readonly id: string; readonly fullName: string }[];
    readonly page: { readonly nextCursor: string | null };
  }
  let holder: Company;
  const ids = new Map<string, string>();

  beforeAll(async () => {
    holder = await world.signedIn(['hr_officer']);
    for (const name of ['Zayed Noor', 'amal Haddad', 'Bilal Saeed']) {
      ids.set(name, (await world.newPerson(holder, { fullName: name })).id);
    }
    const made = await holder.post(
      `people/${ids.get('Bilal Saeed') ?? ''}/documents`,
      await passport({ submit: true, number: 'K1239876' }),
    );
    expect(made.status).toBe(201);
  });

  const names = (listed: Listed) => listed.data.map((row) => row.fullName);
  const search = async (body: object) => {
    const answer = await holder.post('people/search', body);
    expect(answer.status).toBe(200);
    return answer.body as unknown as Listed;
  };

  it('is_ordered_by_name_without_regard_to_case_across_its_pages', async () => {
    const seen: string[] = [];
    let cursor = '';
    do {
      const page = (await holder.get(`people?limit=1${cursor}`)).body as unknown as Listed;
      seen.push(...names(page));
      cursor = page.page.nextCursor === null ? '' : `&cursor=${page.page.nextCursor}`;
    } while (cursor !== '' && seen.length < 10);

    expect(seen).toEqual(['amal Haddad', 'Bilal Saeed', 'Zayed Noor']);
  });

  it('finds_by_part_of_a_name_and_pages_what_it_finds', async () => {
    const first = await search({ q: 'ED', limit: 1 });
    const second = await search({ q: 'ED', limit: 1, cursor: first.page.nextCursor });

    expect([...names(first), ...names(second)]).toEqual(['Bilal Saeed', 'Zayed Noor']);
    expect(second.page.nextCursor).toBeNull();
  });

  it('takes_the_wildcards_of_the_database_as_letters', async () => {
    expect(names(await search({ q: '%%' }))).toEqual([]);
  });

  it('finds_by_the_digits_a_paper_number_ends_in', async () => {
    expect(names(await search({ q: '9876' }))).toEqual(['Bilal Saeed']);
    expect(names(await search({ q: '1239' }))).toEqual([]);
  });

  it('shows_another_company_nobody', async () => {
    const other = await world.signedIn(['hr_officer']);

    const found = await other.post('people/search', { q: 'Bilal' });

    expect([found.status, (found.body as unknown as Listed).data]).toEqual([200, []]);
  });
});
