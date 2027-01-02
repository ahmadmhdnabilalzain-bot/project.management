import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Body,
  type Company,
  type CompanyPapers,
  type Method,
  NAME,
  NUMBER,
  startCompanyPapers,
} from './support/company-papers.js';

/**
 * The routes of a company's own papers for signed-in browsers. Every route is called here; which
 * party and role may read is in `company-papers-parties.session.integration.test.ts`.
 */

let world: CompanyPapers;
let hr: Company;
let other: Company;

const passport = async () => ({
  documentTypeId: await world.typeId('P-PASSPORT'),
  number: NUMBER,
  issueDate: '2026-01-01',
  expiryDate: '2031-01-01',
});
const classification = async () => ({
  documentTypeId: await world.typeId('O-CLASS-DM'),
  referenceNo: '999-CLASS-001',
  issueDate: '2026-01-01',
  expiryDate: '2027-01-01',
});

beforeAll(async () => {
  world = await startCompanyPapers();
  hr = await world.signedIn(['hr_officer']);
  other = await world.signedIn(['timekeeper_hr']);
});

afterAll(() => world.stop());

describe('people', () => {
  it('adds, lists, reads and changes a worker, with the regime on a read only', async () => {
    const created = await world.newPerson(hr);
    expect(created).toMatchObject({
      fullName: NAME,
      employerOrganisationId: hr.who.organisationId,
    });
    expect(created).not.toHaveProperty('residencyRegime');

    const listed = await hr.get('people?status=active&limit=100');
    expect(listed.status, listed.text).toBe(200);
    expect(listed.body.data.map((person) => person.id)).toContain(created.id);
    const read = await hr.get(`people/${created.id}`);
    expect(read.body.residencyRegime).toBe('expatriate');
    expect(read.headers.etag).toBeDefined();

    const changed = await hr.patch(`people/${created.id}`, read.body.rowVersion, {
      emirateProfile: 'abu_dhabi',
    });
    expect(changed.status, changed.text).toBe(200);
    expect(changed.body.rowVersion).toBe(read.body.rowVersion + 1);
    const stale = await hr.patch(`people/${created.id}`, read.body.rowVersion, {
      emirateProfile: 'dubai',
    });
    expect([stale.status, stale.body.code]).toEqual([409, 'STALE_VERSION']);
  });

  it('pages with a cursor', async () => {
    await world.newPerson(hr);
    await world.newPerson(hr);

    const first = await hr.get('people?limit=1');

    expect(first.body.data).toHaveLength(1);
    const next = /<([^>]+)>/.exec(String(first.headers.link))?.[1] ?? '';
    const second = await hr.call('GET', next);
    expect(second.body.data[0]?.id).not.toBe(first.body.data[0]?.id);
  });

  it('holds a record-only subcontractor’s worker, and nobody else’s', async () => {
    const sub = await world.recordOnlySubcontractor();
    const held = await world.newPerson(hr, { employerOrganisationId: sub });
    expect(held.employerOrganisationId).toBe(sub);

    const foreign = await hr.post('people', {
      fullName: NAME,
      staffRoleId: await world.roleId(),
      emirateProfile: 'dubai',
      residencyRegime: 'expatriate',
      employerOrganisationId: other.who.organisationId,
    });
    expect([foreign.status, foreign.body.code]).toEqual([422, 'REFERENCE_INVALID']);
    const role = await hr.post('people', {
      fullName: NAME,
      staffRoleId: randomUUID(),
      emirateProfile: 'dubai',
      residencyRegime: 'expatriate',
    });
    expect([role.status, role.body.code]).toEqual([422, 'REFERENCE_INVALID']);
  });
});

describe('the documents of a person', () => {
  it('are added, submitted, renewed and archived, with the number masked', async () => {
    const person = await world.newPerson(hr);
    const base = `people/${person.id}/documents`;
    const created = await hr.post(base, await passport());
    expect(created.status, created.text).toBe(201);
    expect(created.body).toMatchObject({ state: 'draft', numberMask: '••••1905' });
    const id = created.body.id;

    const changed = await hr.patch(`${base}/${id}`, 1, { issuingBody: 'ICP' });
    expect(changed.status, changed.text).toBe(200);
    const stale = await hr.command(`${base}/${id}/submit`, 1);
    expect([stale.status, stale.body.code]).toEqual([409, 'STALE_VERSION']);
    const submitted = await hr.command(`${base}/${id}/submit`, 2);
    expect([submitted.status, submitted.body.state]).toEqual([200, 'submitted']);
    const twice = await hr.command(`${base}/${id}/submit`, 3);
    expect([twice.status, twice.body.code]).toEqual([422, 'DOCUMENT_STATE_INVALID']);
    const late = await hr.patch(`${base}/${id}`, 1, { issuingBody: 'GDRFA' });
    expect(late.body.code).toBe('STALE_VERSION');
    const listed = await hr.get(`${base}?state=submitted`);
    const read = await hr.get(`${base}/${id}`);
    for (const reply of [created, changed, submitted, listed, read]) {
      expect(reply.text).not.toContain(NUMBER);
      expect(reply.text).not.toContain('numberEnc');
    }

    const renewal = await hr.post(`${base}/${id}/renewals`, {
      number: 'Y1234567',
      expiryDate: '2036-01-01',
    });
    expect(renewal.status, renewal.text).toBe(201);
    expect((await hr.command(`${base}/${renewal.body.id}/submit`, 1)).status).toBe(200);
    const old = await hr.get(`${base}/${id}`);
    expect(old.body.state).toBe('superseded');
    const archived = await hr.command(`${base}/${renewal.body.id}/archive`, 2);
    expect([archived.status, archived.body.state]).toEqual([200, 'archived']);
  });

  it('keeps the number sealed, and out of the logs, the audit log and the stored answers', async () => {
    const person = await world.newPerson(hr);
    const created = await hr.post(`people/${person.id}/documents`, await passport());

    const stored = await world.scalar(
      `select encode(number_enc, 'escape') as value from person_document where id = $1`,
      [created.body.id],
    );
    expect(stored).not.toContain(NUMBER);
    const kept = await world.scalar(
      `select coalesce(string_agg(t.row, ''), '') as value from (
         select a::text as row from audit_event a
         union all select k::text from idempotency_key k) t`,
    );
    expect(kept).not.toContain(NUMBER);
    const logged = world.lines.join('');
    expect(logged).toContain('Person document written');
    expect(logged).not.toContain(NUMBER);
    expect(logged).not.toContain(NAME);
  });

  it('answers each rule with its own code', async () => {
    const person = await world.newPerson(hr);
    const base = `people/${person.id}/documents`;
    const bare = await hr.post(base, { documentTypeId: await world.typeId('P-PASSPORT') });
    const submit = await hr.command(`${base}/${bare.body.id}/submit`, 1);
    expect([submit.status, submit.body.code]).toEqual([422, 'DOCUMENT_DATES_INVALID']);
    await hr.patch(`${base}/${bare.body.id}`, 1, { expiryDate: '2031-01-01' });
    const noNumber = await hr.command(`${base}/${bare.body.id}/submit`, 2);
    expect(noNumber.body.code).toBe('DOCUMENT_NUMBER_REQUIRED');

    const company = await hr.post(base, { documentTypeId: await world.typeId('O-ISO') });
    expect(company.body.code).toBe('DOCUMENT_TYPE_NOT_APPLICABLE');
    const unknown = await hr.post(base, { documentTypeId: randomUUID() });
    expect(unknown.body.code).toBe('REFERENCE_INVALID');
    const archive = await hr.command(`${base}/${bare.body.id}/archive`, 2);
    expect(archive.body.code).toBe('DOCUMENT_STATE_INVALID');
    const renew = await hr.post(`${base}/${bare.body.id}/renewals`, {});
    expect(renew.body.code).toBe('DOCUMENT_ALREADY_SUPERSEDED');

    await world.run(
      `update person_record set status = 'offboarded', offboarded_at = now(),
         end_of_service_at = current_date where id = $1`,
      [person.id],
    );
    const added = await hr.post(base, await passport());
    expect([added.status, added.body.code]).toEqual([422, 'PERSON_OFFBOARDED']);
  });

  it('runs a command once per key, and needs both headers', async () => {
    const person = await world.newPerson(hr);
    const base = `people/${person.id}/documents`;
    const key = randomUUID();
    const body = await passport();
    const first = await hr.post(base, body, key);
    const again = await hr.post(base, body, key);
    expect(again.body.id).toBe(first.body.id);
    expect(again.headers['idempotent-replayed']).toBe('true');
    // The stored fingerprint covers the mask only, so a hash never leads back to a number.
    const sameMask = await hr.post(base, { ...body, number: 'Z0001905' }, key);
    expect(sameMask.body.id).toBe(first.body.id);

    const submitKey = randomUUID();
    await hr.command(`${base}/${first.body.id}/submit`, 1, submitKey);
    const replay = await hr.command(`${base}/${first.body.id}/submit`, 1, submitKey);
    expect([replay.status, replay.body.state]).toEqual([200, 'submitted']);

    const keyless = await hr.call('POST', hr.path(base), {}, body);
    expect(keyless.body.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const unmatched = await hr.call(
      'POST',
      hr.path(`${base}/${first.body.id}/archive`),
      { 'idempotency-key': `"${randomUUID()}"` },
      {},
    );
    expect(unmatched.status).toBe(428);
  });
});

describe('what the screens read across a company’s papers', () => {
  const inDays = (days: number) =>
    new Date(Date.now() + days * 86_400_000 + 4 * 3_600_000).toISOString().slice(0, 10);

  interface Item {
    readonly kind: string;
    readonly documentId: string;
    readonly typeCode: string;
    readonly expiryDate: string;
    readonly companyOrganisationId: string;
    readonly personId: string | null;
    readonly personName: string | null;
  }
  const items = (body: Body) => body.data as unknown as readonly Item[];

  /** A company with one worker holding an expired, a soon-due and a far paper, and a health one. */
  async function company() {
    const holder = await world.signedIn(['hr_officer']);
    const person = await world.newPerson(holder);
    const base = `people/${person.id}/documents`;
    const paper = async (code: string, days: number) =>
      world.submitted(holder, base, {
        documentTypeId: await world.typeId(code),
        number: NUMBER,
        issueDate: '2020-01-01',
        expiryDate: inDays(days),
      });
    const expired = await paper('P-PASSPORT', -3);
    const soon = await paper('P-EID', 20);
    const far = await paper('P-RESVISA', 400);
    const licence = await world.submitted(holder, 'company-documents', {
      ...(await classification()),
      expiryDate: inDays(45),
    });
    return { holder, person, base, expired, soon, far, licence };
  }

  it('lists what is expired or due, oldest first, with whose it is', async () => {
    const s = await company();

    const watch = await s.holder.get('expiry-watch?withinDays=90');

    expect(watch.status, watch.text).toBe(200);
    expect(items(watch.body).map((one) => [one.kind, one.documentId, one.personName])).toEqual([
      ['person', s.expired, NAME],
      ['person', s.soon, NAME],
      ['company', s.licence, null],
    ]);
    expect(watch.text).not.toContain(NUMBER);
    const thirty = await s.holder.get('expiry-watch?withinDays=30');
    expect(items(thirty.body).map((one) => one.documentId)).toEqual([s.expired, s.soon]);

    const first = await s.holder.get('expiry-watch?limit=2');
    const next = /<([^>]+)>/.exec(String(first.headers.link))?.[1] ?? '';
    const rest = await s.holder.call('GET', next);
    expect([...items(first.body), ...items(rest.body)].map((one) => one.documentId)).toEqual([
      s.expired,
      s.soon,
      s.licence,
    ]);
    expect((await s.holder.get('expiry-watch?withinDays=91')).status).toBe(400);
  });

  it('counts no draft, and nothing of somebody who has left', async () => {
    const s = await company();
    const draft = await s.holder.post('company-documents', {
      ...(await classification()),
      expiryDate: inDays(5),
    });
    const person = await s.holder.post(s.base, {
      documentTypeId: await world.typeId('P-DRVLIC'),
      number: NUMBER,
      expiryDate: inDays(5),
    });
    const shown = (await s.holder.get('expiry-watch')).text;
    expect(shown).not.toContain(draft.body.id);
    expect(shown).not.toContain(person.body.id);

    await world.run(
      `update person_record set status = 'offboarded', offboarded_at = now(),
         end_of_service_at = current_date where id = $1`,
      [s.person.id],
    );

    const after = items((await s.holder.get('expiry-watch')).body);
    expect(after.map((one) => one.documentId)).toEqual([s.licence]);
  });

  it('counts each person’s current papers, expired and due', async () => {
    const s = await company();

    const listed = await s.holder.get('people?limit=100');
    const one = (listed.body.data as unknown as { id: string; papers: object }[]).find(
      (row) => row.id === s.person.id,
    );

    expect(one?.papers).toMatchObject({ onFile: 3, expired: 1, expiringSoon: 1 });
    // The one that ran out is the first to expire.
    expect(one?.papers).toHaveProperty('next.expiryDate', inDays(-3));
  });

  it('gives another company nothing, on its own path or the holder’s', async () => {
    const s = await company();

    const theirs = await other.get('expiry-watch');
    expect(theirs.text).not.toContain(s.expired);
    expect(theirs.text).not.toContain(s.licence);
    for (const rest of ['expiry-watch', 'held-companies']) {
      const foreign = await other.call('GET', other.path(rest, s.holder.who.organisationId));
      expect([rest, foreign.status]).toEqual([rest, 404]);
    }
    const manager = await world.signedIn([]);
    for (const rest of ['expiry-watch', 'held-companies']) {
      expect([rest, (await manager.get(rest)).status]).toEqual([rest, 404]);
    }
  });

  it('names the companies whose papers it holds: itself and its record-only subcontractors', async () => {
    const holder = await world.signedIn(['hr_officer']);
    await world.run(`update participants set party_type = 'main_contractor' where id = $1`, [
      holder.who.participantId,
    ]);
    const sub = await world.recordOnlySubcontractor();

    const listed = await holder.get('held-companies');

    expect(listed.status, listed.text).toBe(200);
    const held = listed.body.data as unknown as { organisationId: string; own: boolean }[];
    expect(held[0]).toMatchObject({ organisationId: holder.who.organisationId, own: true });
    expect(held.map((row) => row.organisationId)).toContain(sub);
    expect(held.map((row) => row.organisationId)).not.toContain(other.who.organisationId);
    // Only a main contractor holds another company's papers.
    const enabling = await world.signedIn(['hr_officer']);
    await world.run(`update participants set party_type = 'enabling_contractor' where id = $1`, [
      enabling.who.participantId,
    ]);
    const plain = (await enabling.get('held-companies')).body.data as unknown as { own: boolean }[];
    expect(plain.map((row) => row.own)).toEqual([true]);
  });

  it('still names a company it holds records of, after that company leaves the project', async () => {
    const holder = await world.signedIn(['hr_officer']);
    const withPerson = await world.recordOnlySubcontractor();
    const withPaper = await world.recordOnlySubcontractor();
    const withNothing = await world.recordOnlySubcontractor();
    await world.newPerson(holder, { employerOrganisationId: withPerson });
    const paper = await holder.post('company-documents', {
      documentTypeId: await world.typeId('O-CLASS-DM'),
      companyOrganisationId: withPaper,
      expiryDate: '2030-01-01',
    });
    expect(paper.status, paper.text).toBe(201);
    await world.run(
      `update participants set status = 'removed' where organisation_id = any($1::uuid[])`,
      [[withPerson, withPaper, withNothing]],
    );

    const listed = (await holder.get('held-companies')).body.data as unknown as {
      organisationId: string;
      current: boolean;
    }[];
    const current = new Map(listed.map((row) => [row.organisationId, row.current]));

    expect(current.get(holder.who.organisationId)).toBe(true);
    expect(current.get(withPerson)).toBe(false);
    expect(current.get(withPaper)).toBe(false);
    // Nothing is held of it, so there is nothing to name.
    expect(current.has(withNothing)).toBe(false);
    // Another company's records name nobody to this one.
    const stranger = await world.signedIn(['hr_officer']);
    expect((await stranger.get('held-companies')).text).not.toContain(withPerson);
  });
});

describe('company documents', () => {
  it('are added, changed, submitted, renewed and archived', async () => {
    const created = await hr.post('company-documents', await classification());
    expect(created.status, created.text).toBe(201);
    const id = created.body.id;
    const base = `company-documents/${id}`;

    const changed = await hr.patch(base, 1, { issuer: 'DM', projectId: world.projectId });
    expect(changed.body.issuer).toBe('DM');
    expect((await hr.command(`${base}/submit`, 2)).body.state).toBe('submitted');
    const listed = await hr.get('company-documents?typeCode=O-CLASS-DM&state=submitted');
    expect(listed.body.data.map((row) => row.id)).toContain(id);
    expect((await hr.get(base)).body.referenceNo).toBe('999-CLASS-001');
    expect((await hr.command(`${base}/submit`, 3)).body.code).toBe('DOCUMENT_STATE_INVALID');
    expect((await hr.patch(base, 1, { issuer: 'x' })).body.code).toBe('STALE_VERSION');
    const locked = await hr.patch(base, 3, { expiryDate: '2030-01-01' });
    expect(locked.body.code).toBe('DOCUMENT_STATE_INVALID');

    const renewal = await hr.post(`${base}/renewals`, { expiryDate: '2028-01-01' });
    expect(renewal.status, renewal.text).toBe(201);
    const next = `company-documents/${renewal.body.id}`;
    expect((await hr.command(`${next}/submit`, 1)).status).toBe(200);
    expect((await hr.get(base)).body.state).toBe('superseded');
    expect((await hr.command(`${next}/archive`, 2)).body.state).toBe('archived');
  });

  it('holds those of a record-only subcontractor, on projects it is on', async () => {
    const sub = await world.recordOnlySubcontractor();
    const held = await hr.post('company-documents', {
      ...(await classification()),
      companyOrganisationId: sub,
    });
    expect(held.body.companyOrganisationId).toBe(sub);

    const foreign = await hr.post('company-documents', {
      ...(await classification()),
      companyOrganisationId: other.who.organisationId,
    });
    expect([foreign.status, foreign.body.code]).toEqual([422, 'REFERENCE_INVALID']);
    const project = await hr.post('company-documents', {
      ...(await classification()),
      projectId: randomUUID(),
    });
    expect(project.body.code).toBe('REFERENCE_INVALID');
  });
});

describe('another company and other roles', () => {
  /** One of everything of the first company, and every route that would reach it. */
  async function routes() {
    const person = await world.newPerson(hr);
    const document = await hr.post(`people/${person.id}/documents`, await passport());
    const paper = await hr.post('company-documents', await classification());
    const documents = `people/${person.id}/documents`;
    const reads = [
      'people',
      `people/${person.id}`,
      documents,
      `${documents}/${document.body.id}`,
      'company-documents',
      `company-documents/${paper.body.id}`,
    ];
    const writes: [Method, string, object][] = [
      [
        'POST',
        'people',
        {
          fullName: 'x',
          staffRoleId: await world.roleId(),
          emirateProfile: 'dubai',
          residencyRegime: 'expatriate',
        },
      ],
      ['PATCH', `people/${person.id}`, { emirateProfile: 'other' }],
      ['POST', documents, await passport()],
      ['PATCH', `${documents}/${document.body.id}`, { issuingBody: 'x' }],
      ['POST', `${documents}/${document.body.id}/submit`, {}],
      ['POST', `${documents}/${document.body.id}/archive`, {}],
      ['POST', `${documents}/${document.body.id}/renewals`, {}],
      ['POST', 'company-documents', await classification()],
      ['PATCH', `company-documents/${paper.body.id}`, { issuer: 'x' }],
      ['POST', `company-documents/${paper.body.id}/submit`, {}],
      ['POST', `company-documents/${paper.body.id}/archive`, {}],
      ['POST', `company-documents/${paper.body.id}/renewals`, {}],
    ];
    return { reads, writes };
  }

  const headers = () => ({ 'idempotency-key': `"${randomUUID()}"`, 'if-match': '"1"' });

  it('gets 404 on every route of the holder’s path', async () => {
    const { reads, writes } = await routes();

    for (const rest of reads) {
      const reply = await other.call('GET', other.path(rest, hr.who.organisationId));
      expect([rest, reply.status]).toEqual([rest, 404]);
    }
    for (const [method, rest, body] of writes) {
      const url = other.path(rest, hr.who.organisationId);
      const reply = await other.call(method, url, headers(), body);
      expect([method, rest, reply.status]).toEqual([method, rest, 404]);
    }
  });

  it('finds no record of the holder under its own path', async () => {
    const { reads, writes } = await routes();
    const byId = (rest: string) => /[0-9a-f-]{36}/.test(rest);

    for (const rest of reads.filter(byId)) {
      expect([rest, (await other.get(rest)).status]).toEqual([rest, 404]);
    }
    for (const [method, rest, body] of writes.filter(([, rest]) => byId(rest))) {
      const reply = await other.call(method, other.path(rest), headers(), body);
      expect([method, rest, reply.status]).toEqual([method, rest, 404]);
    }
    for (const list of ['people', 'company-documents']) {
      expect((await other.get(list)).body.data.map((row) => row.id)).not.toContain(
        reads[1]?.split('/')[1],
      );
    }
  });

  it.each([
    ['a project manager with no company role', [] as string[], false],
    ['the company’s administrator', ['organisation_admin'], false],
    ['the host’s tenant administrator', ['tenant_admin'], true],
  ])('gives %s nothing of their own company', async (_who, roles, host) => {
    const company = await world.signedIn(roles, { host });

    for (const rest of ['people', 'company-documents']) {
      expect([rest, (await company.get(rest)).status]).toEqual([rest, 404]);
    }
  });

  it('refuses every write of a suspended company', async () => {
    const company = await world.signedIn(['hr_officer']);
    await world.run(`update participants set status = 'suspended' where id = $1`, [
      company.who.participantId,
    ]);

    const write = await company.post('company-documents', await classification());

    expect(write.status).toBe(403);
  });
});
