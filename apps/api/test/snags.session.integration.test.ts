/**
 * Snags (M07-5a, design 04 §3.4), with real sessions: who logs, assigns, repairs, checks and
 * accepts, what each company sees, the proof photo (R-44) and the burn-down (AC-30).
 */
import {
  type SnagBurndown,
  snagChoicesSchema,
  type SnagDetail,
  snagDetailSchema,
  snagListSchema,
  snagListsSchema,
  type SnagPage,
} from '@pm/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../src/platform/database/database.js';
import {
  Browser,
  closeAuthApps,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { type MinioFixture, startMinio } from './support/minio.js';
import { type MigratedPostgres, startMigratedPostgres } from './support/migrated-postgres.js';
import { type Person, seatsOn } from './support/seats.js';

const TENANT = randomUUID();
const PROJECT = randomUUID();
const BASE = `/api/v1/projects/${PROJECT}`;

let fixture: MigratedPostgres;
let database: Database;
let app: StartedAuthApp;
let minio: MinioFixture;
/** The main contractor: a project manager, a site engineer and a QA/QC engineer. */
let manager: Person;
let siteEngineer: Person;
let contractorQa: Person;
let resident: Person;
let developer: Person;
/** A site engineer whom one test limits to civil work. */
let limited: Person;
/** A subcontractor on record, without a sign-in (L-061). */
let recordOnlyOrg: string;
/** A supplier on record: it delivers, and repairs no work. */
let supplierOrg: string;
let place: string;
let list: string;

const run = (text: string, values: unknown[] = []) => fixture.adminPool.query(text, values);

const unlimited = (userId: string) =>
  run(
    `update project_member_roles set
       abac_conditions = '{"disciplines":"all","locations":"all"}' where project_member_id in
       (select id from project_members where user_id = $1)`,
    [userId],
  );

async function company(partyType: string, role: string): Promise<Person> {
  const person = await seatsOn(run, TENANT).seat(PROJECT);
  await run(`update organisations set party_types = array[$2]::text[] where id = $1`, [
    person.organisationId,
    partyType,
  ]);
  await run(`update participants set party_type = $2 where id = $1`, [
    person.participantId,
    partyType,
  ]);
  await run(
    `update project_member_roles set role_key = $2 where project_member_id in
       (select id from project_members where user_id = $1)`,
    [person.userId, role],
  );
  await unlimited(person.userId);
  return person;
}

async function colleague(of: Person, role: string): Promise<Person> {
  const person = await seatsOn(run, TENANT).colleague(PROJECT, of, role);
  await unlimited(person.userId);
  return person;
}

async function recordOnly(partyType: string): Promise<string> {
  const organisationId = await seatsOn(run, TENANT).organisation('Sub');
  await run(
    `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status,
       access_mode)
     values ($1, $2, $3, $4, $5, 'active', 'record_only')`,
    [randomUUID(), TENANT, PROJECT, organisationId, partyType],
  );
  return organisationId;
}

const sessions = new Map<string, Promise<Browser>>();
function as(person: Person): Promise<Browser> {
  let session = sessions.get(person.subject);
  if (session === undefined) {
    const browser = new Browser(app);
    session = browser.signIn(person.subject).then(() => browser);
    sessions.set(person.subject, session);
  }
  return session;
}

async function send(
  person: Person,
  method: 'POST' | 'PUT',
  url: string,
  body: object,
  version?: number,
  key: string = randomUUID(),
) {
  const headers = {
    'x-pm-csrf': '1',
    origin: ORIGIN,
    'idempotency-key': `"${key}"`,
    ...(version === undefined ? {} : { 'if-match': `"${String(version)}"` }),
  };
  return (await as(person)).request(method, `${BASE}${url}`, headers, undefined, body);
}

const get = async (person: Person, url: string) => (await as(person)).request('GET', BASE + url);

interface Answer {
  statusCode: number;
  body: string;
  json: () => unknown;
}

async function ok(response: Promise<Answer>, status = 200): Promise<Answer> {
  const got = await response;
  expect(got.statusCode, got.body).toBe(status);
  return got;
}

async function refused(response: Promise<Answer>, status: number, code?: string): Promise<void> {
  const got = await ok(response, status);
  if (code !== undefined) expect((got.json() as { code: string }).code).toBe(code);
}

const fields = (extra: object = {}) => ({
  title: 'Cracked tile at the lift lobby',
  lang: 'en',
  locationNodeId: place,
  disciplineCode: 'CIVIL',
  priority: 2,
  criticality: 'normal',
  ...extra,
});

async function log(writer: Person = resident, extra: object = {}): Promise<string> {
  const response = await ok(
    send(writer, 'POST', '/snags', { snagListId: list, ...fields(extra) }),
    201,
  );
  return snagDetailSchema.strict().parse(response.json()).id;
}

async function read(person: Person, id: string): Promise<SnagDetail> {
  const response = await ok(get(person, `/snags/${id}`));
  return snagDetailSchema.strict().parse(response.json());
}

const listed = async (person: Person) =>
  (await ok(get(person, '/snags?limit=100'))).json() as SnagPage;

async function versionOf(id: string): Promise<number> {
  const { rows } = await run(`select row_version from snags where id = $1`, [id]);
  return (rows[0] as { row_version: number }).row_version;
}

const assign = async (person: Person, id: string, assignedOrgId: string) =>
  send(person, 'POST', `/snags/${id}/assign`, { assignedOrgId }, await versionOf(id));

/** A scanned photo this person added now, as the upload pipeline would leave it. */
async function photo(person: Person, id: string, status = 'clean', type = 'image/jpeg') {
  await run(
    `insert into attachments (tenant_id, project_id, record_type, record_id, uploaded_by,
       original_filename, declared_content_type, size_bytes, status, storage_key)
     values ($1, $2, 'snag', $3, $4, 'after.jpg', $6, 10, $5, $7)`,
    [TENANT, PROJECT, id, person.userId, status, type, `${TENANT}/${randomUUID()}`],
  );
}

async function decide(person: Person, id: string, outcome = 'approved') {
  const { openStep } = await read(person, id);
  if (openStep === null) throw new Error('No open step for this person.');
  return send(
    person,
    'POST',
    `/workflow/steps/${openStep.stepId}/decisions`,
    { outcome, ...(outcome === 'approved' ? {} : { comment: 'The joint is still open.' }) },
    openStep.rowVersion,
  );
}

beforeAll(async () => {
  fixture = await startMigratedPostgres();
  database = fixture.createAppDatabase(4);
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(`insert into projects (id, tenant_id, name, code) values ($1, $2, 'Tower', 'TWR')`, [
    PROJECT,
    TENANT,
  ]);
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'On site', 'contract',
       gen_random_uuid())`,
    [TENANT, PROJECT],
  );
  manager = await company('main_contractor', 'project_manager');
  siteEngineer = await colleague(manager, 'site_engineer');
  contractorQa = await colleague(manager, 'qa_qc_engineer');
  limited = await colleague(manager, 'site_engineer');
  resident = await company('lead_consultant', 'resident_engineer');
  developer = await company('developer', 'developer_representative');
  recordOnlyOrg = await recordOnly('domestic_subcontractor');
  supplierOrg = await recordOnly('supplier');
  minio = await startMinio('pm-snags');
  app = await startAuthApp(
    {
      S3_ENDPOINT: minio.config.endpoint ?? '',
      S3_REGION: minio.config.region,
      S3_BUCKET: minio.config.bucket,
      S3_ACCESS_KEY_ID: minio.config.accessKeyId,
      S3_SECRET_ACCESS_KEY: minio.config.secretAccessKey,
      S3_UPLOAD_ACCESS_KEY_ID: minio.config.upload.accessKeyId,
      S3_UPLOAD_SECRET_ACCESS_KEY: minio.config.upload.secretAccessKey,
    },
    undefined,
    database,
  );
  const { rows } = await run(
    `insert into location_nodes (tenant_id, project_id, node_type, code, name_en, path, depth,
       created_by, updated_by)
     values ($1, $2, 'building', 'B1', 'B1', '/B1', 0, $3, $3) returning id`,
    [TENANT, PROJECT, manager.userId],
  );
  place = (rows[0] as { id: string }).id;
  const made = await ok(
    send(resident, 'POST', '/snag-lists', { nameEn: 'First round', scopeLocationNodeId: place }),
    201,
  );
  list = snagListSchema.strict().parse(made.json()).id;
});

afterAll(async () => {
  await closeAuthApps();
  await minio.stop();
  await fixture.stop();
});

describe('a snag, from the floor to its acceptance', () => {
  it('is assigned, repaired with a photo, checked and accepted', async () => {
    const id = await log();
    await ok(assign(manager, id, manager.organisationId));
    const assigned = await read(siteEngineer, id);
    expect(assigned).toMatchObject({ status: 'assigned', fixingOrgId: manager.organisationId });
    expect(assigned.dueOn).not.toBeNull();

    // R-44: no photo, an unscanned one, another file, or a stranger's photo are no proof.
    const noProof = () =>
      refused(decide(siteEngineer, id), 422, 'SNAG_RECTIFICATION_PHOTO_REQUIRED');
    await noProof();
    await photo(siteEngineer, id, 'quarantined');
    await photo(siteEngineer, id, 'clean', 'application/pdf');
    await photo(resident, id);
    await noProof();
    await photo(siteEngineer, id);
    await ok(decide(siteEngineer, id));

    // The one who repaired does not check it.
    expect((await read(siteEngineer, id)).openStep).toBeNull();
    // A remark made while passing the check is kept too.
    const { openStep } = await read(contractorQa, id);
    await ok(
      send(
        contractorQa,
        'POST',
        `/workflow/steps/${openStep?.stepId}/decisions`,
        { outcome: 'approved', comment: 'Seen on site.' },
        openStep?.rowVersion,
      ),
    );
    await ok(decide(resident, id));

    const accepted = await read(developer, id);
    expect(accepted.status).toBe('accepted');
    // The record is finished: no more photos.
    const late = await send(resident, 'POST', '/attachments', {
      recordType: 'snag',
      recordId: id,
      filename: 'late.jpg',
      contentType: 'image/jpeg',
      sizeBytes: 1000,
    });
    expect(late.statusCode, late.body).toBe(422);
    expect(accepted.history.map((move) => move.to)).toEqual([
      'open',
      'assigned',
      'rectified',
      'verified',
      'accepted',
    ]);
    expect(accepted.history.map((move) => move.comment)).toEqual([
      null,
      null,
      null,
      'Seen on site.',
      null,
    ]);
    const days = (await ok(get(resident, `/snag-lists/${list}/burndown`))).json() as SnagBurndown;
    expect(days.days.at(-1)).toMatchObject({ open: 0, logged: 1 });
  });

  it('is not checked by the one who repaired it, though their role may check', async () => {
    const id = await log();
    await ok(assign(manager, id, manager.organisationId));
    await photo(contractorQa, id);
    // With nobody else to check it, the repair cannot be reported by them.
    await refused(decide(contractorQa, id), 422, 'SNAG_NO_CHECKER');
    const secondQa = await colleague(manager, 'qa_qc_engineer');
    await ok(decide(contractorQa, id));
    expect((await read(secondQa, id)).openStep).not.toBeNull();
    expect((await read(contractorQa, id)).openStep).toBeNull();
    expect((await read(resident, id)).openStep).toBeNull();
  });

  it('goes back to open when the repair fails its check, and needs a new photo', async () => {
    const id = await log();
    await ok(assign(manager, id, manager.organisationId));
    await photo(siteEngineer, id);
    await ok(decide(siteEngineer, id));
    await ok(decide(contractorQa, id, 'revise_and_resubmit'));
    const returned = await read(manager, id);
    expect(returned).toMatchObject({ status: 'open', rectifiedAt: null });
    // The one who has to put it right reads why it came back; no other move carries words.
    expect(returned.history.map((move) => move.comment)).toEqual([
      null,
      null,
      null,
      'The joint is still open.',
    ]);

    await ok(assign(manager, id, manager.organisationId));
    await refused(decide(siteEngineer, id), 422, 'SNAG_RECTIFICATION_PHOTO_REQUIRED');
    await photo(siteEngineer, id);
    await ok(decide(siteEngineer, id));
    expect((await read(manager, id)).status).toBe('rectified');
  });

  it('is repaired by the main contractor for a company without a sign-in', async () => {
    const id = await log(resident, { disciplineCode: 'MEP' });
    await ok(assign(contractorQa, id, recordOnlyOrg));
    expect(await read(manager, id)).toMatchObject({
      assignedOrgId: recordOnlyOrg,
      fixingOrgId: manager.organisationId,
    });
  });
});

describe('who may do what with a snag', () => {
  it('shows and counts only what the reader’s trade covers', async () => {
    const civil = await log();
    const electrical = await log(resident, { disciplineCode: 'ELEC' });
    await run(
      `update project_member_roles set abac_conditions = '{"disciplines":["CIVIL"],"locations":"all"}'
         where project_member_id in (select id from project_members where user_id = $1)`,
      [limited.userId],
    );
    const ids = (await listed(limited)).items.map((item) => item.id);
    expect(ids).toContain(civil);
    expect(ids).not.toContain(electrical);
    await refused(get(limited, `/snags/${electrical}`), 404);
    const mine = (await ok(get(limited, `/snag-lists/${list}/burndown`))).json() as SnagBurndown;
    const all = (await ok(get(manager, `/snag-lists/${list}/burndown`))).json() as SnagBurndown;
    expect(mine.days.at(-1)?.logged).toBeLessThan(all.days.at(-1)?.logged ?? 0);
  });

  it('takes photos from the company that logged it and the one repairing it only', async () => {
    const id = await log();
    const slot = (person: Person) =>
      send(person, 'POST', '/attachments', {
        recordType: 'snag',
        recordId: id,
        filename: 'after.jpg',
        contentType: 'image/jpeg',
        sizeBytes: 1000,
      });
    await ok(slot(resident), 201);
    // Not yet the contractor's to repair.
    expect((await slot(siteEngineer)).statusCode).toBeGreaterThanOrEqual(403);
    await refused(slot(developer), 403);
    await ok(assign(manager, id, manager.organisationId));
    await ok(slot(siteEngineer), 201);
  });

  it('lets a role limited to an area start a list there only', async () => {
    const { rows } = await run(
      `insert into location_nodes (tenant_id, project_id, node_type, code, name_en, path, depth,
         created_by, updated_by)
       values ($1, $2, 'building', 'B2', 'B2', '/B2', 0, $3, $3) returning id`,
      [TENANT, PROJECT, manager.userId],
    );
    const other = (rows[0] as { id: string }).id;
    const narrowed = await colleague(manager, 'site_engineer');
    await run(
      `update project_member_roles set abac_conditions = $2 where project_member_id in
         (select id from project_members where user_id = $1)`,
      [narrowed.userId, JSON.stringify({ disciplines: ['CIVIL'], locations: [place] })],
    );
    const start = (scopeLocationNodeId: string) =>
      send(narrowed, 'POST', '/snag-lists', { nameEn: 'Handover', scopeLocationNodeId });
    await ok(start(place), 201);
    await refused(start(other), 403);
  });

  it('leaves assigning to the contractor, once', async () => {
    const id = await log();
    await refused(assign(resident, id, manager.organisationId), 403);
    await refused(assign(developer, id, manager.organisationId), 403);
    await refused(assign(siteEngineer, id, manager.organisationId), 403);
    await refused(assign(manager, id, developer.organisationId), 422, 'REFERENCE_INVALID');
    await refused(assign(manager, id, supplierOrg), 422, 'REFERENCE_INVALID');
    await ok(assign(manager, id, manager.organisationId));
    await refused(assign(manager, id, manager.organisationId), 422, 'SNAG_NOT_OPEN');
  });

  it('lets only the company that logged it rewrite it, at the version it read', async () => {
    const id = await log(siteEngineer);
    const body = fields({ title: 'Cracked tile, lobby B' });
    await refused(send(resident, 'PUT', `/snags/${id}`, body, await versionOf(id)), 403);
    // Also not another company whose role may edit its own snags.
    const theirs = await log(resident);
    await refused(send(manager, 'PUT', `/snags/${theirs}`, body, await versionOf(theirs)), 403);
    await refused(send(siteEngineer, 'PUT', `/snags/${id}`, body, 99), 409);
    await ok(send(siteEngineer, 'PUT', `/snags/${id}`, body, await versionOf(id)));
    expect((await read(manager, id)).title).toBe('Cracked tile, lobby B');
  });

  it('keeps the place and the trade of a snag that is in repair', async () => {
    const id = await log(siteEngineer);
    await ok(assign(manager, id, manager.organisationId));
    const { rows } = await run(
      `insert into location_nodes (tenant_id, project_id, node_type, code, name_en, path, depth,
         created_by, updated_by)
       values ($1, $2, 'building', 'B3', 'B3', '/B3', 0, $3, $3) returning id`,
      [TENANT, PROJECT, manager.userId],
    );
    const edit = async (extra: object) =>
      send(siteEngineer, 'PUT', `/snags/${id}`, fields(extra), await versionOf(id));

    for (const moved of [
      { disciplineCode: 'ELEC' },
      { locationNodeId: (rows[0] as { id: string }).id },
    ]) {
      await refused(edit(moved), 422, 'SNAG_NOT_EDITABLE');
    }
    // The words are still corrected, and the repair goes on with the same people.
    await ok(edit({ title: 'Cracked tile by the door', disciplineCode: 'civil' }));
    await photo(siteEngineer, id);
    await ok(decide(siteEngineer, id));
  });

  it('lets the consultant and the client correct an open snag of their own', async () => {
    for (const writer of [resident, developer]) {
      const id = await log(writer);
      const body = fields({ title: 'Seen again at handover', disciplineCode: 'MEP' });
      await ok(send(writer, 'PUT', `/snags/${id}`, body, await versionOf(id)));
      expect((await read(manager, id)).disciplineCode).toBe('MEP');
    }
  });

  it('is given out again after a failed check by another contractor that may', async () => {
    const id = await log();
    await ok(assign(manager, id, manager.organisationId));
    await photo(siteEngineer, id);
    await ok(decide(siteEngineer, id));
    await ok(decide(contractorQa, id, 'revise_and_resubmit'));
    const other = await company('enabling_contractor', 'project_manager');
    await colleague(other, 'site_engineer');
    await colleague(other, 'qa_qc_engineer');

    await ok(assign(other, id, other.organisationId));

    expect(await read(other, id)).toMatchObject({
      status: 'assigned',
      assignedOrgId: other.organisationId,
    });
  });

  it('opens one round for one key, however often it is sent', async () => {
    const body = { nameEn: 'Second round', scopeLocationNodeId: place };
    const key = randomUUID();
    const first = await ok(send(resident, 'POST', '/snag-lists', body, undefined, key), 201);
    const again = await ok(send(resident, 'POST', '/snag-lists', body, undefined, key), 201);
    expect(again.json()).toEqual(first.json());
    const { rows } = await run(`select count(*)::int as n from snag_lists where name_en = $1`, [
      body.nameEn,
    ]);
    expect(rows[0]).toEqual({ n: 1 });
    await refused(
      send(resident, 'POST', '/snag-lists', { ...body, nameEn: 'X' }, undefined, key),
      422,
    );
  });

  it('refuses money in its words and a place that is not the project’s', async () => {
    const money = { snagListId: list, ...fields({ title: 'Replace the tile, AED 5,000' }) };
    await refused(send(resident, 'POST', '/snags', money), 422, 'MONEY_IN_TEXT');
    const elsewhere = { snagListId: list, ...fields({ locationNodeId: randomUUID() }) };
    await refused(send(resident, 'POST', '/snags', elsewhere), 422, 'REFERENCE_INVALID');
    // `limited` was narrowed to civil work by the test above.
    const otherTrade = { snagListId: list, ...fields({ disciplineCode: 'ELEC' }) };
    await refused(send(limited, 'POST', '/snags', otherTrade), 403);
  });
});

describe('what the pages are given', () => {
  const offered = async (person: Person) =>
    snagChoicesSchema.strict().parse((await ok(get(person, '/snag-choices'))).json());

  it('offers each side the trades, places and companies it may use', async () => {
    const consultant = await offered(resident);
    expect(consultant.canLog).toBe(true);
    expect(consultant.anyDiscipline).toBe(true);
    expect(consultant.locations.map((node) => node.id)).toContain(place);
    // A consultant logs snags; the contractor gives them out.
    expect(consultant.companies).toEqual([]);

    const contractor = await offered(manager);
    const byId = new Map(contractor.companies.map((company) => [company.id, company.signsIn]));
    expect(byId.get(manager.organisationId)).toBe(true);
    expect(byId.get(recordOnlyOrg)).toBe(false);
    expect([...byId.keys()]).not.toContain(supplierOrg);
    expect([...byId.keys()]).not.toContain(developer.organisationId);
    expect(contractor.mainContractors.map((company) => company.id)).toEqual([
      manager.organisationId,
    ]);

    const client = await offered(developer);
    // The role of the client's representative logs snags too, and gives none out.
    expect(client).toMatchObject({ canLog: true, companies: [], mainContractors: [] });
  });

  it('names the place and the companies, and says what the reader may do', async () => {
    const id = await log();
    const open = await read(manager, id);
    expect(open.location.code).toBe('B1');
    expect(open.ownerName.nameEn).not.toBe('');
    expect(open.assignedName).toBeNull();
    expect(open.actions).toEqual(['assign']);
    // The consultant logged it, so its engineer corrects it; the client did not, and does not.
    expect((await read(resident, id)).actions).toEqual(['edit']);
    expect((await read(developer, id)).actions).not.toContain('edit');
    const own = await log(siteEngineer);
    expect((await read(siteEngineer, own)).actions).toContain('edit');

    await ok(assign(manager, id, recordOnlyOrg));
    const given = await read(manager, id);
    expect(given.actions).toEqual([]);
    expect(given.assignedName?.nameEn).toBe('Sub');
    expect(given.fixingName?.nameEn).not.toBe('');
    const row = (await listed(resident)).items.find((item) => item.id === id);
    expect(row).toMatchObject({ location: { code: 'B1' }, assignedName: { nameEn: 'Sub' } });

    const rounds = snagListsSchema.strict().parse((await ok(get(developer, '/snag-lists'))).json());
    expect(rounds.items.find((item) => item.id === list)?.location.code).toBe('B1');
  });

  it('offers waiving to the client alone, while the snag is open', async () => {
    const id = await log();
    expect((await read(developer, id)).actions).toContain('waive');
    for (const other of [manager, resident]) {
      expect((await read(other, id)).actions).not.toContain('waive');
    }
    await ok(assign(manager, id, manager.organisationId));
    expect((await read(developer, id)).actions).not.toContain('waive');
  });
});

describe('a snag the client waives', () => {
  const REASON = 'Left as built: the finish is covered by the ceiling.';
  const waive = async (person: Person, id: string, reason = REASON, version?: number) =>
    send(person, 'POST', `/snags/${id}/waive`, { reason }, version ?? (await versionOf(id)));

  it('shows as waived with its reason, never as repaired, and takes nothing more', async () => {
    // Returned once, so a round of its steps is behind it.
    const id = await log(siteEngineer);
    await ok(assign(manager, id, manager.organisationId));
    await photo(siteEngineer, id);
    await ok(decide(siteEngineer, id));
    await ok(decide(contractorQa, id, 'revise_and_resubmit'));
    const openBefore = (
      (await ok(get(developer, `/snag-lists/${list}/burndown`))).json() as SnagBurndown
    ).days.at(-1)?.open;

    await ok(waive(developer, id));

    const waived = await read(manager, id);
    expect(waived).toMatchObject({
      status: 'waived',
      waivedReason: REASON,
      rectifiedAt: null,
      verifiedAt: null,
      acceptedAt: null,
      openStep: null,
    });
    expect(waived.waivedAt).not.toBeNull();
    expect(waived.history.at(-1)).toMatchObject({ from: 'open', to: 'waived' });
    const after = (await ok(get(developer, `/snag-lists/${list}/burndown`))).json() as SnagBurndown;
    expect(after.days.at(-1)?.open).toBe((openBefore ?? 0) - 1);
    const { rows } = await run(
      `select actor_id from audit_event where record_id = $1 and action = 'snag.waived'`,
      [id],
    );
    expect(rows).toEqual([{ actor_id: developer.userId }]);

    await refused(assign(manager, id, manager.organisationId), 422, 'SNAG_NOT_OPEN');
    await refused(waive(developer, id), 422, 'SNAG_NOT_OPEN');
    const edit = send(siteEngineer, 'PUT', `/snags/${id}`, fields(), await versionOf(id));
    await refused(edit, 422, 'SNAG_NOT_EDITABLE');
    const late = send(siteEngineer, 'POST', '/attachments', {
      recordType: 'snag',
      recordId: id,
      filename: 'late.jpg',
      contentType: 'image/jpeg',
      sizeBytes: 1000,
    });
    await refused(late, 422);
  });

  it('is waived by the client alone', async () => {
    const id = await log();
    const pmc = await company('pmc', 'developer_representative');
    // The contractor lacks the right; the consultant holds it to accept repairs; a PMC is no client.
    for (const other of [manager, contractorQa, siteEngineer, resident, pmc]) {
      await refused(waive(other, id), 403);
    }
    expect((await read(developer, id)).status).toBe('open');
  });

  it('is refused while in repair, without a reason, with money, or on an old version', async () => {
    const id = await log();
    await refused(waive(developer, id, ' '), 400);
    await refused(waive(developer, id, 'Deduct AED 5,000 instead.'), 422, 'MONEY_IN_TEXT');
    await refused(waive(developer, id, REASON, 99), 409);
    await ok(assign(manager, id, manager.organisationId));
    await refused(waive(developer, id), 422, 'SNAG_NOT_OPEN');
  });

  it('is unknown to a representative whose trade does not cover it', async () => {
    const id = await log(resident, { disciplineCode: 'ELEC' });
    const civilOnly = await colleague(developer, 'developer_representative');
    await run(
      `update project_member_roles set abac_conditions = '{"disciplines":["CIVIL"],"locations":"all"}'
         where project_member_id in (select id from project_members where user_id = $1)`,
      [civilOnly.userId],
    );
    await refused(waive(civilOnly, id), 404);
    expect((await read(developer, id)).status).toBe('open');
  });

  it('cannot be marked waived without who, when and why, by a direct write either', async () => {
    const id = await log();
    await expect(run(`update snags set status = 'waived' where id = $1`, [id])).rejects.toThrow(
      /snags_waived_whole/,
    );
  });
});
