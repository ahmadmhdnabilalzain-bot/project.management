import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedStaffDocumentCatalogue } from '../src/modules/staff-documents/index.js';
import { Database } from '../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

/**
 * The routes of a company's own papers for signed-in browsers, so that the roles are the ones the
 * session source reads from the database. Every route is called here.
 */

const TENANT = randomUUID();
const PROJECT = randomUUID();
const NUMBER = 'X7731905';
const NAME = 'Canary Worker Name';

let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;
let people: ReturnType<typeof seatsOn>;
const lines: string[] = [];

const run = <T extends object>(text: string, values: unknown[] = []) =>
  fixture.adminPool.query<T>(text, values);
const scalar = async (text: string, values: unknown[] = []) =>
  (await run<{ value: string }>(text, values)).rows[0]?.value ?? '';

/** A signed-in member of a new company with these company roles. */
async function signedIn(roles: readonly string[], host = false): Promise<Company> {
  const made = await people.seat(PROJECT);
  if (host) {
    const trigger = 'trigger organisations_tenant_owned_stays';
    await run(`alter table organisations disable ${trigger}`);
    await run(`update organisations set tenant_owned = false where tenant_owned`);
    await run(`update organisations set tenant_owned = true where id = $1`, [made.organisationId]);
    await run(`alter table organisations enable ${trigger}`);
  }
  await run(
    `insert into organisation_member_roles (tenant_id, membership_id, role_key)
     select tenant_id, id, role from memberships, unnest($2::text[]) role where user_id = $1`,
    [made.userId, roles],
  );
  const browser = new Browser(app);
  await browser.signIn(made.subject);
  return new Company(browser, made);
}

interface Body {
  readonly id: string;
  readonly code: string;
  readonly rowVersion: number;
  readonly state: string;
  readonly numberMask: string | null;
  readonly fullName: string;
  readonly residencyRegime?: string;
  readonly employerOrganisationId: string;
  readonly companyOrganisationId: string;
  readonly referenceNo: string | null;
  readonly issuer: string | null;
  readonly data: readonly Body[];
}

type Method = 'GET' | 'POST' | 'PATCH';

/** One signed-in company and the paths of its papers. */
class Company {
  constructor(
    private readonly browser: Browser,
    readonly who: Person,
  ) {}

  path(rest: string, organisationId = this.who.organisationId): string {
    return `/api/v1/organisations/${organisationId}/${rest}`;
  }

  async call(method: Method, url: string, headers: Record<string, string> = {}, body?: object) {
    const sent = method === 'GET' ? {} : { 'x-pm-csrf': '1', origin: ORIGIN, ...headers };
    const reply = await this.browser.request(method, url, sent, undefined, body);
    return {
      status: reply.statusCode,
      headers: reply.headers,
      text: reply.body,
      body: reply.json<Body>(),
    };
  }

  get = (rest: string) => this.call('GET', this.path(rest));
  post = (rest: string, body: object, key: string = randomUUID()) =>
    this.call('POST', this.path(rest), { 'idempotency-key': `"${key}"` }, body);
  command = (rest: string, version: number, key: string = randomUUID()) =>
    this.call(
      'POST',
      this.path(rest),
      { 'idempotency-key': `"${key}"`, 'if-match': `"${String(version)}"` },
      {},
    );
  patch = (rest: string, version: number, body: object) =>
    this.call('PATCH', this.path(rest), { 'if-match': `"${String(version)}"` }, body);
}

const typeId = (code: string) =>
  scalar(`select id as value from document_type where code = $1`, [code]);
const roleId = () => scalar(`select id as value from staff_role where code = 'site_engineer'`);

async function newPerson(company: Company, extra: object = {}): Promise<Body> {
  const reply = await company.post('people', {
    fullName: NAME,
    staffRoleId: await roleId(),
    emirateProfile: 'dubai',
    residencyRegime: 'expatriate',
    ...extra,
  });
  expect(reply.status, reply.text).toBe(201);
  return reply.body;
}

const passport = async () => ({
  documentTypeId: await typeId('P-PASSPORT'),
  number: NUMBER,
  issueDate: '2026-01-01',
  expiryDate: '2031-01-01',
});
const classification = async () => ({
  documentTypeId: await typeId('O-CLASS-DM'),
  referenceNo: '999-CLASS-001',
  issueDate: '2026-01-01',
  expiryDate: '2027-01-01',
});

/** A record-only subcontractor the company is the main contractor of. */
async function recordOnlySubcontractor(): Promise<string> {
  const id = await people.organisation('Sub');
  await run(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode, status)
     values ($1, $2, $3, 'domestic_subcontractor', 'record_only', 'active')`,
    [TENANT, PROJECT, id],
  );
  return id;
}

let hr: Company;
let other: Company;

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(4);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name) values ($1, $2, 'Tower')`, [
    PROJECT,
    TENANT,
  ]);
  const provisioning = new Database(fixture.adminPool, 10_000, { requireRestrictedRole: false });
  await provisioning.withTenant(TENANT, (tx) => seedStaffDocumentCatalogue(tx, TENANT));
  people = seatsOn(run, TENANT);
  app = await startAuthApp(
    {
      LOG_LEVEL: 'debug',
      CRYPTO_KEY_PROVIDER: 'development',
      CRYPTO_DEV_ROOT_KEY: randomBytes(32).toString('base64'),
      CRYPTO_ESCROW_KEY_FILE: '',
    },
    { write: (line) => lines.push(line) },
    database,
  );
  hr = await signedIn(['hr_officer']);
  other = await signedIn(['timekeeper_hr']);
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

describe('people', () => {
  it('adds, lists, reads and changes a worker, with the regime on a read only', async () => {
    const created = await newPerson(hr);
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
    await newPerson(hr);
    await newPerson(hr);

    const first = await hr.get('people?limit=1');

    expect(first.body.data).toHaveLength(1);
    const next = /<([^>]+)>/.exec(String(first.headers.link))?.[1] ?? '';
    const second = await hr.call('GET', next);
    expect(second.body.data[0]?.id).not.toBe(first.body.data[0]?.id);
  });

  it('holds a record-only subcontractor’s worker, and nobody else’s', async () => {
    const sub = await recordOnlySubcontractor();
    const held = await newPerson(hr, { employerOrganisationId: sub });
    expect(held.employerOrganisationId).toBe(sub);

    const foreign = await hr.post('people', {
      fullName: NAME,
      staffRoleId: await roleId(),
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
    const person = await newPerson(hr);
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
    const person = await newPerson(hr);
    const created = await hr.post(`people/${person.id}/documents`, await passport());

    const stored = await scalar(
      `select encode(number_enc, 'escape') as value from person_document where id = $1`,
      [created.body.id],
    );
    expect(stored).not.toContain(NUMBER);
    const kept = await scalar(
      `select coalesce(string_agg(t.row, ''), '') as value from (
         select a::text as row from audit_event a
         union all select k::text from idempotency_key k) t`,
    );
    expect(kept).not.toContain(NUMBER);
    const logged = lines.join('');
    expect(logged).toContain('Person document written');
    expect(logged).not.toContain(NUMBER);
    expect(logged).not.toContain(NAME);
  });

  it('answers each rule with its own code', async () => {
    const person = await newPerson(hr);
    const base = `people/${person.id}/documents`;
    const bare = await hr.post(base, { documentTypeId: await typeId('P-PASSPORT') });
    const submit = await hr.command(`${base}/${bare.body.id}/submit`, 1);
    expect([submit.status, submit.body.code]).toEqual([422, 'DOCUMENT_DATES_INVALID']);
    await hr.patch(`${base}/${bare.body.id}`, 1, { expiryDate: '2031-01-01' });
    const noNumber = await hr.command(`${base}/${bare.body.id}/submit`, 2);
    expect(noNumber.body.code).toBe('DOCUMENT_NUMBER_REQUIRED');

    const company = await hr.post(base, { documentTypeId: await typeId('O-ISO') });
    expect(company.body.code).toBe('DOCUMENT_TYPE_NOT_APPLICABLE');
    const unknown = await hr.post(base, { documentTypeId: randomUUID() });
    expect(unknown.body.code).toBe('REFERENCE_INVALID');
    const archive = await hr.command(`${base}/${bare.body.id}/archive`, 2);
    expect(archive.body.code).toBe('DOCUMENT_STATE_INVALID');
    const renew = await hr.post(`${base}/${bare.body.id}/renewals`, {});
    expect(renew.body.code).toBe('DOCUMENT_ALREADY_SUPERSEDED');

    await run(
      `update person_record set status = 'offboarded', offboarded_at = now(),
         end_of_service_at = current_date where id = $1`,
      [person.id],
    );
    const added = await hr.post(base, await passport());
    expect([added.status, added.body.code]).toEqual([422, 'PERSON_OFFBOARDED']);
  });

  it('runs a command once per key, and needs both headers', async () => {
    const person = await newPerson(hr);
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

  async function submittedPaper(company: Company, base: string, values: object): Promise<string> {
    const created = await company.post(base, values);
    expect(created.status, created.text).toBe(201);
    const done = await company.command(`${base}/${created.body.id}/submit`, 1);
    expect(done.status, done.text).toBe(200);
    return created.body.id;
  }

  /** A company with one worker holding an expired, a soon-due and a far paper, and a health one. */
  async function company() {
    const holder = await signedIn(['hr_officer']);
    const person = await newPerson(holder);
    const base = `people/${person.id}/documents`;
    const paper = async (code: string, days: number) =>
      submittedPaper(holder, base, {
        documentTypeId: await typeId(code),
        number: NUMBER,
        issueDate: '2020-01-01',
        expiryDate: inDays(days),
      });
    const expired = await paper('P-PASSPORT', -3);
    const soon = await paper('P-EID', 20);
    const far = await paper('P-RESVISA', 400);
    const licence = await submittedPaper(holder, 'company-documents', {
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
      documentTypeId: await typeId('P-DRVLIC'),
      number: NUMBER,
      expiryDate: inDays(5),
    });
    const shown = (await s.holder.get('expiry-watch')).text;
    expect(shown).not.toContain(draft.body.id);
    expect(shown).not.toContain(person.body.id);

    await run(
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

    expect(one?.papers).toEqual({ onFile: 3, expired: 1, expiringSoon: 1 });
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
    const manager = await signedIn([]);
    for (const rest of ['expiry-watch', 'held-companies']) {
      expect([rest, (await manager.get(rest)).status]).toEqual([rest, 404]);
    }
  });

  it('names the companies whose papers it holds: itself and its record-only subcontractors', async () => {
    const holder = await signedIn(['hr_officer']);
    await run(`update participants set party_type = 'main_contractor' where id = $1`, [
      holder.who.participantId,
    ]);
    const sub = await recordOnlySubcontractor();

    const listed = await holder.get('held-companies');

    expect(listed.status, listed.text).toBe(200);
    const held = listed.body.data as unknown as { organisationId: string; own: boolean }[];
    expect(held[0]).toMatchObject({ organisationId: holder.who.organisationId, own: true });
    expect(held.map((row) => row.organisationId)).toContain(sub);
    expect(held.map((row) => row.organisationId)).not.toContain(other.who.organisationId);
    // Only a main contractor holds another company's papers.
    const enabling = await signedIn(['hr_officer']);
    await run(`update participants set party_type = 'enabling_contractor' where id = $1`, [
      enabling.who.participantId,
    ]);
    const plain = (await enabling.get('held-companies')).body.data as unknown as { own: boolean }[];
    expect(plain.map((row) => row.own)).toEqual([true]);
  });
});

describe('company documents', () => {
  it('are added, changed, submitted, renewed and archived', async () => {
    const created = await hr.post('company-documents', await classification());
    expect(created.status, created.text).toBe(201);
    const id = created.body.id;
    const base = `company-documents/${id}`;

    const changed = await hr.patch(base, 1, { issuer: 'DM', projectId: PROJECT });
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
    const sub = await recordOnlySubcontractor();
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
    const person = await newPerson(hr);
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
          staffRoleId: await roleId(),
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
    const company = await signedIn(roles, host);

    for (const rest of ['people', 'company-documents']) {
      expect([rest, (await company.get(rest)).status]).toEqual([rest, 404]);
    }
  });

  it('refuses every write of a suspended company', async () => {
    const company = await signedIn(['hr_officer']);
    await run(`update participants set status = 'suspended' where id = $1`, [
      company.who.participantId,
    ]);

    const write = await company.post('company-documents', await classification());

    expect(write.status).toBe(403);
  });
});
