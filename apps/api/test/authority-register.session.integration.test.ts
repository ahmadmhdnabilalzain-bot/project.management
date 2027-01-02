/**
 * The authority register (M12-2a, design `authority-approvals-and-inspections.md` §2.4, §3.1 and
 * §5), with real sessions: the host sets the facts and the list derives itself, the companies file
 * certificates, the gates follow, and the developer decides a waiver.
 */
import { type MinioFixture, startMinio } from './support/minio.js';
import { seatReader } from '../src/modules/platform/notifications/seat-reader.js';
import { AuthorityRegisterReads } from '../src/modules/authority-approvals/register/authority-register.read.js';
import { developerApprovers } from '../src/modules/authority-approvals/register/developer-approvers.js';
import {
  type AuthorityGateResult,
  authorityGateListSchema,
  authorityGateSchema,
  type AuthorityRequirement,
  authorityRequirementListSchema,
  authorityRequirementSchema,
  type HandoverPrerequisitesWidget,
  type NocWidget,
  type WidgetData,
} from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authorityRemovedFromGateNotification } from '../src/modules/authority-approvals/register/authority.notifications.js';
import { authorityAttachments } from '../src/modules/authority-approvals/register/authority.attachments.js';
import { AuthorityRegisterRepository } from '../src/modules/authority-approvals/register/authority-register.repository.js';
import type { Database } from '../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();
const OTHER_PROJECT = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}`;
const PROFILE = {
  jurisdiction: { level: 'emirate', emirate: 'dubai' },
  attributes: { buildingClass: 'non_villa', storeysAboveGround: 8, basementLevels: 1 },
};

let fixture: MigratedPostgres;
let database: Database;
let minio: MinioFixture;
let app: StartedAuthApp;
/** The developer's project director: a senior seat of the host, who also decides waivers. */
let host: Person;
/** A second person of the developer, who may only look. */
type Delivery = Parameters<
  ReturnType<typeof authorityRemovedFromGateNotification>['recipients']
>[0];

let representative: Person;
let contractor: Person;
let consultant: Person;
let rival: Person;
/** On the project, with no permission on the register. */
let bystander: Person;
/** On another project only. */
let stranger: Person;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

async function as(person: Person): Promise<Browser> {
  const browser = new Browser(app);
  await browser.signIn(person.subject);
  return browser;
}

async function appoint(person: Person, partyType: string, role: string): Promise<void> {
  await run(`update organisations set party_types = array[$2]::text[] where id = $1`, [
    person.organisationId,
    partyType,
  ]);
  await run(`update participants set party_type = $2 where id = $1`, [
    person.participantId,
    partyType,
  ]);
  await run(
    `update project_member_roles set role_key = $2,
       abac_conditions = '{"disciplines":"all","locations":"all"}' where project_member_id in
       (select id from project_members where user_id = $1)`,
    [person.userId, role],
  );
}

async function company(partyType: string, role: string, project = PROJECT): Promise<Person> {
  const person = await seatsOn(run, TENANT).seat(project);
  await appoint(person, partyType, role);
  return person;
}

const headers = (version?: number, key: string = randomUUID()) => ({
  'x-pm-csrf': '1',
  origin: ORIGIN,
  'idempotency-key': `"${key}"`,
  ...(version === undefined ? {} : { 'if-match': `"${String(version)}"` }),
});

type Method = 'POST' | 'PATCH' | 'PUT';

async function send(
  person: Person,
  method: Method,
  url: string,
  body?: object,
  version?: number,
  key?: string,
) {
  const browser = await as(person);
  return browser.request(method, `${BASE}${url}`, headers(version, key), undefined, body);
}

const get = async (person: Person, url: string) =>
  (await as(person)).request('GET', `${BASE}${url}`);

async function list(person: Person, query = '') {
  const response = await get(person, `/authority-requirements${query}`);
  expect(response.statusCode, response.body).toBe(200);
  return authorityRequirementListSchema.parse(response.json());
}

async function item(person: Person, slug: string): Promise<AuthorityRequirement> {
  const found = (await list(person)).items.find((one) => one.requirementKey === slug);
  if (found === undefined) throw new Error(`No requirement "${slug}".`);
  return found;
}

async function gate(person: Person, key: string): Promise<AuthorityGateResult> {
  const response = await get(person, `/stage-gates/${key}`);
  expect(response.statusCode, response.body).toBe(200);
  return authorityGateSchema.strict().parse(response.json());
}

/** A file on the requirement, as the attachment module leaves it. */
async function attach(person: Person, requirementId: string, status = 'clean'): Promise<string> {
  const id = randomUUID();
  await run(
    `insert into attachments (id, tenant_id, project_id, record_type, record_id, uploaded_by,
       original_filename, declared_content_type, size_bytes, status, storage_key, scanned_at)
     values ($1, $2, $3, 'authority_requirement', $4, $5, 'certificate.pdf', 'application/pdf',
       100, $6, $7, now())`,
    [id, TENANT, PROJECT, requirementId, person.userId, status, `${TENANT}/${id}`],
  );
  return id;
}

let reference = 0;
const certificate = (attachmentId: string, extra: object = {}) => ({
  referenceNo: `REF-${String((reference += 1))}`,
  issueDate: '2026-02-01',
  expiryDate: '2099-01-01',
  attachmentId,
  ...extra,
});

async function file(person: Person, slug: string, extra: object = {}) {
  const row = await item(contractor, slug);
  const attachmentId = await attach(person, row.id);
  return send(
    person,
    'POST',
    `/authority-requirements/${row.id}/documents`,
    certificate(attachmentId, extra),
  );
}

/** Names the company that is to obtain an item, as the host may. */
const obtains = (person: Person, slug: string) =>
  run(
    `update authority_requirements set obtained_by_org_id = $3
       where project_id = $1 and requirement_key = $2`,
    [PROJECT, slug, person.organisationId],
  );

async function ok(response: Promise<{ statusCode: number; body: string }>, status = 200) {
  const got = await response;
  expect(got.statusCode, got.body).toBe(status);
  return got.body;
}

const code = async (response: Promise<{ statusCode: number; body: string }>) => {
  const got = await response;
  return [got.statusCode, (JSON.parse(got.body) as { code?: string }).code];
};

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(4);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  for (const [id, codeName] of [
    [PROJECT, 'TWR'],
    [OTHER_PROJECT, 'OTH'],
  ]) {
    await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', $3)`, [
      id,
      TENANT,
      codeName,
    ]);
  }
  representative = await company('developer', 'developer_representative');
  await run(`update organisations set tenant_owned = true where id = $1`, [
    representative.organisationId,
  ]);
  host = await seatsOn(run, TENANT).colleague(PROJECT, representative, 'project_director');
  await run(
    `update project_member_roles set abac_conditions = '{"disciplines":"all","locations":"all"}'
       where project_member_id in (select id from project_members where user_id = $1)`,
    [host.userId],
  );
  contractor = await company('main_contractor', 'permits_liaison');
  consultant = await company('lead_consultant', 'resident_engineer');
  rival = await company('enabling_contractor', 'permits_liaison');
  bystander = await company('enabling_contractor', 'foreman');
  stranger = await company('main_contractor', 'permits_liaison', OTHER_PROJECT);
  minio = await startMinio('pm-authority-files');
  app = await startAuthApp(
    {
      S3_ENDPOINT: minio.config.endpoint ?? '',
      S3_REGION: minio.config.region,
      S3_BUCKET: minio.config.bucket,
      S3_ACCESS_KEY_ID: minio.config.accessKeyId,
      S3_SECRET_ACCESS_KEY: minio.config.secretAccessKey,
      S3_UPLOAD_ACCESS_KEY_ID: minio.config.upload.accessKeyId,
      S3_UPLOAD_SECRET_ACCESS_KEY: minio.config.upload.secretAccessKey,
      S3_FORCE_PATH_STYLE: 'true',
    },
    undefined,
    database,
  );
});

afterAll(async () => {
  await closeAuthApps();
  await minio.stop();
  await fixture.stop();
});

describe('the project facts and the derived list', () => {
  it('is empty, and cannot be refreshed, before the host sets the facts', async () => {
    const view = await get(contractor, '/authority-profile');
    expect(view.json()).toEqual({ profile: null, rowVersion: 0 });
    expect((await list(contractor)).items).toEqual([]);
    expect(await code(send(host, 'POST', '/authority-requirements/refresh'))).toEqual([
      422,
      'AUTHORITY_PROFILE_MISSING',
    ]);
  });

  it('refuses the facts and the refresh from everybody but the host’s senior seats', async () => {
    for (const person of [contractor, consultant, representative, bystander]) {
      await ok(send(person, 'PUT', '/authority-profile', PROFILE), 403);
      await ok(send(person, 'POST', '/authority-requirements/refresh'), 403);
    }
    await ok(send(stranger, 'PUT', '/authority-profile', PROFILE), 404);
  });

  it('refuses a fact the rules do not know', async () => {
    const wrong = { ...PROFILE, attributes: { colour: 'blue' } };
    await ok(send(host, 'PUT', '/authority-profile', wrong), 400);
    await ok(
      send(host, 'PUT', '/authority-profile', {
        ...PROFILE,
        jurisdiction: { level: 'emirate', emirate: 'atlantis' },
      }),
      400,
    );
  });

  it('derives the requirements as soon as the facts are saved', async () => {
    const saved = await ok(send(host, 'PUT', '/authority-profile', PROFILE));
    expect(JSON.parse(saved)).toMatchObject({ rowVersion: 1, profile: PROFILE });

    const { items, mayRefresh } = await list(host);
    expect(mayRefresh).toBe(true);
    expect(items.length).toBeGreaterThan(8);
    expect(items.every((one) => one.ref.startsWith('ARQ-'))).toBe(true);
    // The demo pack cites an unverified source: it says so.
    expect(items.every((one) => one.source?.verified === false)).toBe(true);
    // Each item is resolved to the one company of its party type.
    const byKey = new Map(items.map((one) => [one.requirementKey, one]));
    expect(byKey.get('demo_site_registration')?.obtainedByOrgId).toBe(host.organisationId);
    expect(byKey.get('demo_preliminary_design_approval')?.obtainedByOrgId).toBe(
      consultant.organisationId,
    );
    expect(byKey.get('demo_building_permit')?.obtainedByOrgId).toBe(contractor.organisationId);
    expect(byKey.get('demo_utility_connection_noc')?.state).toBe('unanswered');
    expect((await list(contractor)).mayRefresh).toBe(false);
  });

  it('asks for the version once the facts are set, and refreshing again changes nothing', async () => {
    await ok(send(host, 'PUT', '/authority-profile', PROFILE), 428);
    await ok(send(host, 'PUT', '/authority-profile', PROFILE, 7), 409);
    const result: unknown = JSON.parse(
      await ok(send(host, 'POST', '/authority-requirements/refresh')),
    );
    expect(result).toMatchObject({ inserted: 0, updated: 0, withdrawn: 0 });
  });

  it('drops the word "verified" from a source that lost it', async () => {
    const slug = 'demo_building_permit';
    await run(
      `update authority_requirements set source_verified = true, obtained_by_allowed = '{}'
         where project_id = $1 and requirement_key = $2`,
      [PROJECT, slug],
    );
    await ok(send(host, 'POST', '/authority-requirements/refresh'));
    expect((await item(host, slug)).source?.verified).toBe(false);
    const { rows } = await run(
      `select obtained_by_allowed as allowed from authority_requirements
         where project_id = $1 and requirement_key = $2`,
      [PROJECT, slug],
    );
    expect(rows).toEqual([{ allowed: ['lead_consultant', 'main_contractor'] }]);
  });

  it('shows the register to those who may view it, and to nobody else', async () => {
    for (const person of [host, representative, contractor, consultant]) {
      expect((await list(person)).items.length).toBeGreaterThan(8);
    }
    const one = await item(contractor, 'demo_building_permit');
    for (const path of [
      '/authority-requirements',
      `/authority-requirements/${one.id}`,
      `/authority-requirements/${one.id}/documents`,
      '/authority-profile',
      '/stage-gates',
      '/stage-gates/site_start',
    ]) {
      expect([path, (await get(bystander, path)).statusCode]).toEqual([path, 404]);
      expect([path, (await get(stranger, path)).statusCode]).toEqual([path, 404]);
    }
    expect((await get(contractor, `/authority-requirements/${randomUUID()}`)).statusCode).toBe(404);
    expect((await get(contractor, '/stage-gates/party')).statusCode).toBe(404);
  });
});

describe('certificates', () => {
  it('are refused from a company that has nothing to do with the item', async () => {
    await obtains(contractor, 'demo_site_registration');
    const row = await item(contractor, 'demo_site_registration');
    const attachmentId = await attach(rival, row.id);
    const url = `/authority-requirements/${row.id}/documents`;
    expect(await code(send(rival, 'POST', url, certificate(attachmentId)))).toEqual([
      422,
      'UPLOADER_NOT_RESPONSIBLE_PARTY',
    ]);
    // A consultant that neither obtains the item nor hosts is no more its uploader than a rival.
    expect(await code(send(consultant, 'POST', url, certificate(attachmentId)))).toEqual([
      422,
      'UPLOADER_NOT_RESPONSIBLE_PARTY',
    ]);
    await ok(send(bystander, 'POST', url, certificate(attachmentId)), 404);
    await ok(send(stranger, 'POST', url, certificate(attachmentId)), 404);
  });

  it('wait for what they depend on, and open a gate item by item', async () => {
    expect(await code(file(contractor, 'demo_preliminary_design_approval'))).toEqual([
      422,
      'REQUIREMENT_DEPENDENCY_UNMET',
    ]);
    const before = await gate(consultant, 'permit_application');
    expect(before).toMatchObject({ state: 'blocked', coverage: 'partial' });
    expect(before.counts.unanswered).toBe(1);

    await ok(file(contractor, 'demo_site_registration'));
    await ok(file(contractor, 'demo_preliminary_design_approval'));

    const row = await item(consultant, 'demo_preliminary_design_approval');
    expect(row).toMatchObject({ state: 'met', obtainedByOrgId: consultant.organisationId });
    expect(row.currentDocument?.uploadedByOrgId).toBe(contractor.organisationId);
    const after = await gate(consultant, 'permit_application');
    expect(after.counts.missing).toBe(before.counts.missing - 2);
  });

  it('move the item’s version with every file, so a stale screen cannot act', async () => {
    await obtains(contractor, 'demo_site_registration');
    const before = await item(contractor, 'demo_site_registration');
    await ok(file(contractor, 'demo_site_registration'));
    const after = await item(contractor, 'demo_site_registration');
    expect(after.rowVersion).toBeGreaterThan(before.rowVersion);
  });

  it('keeps every file, the newest as the current one', async () => {
    await obtains(contractor, 'demo_site_registration');
    const row = await item(contractor, 'demo_site_registration');
    await ok(file(contractor, 'demo_site_registration'));
    const response = await get(consultant, `/authority-requirements/${row.id}/documents`);
    const { items } = response.json<{ items: { status: string }[] }>();
    expect(items.map((one) => one.status)).toEqual(['current', 'superseded', 'superseded']);
  });

  it('refuses a reference twice, a file of another record, and a price in words', async () => {
    await obtains(contractor, 'demo_site_registration');
    const row = await item(contractor, 'demo_site_registration');
    const url = `/authority-requirements/${row.id}/documents`;
    const taken = certificate(await attach(contractor, row.id), { referenceNo: 'SAME-1' });
    await ok(send(contractor, 'POST', url, taken));
    const again = { ...taken, attachmentId: await attach(contractor, row.id) };
    expect(await code(send(contractor, 'POST', url, again))).toEqual([400, 'VALIDATION_FAILED']);
    // The same item may file it again as a correction, which says what it corrects and why.
    const corrected = { ...again, correctionReason: 'The wrong file was chosen.' };
    await ok(send(contractor, 'POST', url, corrected));
    const [newest, before] = (await get(contractor, url.replace(BASE, ''))).json<{
      items: { supersedesDocumentId: string | null; id: string }[];
    }>().items;
    expect(newest?.supersedesDocumentId).toBe(before?.id);
    // Another item never takes it.
    const other = await item(contractor, 'demo_site_safety_notice');
    const theirs = certificate(await attach(contractor, other.id), {
      referenceNo: 'SAME-1',
      correctionReason: 'Mine.',
    });
    expect(
      await code(send(contractor, 'POST', `/authority-requirements/${other.id}/documents`, theirs)),
    ).toEqual([422, 'DUPLICATE_AUTHORITY_REFERENCE']);

    const elsewhere = await item(contractor, 'demo_site_safety_notice');
    const foreign = certificate(await attach(contractor, elsewhere.id));
    expect(await code(send(contractor, 'POST', url, foreign))).toEqual([422, 'REFERENCE_INVALID']);
    const infected = certificate(await attach(contractor, row.id, 'infected'));
    expect(await code(send(contractor, 'POST', url, infected))).toEqual([400, 'VALIDATION_FAILED']);
    const priced = certificate(await attach(contractor, row.id), {
      expiryDate: undefined,
      noExpiryReason: 'The fee of AED 5,000 was paid.',
    });
    await ok(send(contractor, 'POST', url, priced), 422);
  });

  it('counts an unscanned file as in progress and an old one as expired', async () => {
    const row = await item(contractor, 'demo_soil_investigation_report');
    const url = `/authority-requirements/${row.id}/documents`;
    const waiting = certificate(await attach(contractor, row.id, 'quarantined'));
    await ok(send(contractor, 'POST', url, waiting));
    expect((await item(contractor, 'demo_soil_investigation_report')).state).toBe('in_progress');
    await ok(file(contractor, 'demo_site_safety_notice', { expiryDate: '2026-03-01' }));
    expect((await item(contractor, 'demo_site_safety_notice')).state).toBe('expired');
  });

  it('answers a repeated request with the same result and files once', async () => {
    const row = await item(contractor, 'demo_civil_protection_design_approval');
    const url = `/authority-requirements/${row.id}/documents`;
    const body = certificate(await attach(contractor, row.id));
    const key = randomUUID();
    const first = await ok(send(contractor, 'POST', url, body, undefined, key));
    const second = await ok(send(contractor, 'POST', url, body, undefined, key));
    expect(JSON.parse(second)).toEqual(JSON.parse(first));
    const documents = await get(contractor, url.replace(BASE, ''));
    expect(documents.json<{ items: unknown[] }>().items).toHaveLength(1);
  });
});

describe('acceptance', () => {
  it('is by the consultant, of the file they were shown', async () => {
    // No entry of the demo pack asks for acceptance, so one row is told to.
    const slug = 'demo_civil_protection_design_approval';
    await obtains(contractor, slug);
    await run(
      `update authority_requirements set needs_acceptance = true
         where project_id = $1 and requirement_key = $2`,
      [PROJECT, slug],
    );
    await ok(file(contractor, slug));
    const waiting = await item(consultant, slug);
    expect(waiting).toMatchObject({ state: 'awaiting_acceptance' });
    const url = `/authority-requirements/${waiting.id}/accept`;

    await ok(send(contractor, 'POST', url, undefined, waiting.rowVersion), 403);
    await ok(send(bystander, 'POST', url, undefined, waiting.rowVersion), 404);
    await ok(send(stranger, 'POST', url, undefined, waiting.rowVersion), 404);
    await ok(send(consultant, 'POST', url), 428);

    // A newer file arrives: the version the consultant read no longer accepts anything.
    await ok(file(contractor, slug));
    await ok(send(consultant, 'POST', url, undefined, waiting.rowVersion), 409);

    const fresh = await item(consultant, slug);
    await ok(send(consultant, 'POST', url, undefined, fresh.rowVersion));
    expect((await item(contractor, slug)).state).toBe('met');
  });

  const SLUG = 'demo_civil_protection_design_approval';
  const acceptOf = async (person: Person) => {
    const row = await item(person, SLUG);
    return send(
      person,
      'POST',
      `/authority-requirements/${row.id}/accept`,
      undefined,
      row.rowVersion,
    );
  };

  it('waits again for a newer file, and the accepted one counts on', async () => {
    await ok(file(contractor, SLUG));
    const again = await item(consultant, SLUG);
    expect(again).toMatchObject({ state: 'met', may: { accept: true } });
    expect(again.currentDocument?.acceptedAt).toBeNull();
  });

  it('waits for the virus scan', async () => {
    const row = await item(contractor, SLUG);
    const attachmentId = await attach(contractor, row.id, 'quarantined');
    const url = `/authority-requirements/${row.id}/documents`;
    await ok(send(contractor, 'POST', url, certificate(attachmentId)));
    expect((await item(consultant, SLUG)).may.accept).toBe(false);
    expect(await code(acceptOf(consultant))).toEqual([422, 'REQUIREMENT_NOT_OPEN']);
    await run(`update attachments set status = 'clean' where id = $1`, [attachmentId]);
    expect((await item(consultant, SLUG)).may.accept).toBe(true);
  });

  it('is never by the person who filed the file; a second person of that company may', async () => {
    const second = await seatsOn(run, TENANT).colleague(PROJECT, host, 'project_director');
    await run(
      `update project_member_roles set abac_conditions = '{"disciplines":"all","locations":"all"}'
         where project_member_id in (select id from project_members where user_id = $1)`,
      [second.userId],
    );
    // The host files too.
    await ok(file(host, SLUG));
    expect((await item(host, SLUG)).may.accept).toBe(false);
    await ok(acceptOf(host), 403);
    expect((await item(second, SLUG)).may.accept).toBe(true);
    await ok(acceptOf(second));
    expect((await item(contractor, SLUG)).state).toBe('met');
    // The waiver tests count the developer's approvers: this one leaves.
    await run(`update project_members set deleted_at = now() where user_id = $1`, [second.userId]);
  });

  it('is never by the person who supplied the file that somebody else filed', async () => {
    const row = await item(contractor, SLUG);
    const attachmentId = await attach(consultant, row.id);
    const url = `/authority-requirements/${row.id}/documents`;
    await ok(send(contractor, 'POST', url, certificate(attachmentId)));
    expect((await item(consultant, SLUG)).may.accept).toBe(false);
    await ok(acceptOf(consultant), 403);
  });

  it('is refused to a company that is suspended or gone', async () => {
    await ok(file(contractor, SLUG));
    const row = await item(contractor, SLUG);
    const url = `/authority-requirements/${row.id}/accept`;
    const browser = await as(consultant);
    const attempt = () =>
      browser.request('POST', `${BASE}${url}`, headers(row.rowVersion), undefined, undefined);
    for (const change of [`status = 'suspended'`, `deleted_at = now()`]) {
      await run(`update participants set ${change} where id = $1`, [consultant.participantId]);
      expect((await attempt()).statusCode, change).toBeGreaterThanOrEqual(401);
      await run(`update participants set status = 'active', deleted_at = null where id = $1`, [
        consultant.participantId,
      ]);
    }
    expect((await item(contractor, SLUG)).currentDocument?.acceptedAt).toBeNull();
  });

  it('takes a file only from a company that may file the certificate', async () => {
    const row = await item(contractor, 'demo_building_permit');
    const attachable = authorityAttachments(database, new AuthorityRegisterRepository());
    const takes = (person: Person) =>
      attachable.takesFiles?.(
        { tenantId: TENANT, projectId: PROJECT, partyOrgId: person.organisationId },
        row.id,
      );
    expect(await takes(contractor)).toBe(true);
    expect(await takes(host)).toBe(true);
    expect(await takes(consultant)).toBe(false);
    expect(await takes(rival)).toBe(false);
  });
});

describe('a replacement certificate', () => {
  it('is refused when it is expired and the one in force is not', async () => {
    const slug = 'demo_site_registration';
    await ok(file(host, slug));
    const old = { issueDate: '2020-01-01', expiryDate: '2020-12-31' };
    expect(await code(file(host, slug, old))).toEqual([400, 'VALIDATION_FAILED']);
  });
});

describe('a change of the project facts', () => {
  const lower = {
    ...PROFILE,
    attributes: { ...PROFILE.attributes, storeysAboveGround: 2 },
  };
  const version = async () =>
    (await get(host, '/authority-profile')).json<{ rowVersion: number }>().rowVersion;
  const save = async (body: object) =>
    send(host, 'PUT', '/authority-profile', body, await version());
  const SLUG = 'demo_civil_protection_design_approval';

  it('that takes a required item off its gate needs a reason', async () => {
    const refused = await save(lower);
    expect(await code(Promise.resolve(refused))).toEqual([422, 'AUTHORITY_REASON_REQUIRED']);
    expect(refused.body).toContain((await item(host, SLUG)).ref);
    expect((await item(host, SLUG)).applicability).toBe('applies');
    await ok(save({ ...lower, reason: 'It saves AED 5,000.' }), 422);
  });

  it('with one, keeps the reason on the item and tells the developer’s approvers', async () => {
    await ok(save({ ...lower, reason: 'The tower was cut to two floors.' }));
    expect(await item(host, SLUG)).toMatchObject({
      applicability: 'not_applicable',
      applicabilityReason: 'The tower was cut to two floors.',
    });
    const { rows } = await run(
      `select payload from outbox_event where event_type = 'authority_requirement.removed_from_gate.v1'`,
    );
    expect(rows).toHaveLength(1);
    // Back to what it was: nothing leaves a gate, so nothing needs a reason.
    await ok(save(PROFILE));
    expect(await item(host, SLUG)).toMatchObject({
      applicability: 'applies',
      applicabilityReason: null,
    });
  });

  it('tells every developer approver but the one who made the change', async () => {
    const notification = authorityRemovedFromGateNotification({ warn: () => undefined });
    const told = (actorId: string) =>
      database.withScope({ tenantId: TENANT, projectId: PROJECT }, (tx) =>
        notification.recipients({
          tx,
          event: {
            envelope: { tenantId: TENANT, projectId: PROJECT, actor: { id: actorId } },
          } as Delivery['event'],
        }),
      );
    const everybody = (await told(randomUUID())).map((one) => one.userId);
    expect(everybody).toContain(host.userId);
    expect(everybody).not.toContain(contractor.userId);
    expect((await told(host.userId)).map((one) => one.userId)).not.toContain(host.userId);
  });

  it('is kept by the first of two first saves', async () => {
    await seatsOn(run, TENANT).alsoSeat(host, OTHER_PROJECT);
    await appoint(host, 'developer', 'project_director');
    await run(`update participants set party_type = 'developer' where organisation_id = $1`, [
      host.organisationId,
    ]);
    const url = `/api/v1/projects/${OTHER_PROJECT}/authority-profile`;
    const browser = await as(host);
    // The first save is held open: the second reads no facts yet, then waits behind its row.
    const first = await fixture.adminPool.connect();
    try {
      await first.query('begin');
      await first.query(
        `insert into authority_project_profiles
           (tenant_id, project_id, jurisdiction_level, emirate, attributes, updated_by)
         values ($1, $2, 'emirate', 'dubai', '{}', $3)`,
        [TENANT, OTHER_PROJECT, host.userId],
      );
      const second = browser.request('PUT', url, headers(), undefined, PROFILE);
      await expect
        .poll(async () => (await run(`select 1 from pg_locks where not granted`)).rowCount)
        .toBeGreaterThan(0);
      await first.query('commit');
      expect((await second).statusCode).toBe(409);
    } finally {
      first.release();
    }
  });
});

describe('the obtainer and the applicability', () => {
  it('show an item nobody is named for at the top of the list', async () => {
    await run(
      `update authority_requirements set obtained_by_org_id = null
       where project_id = $1 and requirement_key = 'demo_utility_final_connection'`,
      [PROJECT],
    );
    expect((await list(host)).items[0]?.requirementKey).toBe('demo_utility_final_connection');
  });

  it('are changed by the host within what the rule allows', async () => {
    const row = await item(host, 'demo_final_design_approval');
    const url = `/authority-requirements/${row.id}`;
    const toContractor = {
      obtainedByOrgId: contractor.organisationId,
      obtainedByReason: 'The contractor designs it.',
    };
    await ok(send(contractor, 'PATCH', url, toContractor, row.rowVersion), 403);
    await ok(send(host, 'PATCH', url, toContractor), 428);
    await ok(send(host, 'PATCH', url, toContractor, row.rowVersion + 3), 409);
    expect(
      await code(
        send(
          host,
          'PATCH',
          url,
          { ...toContractor, obtainedByOrgId: rival.organisationId },
          row.rowVersion,
        ),
      ),
    ).toEqual([422, 'OBTAINED_BY_NOT_ALLOWED']);

    await ok(send(host, 'PATCH', url, toContractor, row.rowVersion));
    await ok(send(host, 'POST', '/authority-requirements/refresh'));
    // A person's choice outlives a refresh.
    expect((await item(host, 'demo_final_design_approval')).obtainedByOrgId).toBe(
      contractor.organisationId,
    );
  });

  it('let only the host drop a conditional item that already applies', async () => {
    const noc = await item(host, 'demo_utility_connection_noc');
    const url = `/authority-requirements/${noc.id}`;
    await ok(send(consultant, 'PATCH', url, { applicability: 'applies' }, noc.rowVersion), 403);
    await ok(send(host, 'PATCH', url, { applicability: 'applies' }, noc.rowVersion));
    const applies = await item(host, 'demo_utility_connection_noc');
    const drop = { applicability: 'not_applicable', applicabilityReason: 'Not needed.' };
    await ok(send(contractor, 'PATCH', url, drop, applies.rowVersion), 403);
  });

  it('refuse the obtaining company that drops its own settled item', async () => {
    const shoring = await item(contractor, 'demo_shoring_permit');
    expect(shoring).toMatchObject({
      applicability: 'applies',
      obtainedByOrgId: contractor.organisationId,
    });
    expect(shoring.may.answerApplicability).toBe(false);
    const drop = { applicability: 'not_applicable', applicabilityReason: 'Not needed.' };
    const url = `/authority-requirements/${shoring.id}`;
    await ok(send(contractor, 'PATCH', url, drop, shoring.rowVersion), 403);
  });

  it('let the host answer a conditional item, never drop a required one', async () => {
    const noc = await item(consultant, 'demo_utility_connection_noc');
    const url = `/authority-requirements/${noc.id}`;
    const answer = {
      applicability: 'not_applicable',
      applicabilityReason: 'The plot is already connected.',
    };
    await ok(send(rival, 'PATCH', url, answer, noc.rowVersion), 403);
    await ok(send(bystander, 'PATCH', url, answer, noc.rowVersion), 403);
    await ok(send(host, 'PATCH', url, answer, noc.rowVersion));
    expect((await item(consultant, 'demo_utility_connection_noc')).state).toBe('not_applicable');
    expect((await gate(host, 'permit_application')).counts.unanswered).toBe(0);

    const required = await item(host, 'demo_completion_certificate');
    expect(
      await code(
        send(host, 'PATCH', `/authority-requirements/${required.id}`, answer, required.rowVersion),
      ),
    ).toEqual([422, 'REQUIREMENT_NOT_OPEN']);
  });
});

describe('a waiver', () => {
  const ask = async (person: Person, slug: string, reason: string) => {
    const row = await item(host, slug);
    return send(
      person,
      'POST',
      `/authority-requirements/${row.id}/request-waiver`,
      { reason },
      row.rowVersion,
    );
  };

  async function decide(slug: string, outcome: string, comment?: string) {
    const row = await item(host, slug);
    if (row.waiverStep === null) throw new Error('No open step for the director.');
    const browser = await as(host);
    return browser.request(
      'POST',
      `${BASE}/workflow/steps/${row.waiverStep.stepId}/decisions`,
      headers(row.waiverStep.rowVersion),
      undefined,
      { outcome, ...(comment === undefined ? {} : { comment }) },
    );
  }

  it('is asked by whoever answers for the item and decided by the developer', async () => {
    await ok(ask(rival, 'demo_utility_final_connection', 'No.'), 403);
    await ok(ask(contractor, 'demo_utility_final_connection', 'No work in the right of way.'));

    const pending = await item(contractor, 'demo_utility_final_connection');
    expect(pending).toMatchObject({ waiverPending: true, state: 'missing', waiverStep: null });
    expect(pending.may.requestWaiver).toBe(false);
    expect(await code(ask(contractor, 'demo_utility_final_connection', 'Again.'))).toEqual([
      422,
      'REQUIREMENT_NOT_OPEN',
    ]);

    await ok(decide('demo_utility_final_connection', 'approved'));
    const waived = await item(contractor, 'demo_utility_final_connection');
    expect(waived).toMatchObject({ state: 'waived', waiverPending: false });
    expect((await gate(host, 'handover')).counts.waived).toBe(1);
  });

  it('leaves the item open when it is turned down, and may be asked again', async () => {
    await ok(ask(contractor, 'demo_shoring_permit', 'No excavation.'));
    await ok(decide('demo_shoring_permit', 'rejected', 'The basement needs shoring.'));
    const row = await item(contractor, 'demo_shoring_permit');
    expect(row.waiverPending).toBe(false);
    expect(row.state).not.toBe('waived');
    // The developer's only approver cannot ask and then decide their own request.
    await ok(ask(host, 'demo_shoring_permit', 'The design changed.'), 422);
    await ok(ask(contractor, 'demo_shoring_permit', 'The design changed.'));
    await ok(decide('demo_shoring_permit', 'approved'));
    expect((await item(contractor, 'demo_shoring_permit')).state).toBe('waived');
  });

  it.each([
    ['a new file', 'demo_site_safety_notice', () => file(contractor, 'demo_site_safety_notice')],
    [
      'another obtainer',
      'demo_building_permit',
      async () => {
        const row = await item(host, 'demo_building_permit');
        const other = { obtainedByOrgId: consultant.organisationId, obtainedByReason: 'Design.' };
        return send(host, 'PATCH', `/authority-requirements/${row.id}`, other, row.rowVersion);
      },
    ],
    [
      'a new answer',
      'demo_utility_connection_noc',
      async () => {
        const row = await item(host, 'demo_utility_connection_noc');
        const url = `/authority-requirements/${row.id}`;
        return send(contractor, 'PATCH', url, { applicability: 'applies' }, row.rowVersion);
      },
    ],
  ])('lapses when the item changes: %s', async (_change, slug, change) => {
    await run(
      `update authority_requirements set obtained_by_org_id = $3
         where project_id = $1 and requirement_key = $2`,
      [PROJECT, slug, contractor.organisationId],
    );
    if (slug === 'demo_utility_connection_noc') {
      await run(
        `update authority_requirements set applicability = 'unanswered', applicability_by = null
           where project_id = $1 and requirement_key = $2`,
        [PROJECT, slug],
      );
    }
    await ok(ask(contractor, slug, 'Not needed.'));
    expect((await item(host, slug)).waiverPending).toBe(true);
    await ok(change());
    expect(await item(host, slug)).toMatchObject({ waiverPending: false, waiverStep: null });
    const { rows } = await run(
      `select i.status from authority_requirements r
         join workflow_instance i on i.id = r.waiver_instance_id
        where r.project_id = $1 and r.requirement_key = $2`,
      [PROJECT, slug],
    );
    expect(rows).toEqual([{ status: 'closed' }]);
  });

  it.each([
    [
      'the project facts drop the item',
      async () => {
        const { rowVersion } = (await get(host, '/authority-profile')).json<{
          rowVersion: number;
        }>();
        const lower = {
          ...PROFILE,
          attributes: { ...PROFILE.attributes, storeysAboveGround: 2 },
          reason: 'Two floors now.',
        };
        return send(host, 'PUT', '/authority-profile', lower, rowVersion);
      },
    ],
    [
      'a rerun names another obtainer',
      async () => {
        await run(
          `update authority_requirements set obtained_by_reason = null
             where project_id = $1 and requirement_key = 'demo_civil_protection_design_approval'`,
          [PROJECT],
        );
        return send(host, 'POST', '/authority-requirements/refresh');
      },
    ],
  ])('lapses when %s', async (_cause, change) => {
    const slug = 'demo_civil_protection_design_approval';
    await run(
      `update authority_requirements set obtained_by_org_id = $3, obtained_by_reason = 'Set.',
           applicability = 'applies'
         where project_id = $1 and requirement_key = $2`,
      [PROJECT, slug, contractor.organisationId],
    );
    await run(
      `delete from authority_documents where requirement_id in (select id from
         authority_requirements where project_id = $1 and requirement_key = $2)`,
      [PROJECT, slug],
    );
    await ok(ask(contractor, slug, 'Not needed.'));
    await ok(change());
    const after = await item(host, slug);
    expect(after).toMatchObject({ waiverPending: false, waiverStep: null });
    const { rows } = await run(
      `select i.status from authority_requirements r
         join workflow_instance i on i.id = r.waiver_instance_id where r.id = $1`,
      [after.id],
    );
    expect(rows).toEqual([{ status: 'closed' }]);
    // The facts go back, so the next case starts from the same item.
    const { rowVersion } = (await get(host, '/authority-profile')).json<{ rowVersion: number }>();
    await ok(send(host, 'PUT', '/authority-profile', PROFILE, rowVersion));
  });

  it('is listed in the register and counted by the gates', async () => {
    const response = await get(consultant, '/stage-gates');
    const gates = authorityGateListSchema.parse(response.json()).items;
    expect(gates.map((one) => one.gate)).toEqual([
      'permit_application',
      'site_start',
      'completion_request',
      'handover',
    ]);
    const filtered = await list(consultant, '?state=waived');
    expect(filtered.items.map((one) => one.requirementKey).sort()).toEqual([
      'demo_shoring_permit',
      'demo_utility_final_connection',
    ]);
    authorityRequirementSchema.strict().parse(filtered.items[0]);
  });
});

describe('a document in force (what the review of the register asked for)', () => {
  const SLUG = 'demo_civil_protection_design_approval';
  const fileAs = async (person: Person, slug: string, status: string, extra: object = {}) => {
    const row = await item(contractor, slug);
    const attachmentId = await attach(person, row.id, status);
    const url = `/authority-requirements/${row.id}/documents`;
    await ok(send(person, 'POST', url, certificate(attachmentId, extra)));
    return attachmentId;
  };

  it('stays in force until the newer one is scanned and accepted; an infected one is said', async () => {
    await obtains(contractor, SLUG);
    // The tests above left a newer filing waiting: the consultant accepts one to start from.
    await fileAs(contractor, SLUG, 'clean');
    const first = await item(consultant, SLUG);
    await ok(
      send(
        consultant,
        'POST',
        `/authority-requirements/${first.id}/accept`,
        undefined,
        first.rowVersion,
      ),
    );
    const inForce = (await item(contractor, SLUG)).documentInForce;

    const newer = await fileAs(contractor, SLUG, 'quarantined');
    let row = await item(contractor, SLUG);
    expect(row).toMatchObject({ state: 'met', currentDocument: { fileState: 'checking' } });
    expect(row.documentInForce?.id).toBe(inForce?.id);

    await run(`update attachments set status = 'infected' where id = $1`, [newer]);
    row = await item(contractor, SLUG);
    expect(row).toMatchObject({ state: 'met', currentDocument: { fileState: 'refused' } });
    expect(row.documentInForce?.id).toBe(inForce?.id);
  });

  it('leaves an item with only an infected file as not filed', async () => {
    await obtains(contractor, 'demo_utility_connection_noc');
    const attachmentId = await fileAs(contractor, 'demo_utility_connection_noc', 'quarantined');
    await run(`update attachments set status = 'infected' where id = $1`, [attachmentId]);
    const row = await item(contractor, 'demo_utility_connection_noc');
    expect(row).toMatchObject({ documentInForce: null, currentDocument: { fileState: 'refused' } });
    expect(row.state).not.toBe('in_progress');

    // A file already known to be infected is refused in words, not as a file that does not exist.
    const known = certificate(await attach(contractor, row.id, 'infected'));
    const url = `/authority-requirements/${row.id}/documents`;
    const refused = await send(contractor, 'POST', url, known);
    expect(refused.statusCode, refused.body).toBe(400);
    expect(refused.body).toContain('failed the virus check');
  });

  it('lets a consultant that obtains an item file it, and another person accept it', async () => {
    const row = await item(host, SLUG);
    await run(`update authority_requirements set obtained_by_org_id = $2 where id = $1`, [
      row.id,
      consultant.organisationId,
    ]);
    await fileAs(consultant, SLUG, 'clean');
    const mine = await item(consultant, SLUG);
    expect(mine.may).toMatchObject({ upload: true, accept: false });
    await ok(
      send(
        consultant,
        'POST',
        `/authority-requirements/${row.id}/accept`,
        undefined,
        mine.rowVersion,
      ),
      403,
    );
    // The database holds the rule too.
    await expect(
      run(
        `update authority_documents set accepted_by = uploaded_by_user_id, accepted_at = now()
             where requirement_id = $1 and status = 'current'`,
        [row.id],
      ),
    ).rejects.toThrow(/authority_documents_two_people/);

    // The main contractor files for others, and replaces only its own company's items.
    const attachmentId = await attach(contractor, row.id);
    expect(
      await code(
        send(
          contractor,
          'POST',
          `/authority-requirements/${row.id}/documents`,
          certificate(attachmentId),
        ),
      ),
    ).toEqual([422, 'UPLOADER_NOT_RESPONSIBLE_PARTY']);
  });

  it('reads the register and its gates from a seat limited to one trade and place', async () => {
    const limited = await seatsOn(run, TENANT).colleague(PROJECT, contractor, 'permits_liaison');
    await run(
      `update project_member_roles set abac_conditions = $2 where project_member_id in
         (select id from project_members where user_id = $1)`,
      [limited.userId, JSON.stringify({ disciplines: ['MEP'], locations: 'all' })],
    );
    expect((await list(limited)).items.length).toBeGreaterThan(0);
    await gate(limited, 'handover');

    // Filing takes a file, so the limit does not stop the file either, nor reading it.
    await obtains(contractor, 'demo_site_safety_notice');
    const row = await item(limited, 'demo_site_safety_notice');
    const pdf = Buffer.from('%PDF-1.4\n%%EOF\n');
    const slot = await (
      await as(limited)
    ).csrfJson('POST', `${BASE}/attachments`, {
      recordType: 'authority_requirement',
      recordId: row.id,
      filename: 'certificate.pdf',
      contentType: 'application/pdf',
      sizeBytes: pdf.length,
    });
    expect(slot.statusCode, slot.body).toBe(201);
    await ok(
      get(limited, `/attachments/${slot.json<{ attachment: { id: string } }>().attachment.id}`),
    );
  });

  it('refuses an issue date in the future, a file on a waived item and a waiver of a met one', async () => {
    const row = await item(contractor, 'demo_site_registration');
    const url = `/authority-requirements/${row.id}/documents`;
    const future = certificate(await attach(contractor, row.id), { issueDate: '2098-01-01' });
    await ok(send(contractor, 'POST', url, future), 400);

    const waived = await item(contractor, 'demo_shoring_permit');
    const late = certificate(await attach(contractor, waived.id));
    expect(
      await code(send(contractor, 'POST', `/authority-requirements/${waived.id}/documents`, late)),
    ).toEqual([422, 'REQUIREMENT_NOT_OPEN']);

    await fileAs(host, 'demo_site_registration', 'clean');
    const met = await item(host, 'demo_site_registration');
    expect(met.state).toBe('met');
    const ask = (reason: string, id: string, version: number) =>
      send(host, 'POST', `/authority-requirements/${id}/request-waiver`, { reason }, version);
    expect(await code(ask('Not needed.', met.id, met.rowVersion))).toEqual([
      422,
      'REQUIREMENT_NOT_OPEN',
    ]);

    const open = await item(host, 'demo_third_party_inspection_record');
    expect(await code(ask('It saves AED 5,000.', open.id, open.rowVersion))).toEqual([
      422,
      'MONEY_IN_TEXT',
    ]);
  });

  it('refuses a company that is not active on the project as the one to obtain', async () => {
    const gone = await company('enabling_contractor', 'permits_liaison');
    await run(`update participants set status = 'suspended' where id = $1`, [gone.participantId]);
    const row = await item(host, 'demo_site_registration');
    expect(
      await code(
        send(
          host,
          'PATCH',
          `/authority-requirements/${row.id}`,
          {
            obtainedByOrgId: gone.organisationId,
            obtainedByReason: 'They applied.',
          },
          row.rowVersion,
        ),
      ),
    ).toEqual([422, 'REFERENCE_INVALID']);
  });

  it('counts the expiry day by the calendar of the UAE', async () => {
    const row = await item(host, 'demo_site_registration');
    await run(
      `update authority_documents set expiry_date = '2099-03-10'
         where requirement_id = $1 and status = 'current'`,
      [row.id],
    );
    const stateAt = async (instant: string) => {
      const reads = new AuthorityRegisterReads(
        new AuthorityRegisterRepository(),
        () => Promise.resolve(null),
        {
          now: () => new Date(instant),
        },
      );
      const judged = await database.withScope({ tenantId: TENANT, projectId: PROJECT }, (tx) =>
        reads.judged(tx, PROJECT),
      );
      return judged.find((one) => one.row.id === row.id)?.state;
    };
    expect(await stateAt('2099-03-10T19:00:00Z')).toBe('met');
    // Already the next day in Dubai.
    expect(await stateAt('2099-03-10T22:00:00Z')).toBe('expired');
  });

  it('neither counts a suspended approver nor lets whoever asked decide', async () => {
    const second = await seatsOn(run, TENANT).colleague(PROJECT, host, 'project_director');
    await run(
      `update project_member_roles set abac_conditions = '{"disciplines":"all","locations":"all"}'
         where project_member_id in (select id from project_members where user_id = $1)`,
      [second.userId],
    );
    const slug = 'demo_third_party_inspection_record';
    const row = await item(host, slug);
    const url = `/authority-requirements/${row.id}/request-waiver`;
    await ok(send(host, 'POST', url, { reason: 'Covered elsewhere.' }, row.rowVersion));
    expect((await item(host, slug)).waiverStep).toBeNull();
    expect((await item(second, slug)).waiverStep).not.toBeNull();

    // A director of a company whose participation is suspended decides nothing and is not told.
    const director = await company('developer', 'project_director');
    const told = () =>
      database.withScope({ tenantId: TENANT, projectId: PROJECT }, async (tx) => {
        const approvers = await developerApprovers(tx, seatReader({ warn: () => undefined }), {
          tenantId: TENANT,
          projectId: PROJECT,
        });
        return approvers.map((one) => one.userId);
      });
    expect(await told()).toContain(director.userId);
    await run(`update participants set status = 'suspended' where id = $1`, [
      director.participantId,
    ]);
    expect(await told()).not.toContain(director.userId);
  });
});

describe('a certificate uploaded through the attachment routes, by each party', () => {
  const PDF = Buffer.from('%PDF-1.4\n%%EOF\n');
  const slot = async (person: Person, recordId: string) =>
    (await as(person)).csrfJson('POST', `${BASE}/attachments`, {
      recordType: 'authority_requirement',
      recordId,
      filename: 'certificate.pdf',
      contentType: 'application/pdf',
      sizeBytes: PDF.length,
    });

  it('is taken from the company that may file and the host, and from nobody else', async () => {
    await obtains(contractor, 'demo_building_permit');
    const row = await item(contractor, 'demo_building_permit');
    for (const [who, status] of [
      [contractor, 201],
      [host, 201],
      [consultant, 422],
      [rival, 422],
      // A seat with no view of the register cannot tell the record exists; nor can an outsider.
      [bystander, 422],
      [stranger, 404],
    ] as const) {
      const got = await slot(who, row.id);
      expect([who.userId, got.statusCode], got.body).toEqual([who.userId, status]);
    }
  });
});

describe('the NOC and permit widget (W12)', () => {
  // A register of its own where the tests above did not derive one, so this block runs alone too.
  beforeAll(async () => {
    const view = (await get(host, '/authority-profile')).json<{ profile: unknown }>();
    if (view.profile === null) await ok(send(host, 'PUT', '/authority-profile', PROFILE));
    await ok(send(host, 'POST', '/authority-requirements/refresh'));
    // The first two the register lists: one that may not apply, one that does not. So the card has
    // to leave one out and move the other behind what is missing.
    const [first, second] = (await list(host)).items;
    for (const [one, applicability] of [
      [first, 'unanswered'],
      [second, 'not_applicable'],
    ] as const) {
      await run(
        `update authority_requirements set applicability = $2, decision = 'open' where id = $1`,
        [one?.id, applicability],
      );
    }
    const states = (await list(host)).items.map((one) => one.state);
    expect(states).toContain('unanswered');
    expect(states).toContain('not_applicable');
    expect(states.filter((state) => state === 'missing').length).toBeGreaterThan(4);
  });

  async function card(person: Person): Promise<NocWidget> {
    const response = await get(person, '/widgets/W12/data');
    expect(response.statusCode, response.body).toBe(200);
    const data = response.json<WidgetData>();
    expect(data).toMatchObject({ widgetId: 'W12', widgetVersion: 2, status: 'ready' });
    if (data.status !== 'ready') throw new Error('W12 is not ready');
    return data.data as unknown as NocWidget;
  }

  it.each([
    ['the host', () => host],
    ['the contractor', () => contractor],
    ['the consultant', () => consultant],
  ])('counts for %s what the register answers it with', async (_label, who) => {
    const { items } = await list(who());
    const inPlace = items.filter((one) => ['met', 'waived'].includes(one.state));
    const idle = ['met', 'waived', 'not_applicable', 'withdrawn'];
    const waiting = items.filter((one) => !idle.includes(one.state));

    const shown = await card(who());

    expect(shown.outstanding).toBe(waiting.length);
    expect(shown.met).toBe(inPlace.length);
    expect(shown.hasMore).toBe(waiting.length > 5);
    for (const row of shown.items) {
      expect(waiting.find((one) => one.id === row.requirementId)?.state).toBe(row.state);
    }
  });

  it('puts the worst first', async () => {
    const order = ['failed', 'expired', 'reapproval_needed', 'open_actions', 'missing'];
    order.push('awaiting_acceptance', 'in_progress', 'unanswered');

    const ranks = (await card(host)).items.map((row) => order.indexOf(row.state));

    expect(ranks.length).toBeGreaterThan(1);
    expect(ranks).toEqual(ranks.toSorted((a, b) => a - b));
  });

  it('is not offered to one without the right to the register', async () => {
    expect((await get(bystander, '/widgets/W12/data')).statusCode).toBe(404);
    expect((await get(stranger, '/widgets/W12/data')).statusCode).toBe(404);
  });
});

describe('the handover prerequisites widget (W34)', () => {
  beforeAll(async () => {
    const view = (await get(host, '/authority-profile')).json<{ profile: unknown }>();
    if (view.profile === null) await ok(send(host, 'PUT', '/authority-profile', PROFILE));
    await ok(send(host, 'POST', '/authority-requirements/refresh'));
    // One of the gate's items is only for information: the gate shows it and never counts it.
    const [one] = (await gate(host, 'handover')).items;
    await run(`update authority_requirements set rule_status = 'informational' where id = $1`, [
      one?.requirementId,
    ]);
  });

  async function card(person: Person): Promise<HandoverPrerequisitesWidget> {
    const response = await get(person, '/widgets/W34/data');
    expect(response.statusCode, response.body).toBe(200);
    const data = response.json<WidgetData>();
    expect(data).toMatchObject({ widgetId: 'W34', widgetVersion: 2, status: 'ready' });
    if (data.status !== 'ready') throw new Error('W34 is not ready');
    return data.data as unknown as HandoverPrerequisitesWidget;
  }

  it.each([
    ['the host', () => host],
    ['the contractor', () => contractor],
    ['the consultant', () => consultant],
  ])('counts for %s what the handover gate answers it with', async (_label, who) => {
    const answered = await gate(who(), 'handover');
    const counted = answered.items.filter((one) => !one.informational);
    const idle = ['met', 'waived', 'not_applicable', 'withdrawn'];
    const waiting = counted.filter((one) => !idle.includes(one.state));
    expect(answered.items.length).toBeGreaterThan(counted.length);

    const shown = await card(who());

    expect(shown.coverage).toBe(answered.coverage);
    expect(shown.outstanding).toBe(waiting.length);
    expect(shown.met).toBe(counted.filter((one) => ['met', 'waived'].includes(one.state)).length);
    for (const row of shown.items) {
      expect(waiting.map((one) => one.requirementId)).toContain(row.requirementId);
    }
  });

  it('is not offered to one without the right to the register', async () => {
    expect((await get(bystander, '/widgets/W34/data')).statusCode).toBe(404);
  });
});
