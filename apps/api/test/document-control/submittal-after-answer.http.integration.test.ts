/**
 * What happens after a submittal was sent (M02-4b): it comes back and is revised, is recalled or is
 * withdrawn. Real application, real sessions, real routes; only the identity provider, the uploaded
 * bytes and the copy job are stand-ins.
 */
import { randomUUID } from 'node:crypto';
import type { SubmittalDetail } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DrawingService } from '../../src/modules/document-control/register/drawing.service.js';
import { DEFAULT_SUBMITTAL_CHAIN } from '../../src/modules/document-control/submittals/domain/review-chain.js';
import { TemplateRepository } from '../../src/modules/platform/workflow/index.js';
import { AuditWriter } from '../../src/platform/audit/audit-writer.js';
import { NumberingService } from '../../src/platform/numbering/numbering.service.js';
import { IDS, startGrantsFixture, type GrantsFixture } from '../grants/grants-fixture.js';
import {
  Browser,
  closeAuthApps,
  ISSUER,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from '../support/auth-session-harness.js';
import { askForCopy, makeCopy } from '../support/made-copies.js';

/** A second contractor on the project, which holds nothing of the first. */
const OTHER_CONTRACTOR = 'c6c6c6c6-c6c6-4c6c-8c6c-c6c6c6c6c6c6';

const PEOPLE = {
  engineer: { org: IDS.contractor, role: 'site_engineer' },
  checker: { org: IDS.contractor, role: 'contractor_document_controller' },
  manager: { org: IDS.contractor, role: 'project_manager' },
  resident: { org: IDS.consultant, role: 'resident_engineer' },
  developer: { org: IDS.client, role: 'developer_representative' },
  stranger: { org: OTHER_CONTRACTOR, role: 'project_manager' },
} as const;
type Person = keyof typeof PEOPLE;

const BASE = `/api/v1/projects/${IDS.projectA1}`;
const COMMENT = 'Add the slip resistance test report and resubmit.';
const DAY_MS = 86_400_000;

let fixture: GrantsFixture;
let app: StartedAuthApp;
const users = new Map<Person, string>();
const browsers = new Map<Person, Browser>();

const run = (text: string, values: unknown[]) => fixture.postgres.adminPool.query(text, values);
const userOf = (who: Person): string => users.get(who) ?? '';

async function seat(name: Person): Promise<void> {
  const { org, role } = PEOPLE[name];
  const [identity, userId, memberId] = [randomUUID(), randomUUID(), randomUUID()];
  users.set(name, userId);
  await run(`insert into identity (identity_id, issuer, subject) values ($1, $2, $3)`, [
    identity,
    ISSUER,
    name,
  ]);
  await run(
    `insert into users (id, tenant_id, identity_id, display_name) values ($1, $2, $3, $4)`,
    [userId, IDS.tenantA, identity, name],
  );
  await run(`insert into identity_tenant (identity_id, tenant_id) values ($1, $2)`, [
    identity,
    IDS.tenantA,
  ]);
  await run(
    `insert into memberships (tenant_id, user_id, organisation_id, status)
     values ($1, $2, $3, 'active')`,
    [IDS.tenantA, userId, org],
  );
  await run(
    `insert into project_members (id, tenant_id, project_id, user_id, participant_id)
     select $1, tenant_id, project_id, $2, id from participants
      where project_id = $3 and organisation_id = $4`,
    [memberId, userId, IDS.projectA1, org],
  );
  await run(
    `insert into project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
     values ($1, $2, $3, '{"disciplines": "all", "locations": "all"}')`,
    [IDS.tenantA, memberId, role],
  );
}

beforeAll(async () => {
  fixture = await startGrantsFixture({ poolMax: 6 });
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, 'Second contractor', '{enabling_contractor}')`,
    [OTHER_CONTRACTOR, IDS.tenantA],
  );
  await run(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, status,
       access_mode)
     values ($1, $2, $3, 'enabling_contractor', 'active', 'user')`,
    [IDS.tenantA, IDS.projectA1, OTHER_CONTRACTOR],
  );
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'On site', 'contract',
       gen_random_uuid())`,
    [IDS.tenantA, IDS.projectA1],
  );
  await fixture.asParty(IDS.contractor, (tx) =>
    new TemplateRepository().publish(tx, {
      tenantId: IDS.tenantA,
      templateKey: '02.submittal_review',
      definition: DEFAULT_SUBMITTAL_CHAIN,
      publishedBy: null,
    }),
  );
  app = await startAuthApp({}, undefined, fixture.database);
  for (const name of Object.keys(PEOPLE) as Person[]) {
    await seat(name);
    const browser = new Browser(app);
    await browser.signIn(name);
    browsers.set(name, browser);
  }
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

interface Sent {
  readonly body?: object;
  readonly version?: number;
  readonly key?: string;
}

function call(who: Person, method: 'GET' | 'POST' | 'PUT', path: string, options: Sent = {}) {
  const browser = browsers.get(who);
  if (browser === undefined) throw new Error(`${who} is not signed in`);
  const headers = {
    'x-pm-csrf': '1',
    origin: ORIGIN,
    ...(method === 'POST' ? { 'idempotency-key': `"${options.key ?? randomUUID()}"` } : {}),
    ...(options.version === undefined ? {} : { 'if-match': `"${String(options.version)}"` }),
  };
  return browser.request(
    method,
    `${BASE}${path}`,
    method === 'GET' ? {} : headers,
    undefined,
    options.body,
  );
}

async function read(who: Person, id: string): Promise<SubmittalDetail> {
  const response = await call(who, 'GET', `/submittals/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<SubmittalDetail>();
}

type Command = 'submit' | 'recall' | 'withdraw' | 'revisions';

/** Runs a command on the version this person reads now, unless another is given. */
async function command(who: Person, id: string, verb: Command, options: Sent = {}) {
  const version = options.version ?? (await read(who, id)).rowVersion;
  return call(who, 'POST', `/submittals/${id}/${verb}`, { ...options, version });
}

async function commanded(who: Person, id: string, verb: Command): Promise<SubmittalDetail> {
  const response = await command(who, id, verb);
  expect(response.statusCode, response.body).toBe(verb === 'revisions' ? 201 : 200);
  return response.json<SubmittalDetail>();
}

/** An upload and its clean scan; the copy only when `copied`. */
async function uploaded(revisionId: string, copied = true): Promise<string> {
  const id = randomUUID();
  await run(
    `insert into grt_attachments (id, tenant_id, project_id, record_type, record_id,
       uploaded_org_id, uploaded_by, original_filename, declared_content_type, size_bytes,
       storage_key)
     values ($1, $2, $3, 'submittal_revision', $4, $5, $6, 'a.pdf', 'application/pdf', 2048, $7)`,
    [
      id,
      IDS.tenantA,
      IDS.projectA1,
      revisionId,
      IDS.contractor,
      userOf('engineer'),
      `test/protected-${id}`,
    ],
  );
  await run(`update grt_attachments set status = 'quarantined', sha256 = $2 where id = $1`, [
    id,
    'a'.repeat(64),
  ]);
  await run(`update grt_attachments set status = 'clean' where id = $1`, [id]);
  if (copied) {
    await makeCopy(fixture, { attachmentId: id, revisionId, userId: userOf('engineer') });
  }
  return id;
}

async function addFile(id: string, role: string, copied = true): Promise<string> {
  const { revisionId, rowVersion } = await read('engineer', id);
  const file = await uploaded(revisionId, copied);
  const named = await call('engineer', 'PUT', `/submittals/${id}/files/${file}`, {
    body: { role },
    version: rowVersion,
  });
  expect(named.statusCode, named.body).toBe(200);
  return file;
}

async function create(body: object = {}): Promise<string> {
  const created = await call('engineer', 'POST', '/submittals', {
    body: {
      kind: 'mas',
      titleEn: 'Lobby floor stone',
      disciplineCode: 'ARC',
      specSection: '09 30 00',
      countryOfOrigin: 'AE',
      ...body,
    },
  });
  expect(created.statusCode, created.body).toBe(201);
  return created.json<SubmittalDetail>().id;
}

async function addRequiredFiles(id: string): Promise<void> {
  await addFile(id, 'datasheet');
  await addFile(id, 'compliance_statement');
}

async function sentForReview(sender: Person = 'engineer'): Promise<string> {
  const id = await create();
  await addRequiredFiles(id);
  await commanded(sender, id, 'submit');
  return id;
}

async function decide(who: Person, id: string, body: object) {
  const open = (await read(who, id)).reviewSteps.find((step) => step.status === 'open');
  if (open === undefined) throw new Error('No open step to decide.');
  return call(who, 'POST', `/workflow/steps/${open.stepId}/decisions`, {
    body,
    version: open.rowVersion,
  });
}

async function decided(who: Person, id: string, body: object): Promise<void> {
  const response = await decide(who, id, body);
  expect(response.statusCode, response.body).toBe(200);
}

async function sentBack(sender: Person = 'engineer'): Promise<string> {
  const id = await sentForReview(sender);
  await decided('checker', id, { outcome: 'approved' });
  await decided('resident', id, { outcome: 'revise_and_resubmit', comment: COMMENT });
  return id;
}

/** The answer each of the other parties gets to a command they have no business with. */
const REFUSED = [
  ['resident', 403],
  ['developer', 403],
  ['stranger', 404],
] as const;

async function refusesOthers(id: string, verb: Command) {
  const { rowVersion } = await read('engineer', id);
  for (const [who, status] of REFUSED) {
    const response = await call(who, 'POST', `/submittals/${id}/${verb}`, { version: rowVersion });
    expect(response.statusCode, `${who}: ${response.body}`).toBe(status);
  }
}

/** The same key answers with the first answer, and a stale or missing version does nothing. */
async function guardsTheCommand(who: Person, id: string, verb: Command) {
  const { rowVersion } = await read(who, id);
  const stale = await call(who, 'POST', `/submittals/${id}/${verb}`, { version: rowVersion + 7 });
  expect(stale.statusCode, stale.body).toBe(409);
  expect(stale.json()).toMatchObject({ code: 'STALE_VERSION' });
  const unnamed = await call(who, 'POST', `/submittals/${id}/${verb}`);
  expect(unnamed.statusCode, unnamed.body).toBe(428);

  const sent = { version: rowVersion, key: randomUUID() };
  const first = await call(who, 'POST', `/submittals/${id}/${verb}`, sent);
  const again = await call(who, 'POST', `/submittals/${id}/${verb}`, sent);
  expect(first.statusCode, first.body).toBeLessThan(300);
  expect(again.statusCode).toBe(first.statusCode);
  expect(again.headers['idempotent-replayed']).toBe('true');
  expect(again.json()).toEqual(first.json());
  return first.json<SubmittalDetail>();
}

describe('a submittal that was sent back', () => {
  it('is revised and sent again, and the answer stays as it was until then', async () => {
    const id = await sentBack();
    const answer = (await call('resident', 'GET', `/submittals/${id}`)).body;
    expect((await read('engineer', id)).actions).toEqual(['startRevision']);
    expect((await read('manager', id)).actions).toEqual(['withdraw', 'startRevision']);
    expect((await read('resident', id)).actions).toEqual([]);
    await refusesOthers(id, 'revisions');

    const before = await read('engineer', id);
    const draft = await guardsTheCommand('engineer', id, 'revisions');
    expect(draft).toMatchObject({
      state: 'draft',
      revisionNo: 2,
      ref: before.ref,
      titleEn: 'Lobby floor stone',
      files: [],
      reviewSteps: [],
      actions: ['edit', 'submit'],
    });
    // An `ETag` of the answered revision never matches the draft.
    expect(draft.rowVersion).toBeGreaterThan(before.rowVersion);
    expect(draft.revisions.map((revision) => revision.state)).toEqual(['draft', 'returned']);
    const second = await command('engineer', id, 'revisions');
    expect(second.statusCode, second.body).toBe(422);

    await addRequiredFiles(id);
    expect((await call('resident', 'GET', `/submittals/${id}`)).body).toBe(answer);

    const sent = await commanded('engineer', id, 'submit');
    expect(sent).toMatchObject({ state: 'in_review', revisionNo: 2, ref: before.ref });
    // The contractor checks first; the consultant still reads the first round, unchanged.
    expect((await call('resident', 'GET', `/submittals/${id}`)).body).toBe(answer);

    await decided('checker', id, { outcome: 'approved' });
    await decided('resident', id, { outcome: 'approved' });
    const approved = await read('engineer', id);
    expect(approved).toMatchObject({ state: 'approved', revisionNo: 2, actions: [] });
    expect(approved.revisions.map((revision) => revision.state)).toEqual(['approved', 'returned']);
    // Never once approved, and no revision after an approval yet.
    for (const verb of ['withdraw', 'revisions'] as const) {
      const refused = await command('manager', id, verb);
      expect(refused.statusCode, refused.body).toBe(422);
    }
  });

  it('gives the consultant 14 calendar days', async () => {
    const id = await sentForReview();
    await decided('checker', id, { outcome: 'approved' });

    const [, review] = (await read('resident', id)).reviewSteps;
    const days = (Date.parse(review?.dueAt ?? '') - Date.parse(review?.openedAt ?? '')) / DAY_MS;
    expect(Math.round(days)).toBe(14);
  });
});

describe('a recall', () => {
  it('returns the revision to its author, and it is sent again under the same number', async () => {
    const id = await sentForReview();
    const sent = await read('engineer', id);
    expect(sent.actions).toEqual(['recall']);
    // Only whoever sent it may take it back.
    expect((await read('checker', id)).actions).toEqual([]);
    const colleague = await command('checker', id, 'recall');
    expect(colleague.statusCode, colleague.body).toBe(403);
    await refusesOthers(id, 'recall');

    const back = await guardsTheCommand('engineer', id, 'recall');
    expect(back).toMatchObject({
      state: 'draft',
      revisionNo: 1,
      ref: sent.ref,
      reviewSteps: [],
      actions: ['edit', 'submit'],
    });
    expect(back.files).toHaveLength(2);
    expect((await call('resident', 'GET', `/submittals/${id}`)).statusCode).toBe(404);

    const again = await commanded('engineer', id, 'submit');
    expect(again).toMatchObject({ state: 'in_review', ref: sent.ref });
    // The steps of the recalled round are not shown beside the new ones.
    expect(again.reviewSteps.map((step) => step.status)).toEqual(['open']);
    await decided('checker', id, { outcome: 'approved' });
    await decided('resident', id, { outcome: 'approved' });
    expect((await read('engineer', id)).state).toBe('approved');
  });

  it('is refused once a step has a decision', async () => {
    const id = await sentForReview();
    await decided('checker', id, { outcome: 'approved' });

    expect((await read('engineer', id)).actions).toEqual([]);
    const refused = await command('engineer', id, 'recall');
    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json()).toMatchObject({ code: 'RECALL_NOT_ALLOWED' });
  });

  it('also follows a return, on the second revision', async () => {
    const id = await sentBack();
    await commanded('engineer', id, 'revisions');
    await addRequiredFiles(id);
    await commanded('engineer', id, 'submit');

    const back = await commanded('engineer', id, 'recall');

    expect(back).toMatchObject({ state: 'draft', revisionNo: 2 });
    const again = await commanded('engineer', id, 'submit');
    expect(again).toMatchObject({ state: 'in_review', revisionNo: 2 });
  });

  it.each(Array.from({ length: 4 }, (_, round) => round))(
    'and a decision at the same moment cannot both win (round %i)',
    async () => {
      const id = await sentForReview();
      const { rowVersion } = await read('engineer', id);

      const [recall, decision] = await Promise.all([
        command('engineer', id, 'recall', { version: rowVersion }),
        decide('checker', id, { outcome: 'approved' }),
      ]);

      const after = await read('engineer', id);
      if (recall.statusCode === 200) {
        expect(decision.statusCode, decision.body).toBeGreaterThanOrEqual(400);
        expect(decision.statusCode).toBeLessThan(500);
        expect(after.state).toBe('draft');
      } else {
        expect(recall.statusCode, recall.body).toBe(422);
        expect(decision.statusCode, decision.body).toBe(200);
        expect(after.state).toBe('in_review');
      }
    },
  );
});

describe('a withdrawal', () => {
  it('by the manager ends a submittal somebody else sent', async () => {
    const id = await sentBack();
    await refusesOthers(id, 'withdraw');
    const engineer = await command('engineer', id, 'withdraw');
    expect(engineer.statusCode, engineer.body).toBe(403);

    const gone = await guardsTheCommand('manager', id, 'withdraw');

    expect(gone).toMatchObject({ state: 'withdrawn', revisionNo: 1, actions: [] });
    expect((await read('resident', id)).state).toBe('withdrawn');
  });

  it('by the manager who sent it is their own act on the chain', async () => {
    const id = await sentBack('manager');

    expect(await commanded('manager', id, 'withdraw')).toMatchObject({ state: 'withdrawn' });
  });

  it('throws away the draft of a next revision', async () => {
    const id = await sentBack();
    await commanded('engineer', id, 'revisions');

    const gone = await commanded('manager', id, 'withdraw');

    expect(gone).toMatchObject({ state: 'withdrawn', revisionNo: 1 });
    expect(gone.revisions).toHaveLength(1);
    expect((await read('resident', id)).state).toBe('withdrawn');
  });

  it('closes the answered revision when a later one was recalled', async () => {
    const id = await sentBack();
    await commanded('engineer', id, 'revisions');
    await addRequiredFiles(id);
    await commanded('engineer', id, 'submit');
    await commanded('engineer', id, 'recall');

    const gone = await commanded('manager', id, 'withdraw');

    expect(gone).toMatchObject({ state: 'withdrawn', revisionNo: 1 });
    expect((await read('resident', id)).state).toBe('withdrawn');
  });

  it('of a first draft needs no chain', async () => {
    const id = await create();

    const gone = await commanded('manager', id, 'withdraw');

    expect(gone).toMatchObject({ state: 'withdrawn', revisionNo: 1, ref: null });
  });
});

const jobOf = async (attachmentId: string) => {
  const { rows } = await run(`select requests from grt_document_jobs where attachment_id = $1`, [
    attachmentId,
  ]);
  return (rows[0] as { requests: number } | undefined)?.requests;
};

describe('the copies a submit needs', () => {
  it('names a file whose copy is not made, and asks for it again', async () => {
    const id = await create();
    await addFile(id, 'datasheet');
    const waiting = await addFile(id, 'compliance_statement', false);
    const { revisionId } = await read('engineer', id);
    await fixture.asParty(IDS.contractor, (tx) =>
      askForCopy(tx, { attachmentId: waiting, revisionId, userId: userOf('engineer') }),
    );
    await run(
      `update grt_document_jobs set requested_at = now() - interval '1 hour'
        where attachment_id = $1`,
      [waiting],
    );

    const refused = await command('engineer', id, 'submit');

    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json()).toMatchObject({
      code: 'SUBMITTAL_COPY_NOT_READY',
      errors: [{ path: `files.${waiting}` }],
    });
    expect((await read('engineer', id)).state).toBe('draft');
    expect(await jobOf(waiting)).toBe(2);
  });

  it('names a file that cannot be prepared, and why', async () => {
    const id = await create();
    await addFile(id, 'datasheet');
    const locked = await addFile(id, 'compliance_statement', false);
    const { revisionId } = await read('engineer', id);
    await fixture.asParty(IDS.contractor, (tx) =>
      askForCopy(tx, { attachmentId: locked, revisionId, userId: userOf('engineer') }),
    );
    await run(
      `update grt_document_jobs set status = 'failed', failure_code = 'SOURCE_ENCRYPTED'
        where attachment_id = $1`,
      [locked],
    );

    const refused = await command('engineer', id, 'submit');

    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json()).toMatchObject({
      code: 'SUBMITTAL_COPY_REFUSED',
      errors: [{ path: `files.${locked}`, message: 'SOURCE_ENCRYPTED' }],
    });
  });
});

describe('the drawing number a shop drawing names', () => {
  it('has to be that of the sheet which answers to this revision', async () => {
    const trade = randomUUID();
    await run(
      `insert into wbs_nodes (id, tenant_id, project_id, node_type, code, name_en, path, depth,
         sort_order, created_by, updated_by)
       values ($1, $2, $3, 'project', 'CEIL', 'Ceilings', '/CEIL', 0, 0, $4, $4)`,
      [trade, IDS.tenantA, IDS.projectA1, userOf('engineer')],
    );
    const id = await create({
      kind: 'shop_drawing',
      specSection: undefined,
      countryOfOrigin: undefined,
      wbsNodeId: trade,
      drawingRef: 'SD-OTHER',
    });
    await addFile(id, 'primary');
    const drawings = new DrawingService(
      fixture.database,
      new NumberingService({ debug: () => undefined }),
      fixture.grants,
      new AuditWriter(),
      { forDownload: () => Promise.reject(new Error('No file is opened here.')) } as never,
      { isApproved: () => Promise.resolve(false) },
    );
    const owner = {
      tenantId: IDS.tenantA,
      projectId: IDS.projectA1,
      userId: userOf('engineer'),
      orgId: IDS.contractor,
    };
    const sheet = await drawings.create(owner, {
      titleEn: 'Grid',
      disciplineCode: 'ARC',
      drawingType: 'shop_drawing',
    });
    await drawings.createRevision(owner, sheet.id, {
      reasonForIssue: 'First issue',
      sourceSubmittalRevisionId: (await read('engineer', id)).revisionId,
    });

    const refused = await command('engineer', id, 'submit');

    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json()).toMatchObject({
      code: 'DRAWING_REFERENCE_MISMATCH',
      errors: [{ path: 'drawingRef' }],
    });
  });
});

describe('the copy for review of each file, as a response says it', () => {
  const states = (submittal: SubmittalDetail) =>
    Object.fromEntries(
      submittal.files.map((file) => [file.attachmentId, [file.copyState, file.copyFailureCode]]),
    );

  it('says of each file whether its copy is made, coming or refused', async () => {
    const id = await create();
    const made = await addFile(id, 'datasheet');
    const coming = await addFile(id, 'compliance_statement', false);
    const locked = await addFile(id, 'supporting', false);
    const { revisionId } = await read('engineer', id);
    await fixture.asParty(IDS.contractor, (tx) =>
      askForCopy(tx, { attachmentId: locked, revisionId, userId: userOf('engineer') }),
    );
    await run(
      `update grt_document_jobs set status = 'failed', failure_code = 'SOURCE_ENCRYPTED'
        where attachment_id = $1`,
      [locked],
    );

    expect(states(await read('engineer', id))).toEqual({
      [made]: ['ready', null],
      [coming]: ['pending', null],
      [locked]: ['refused', 'SOURCE_ENCRYPTED'],
    });
  });

  it('says so to the company that reviews, which holds the record', async () => {
    const id = await sentForReview();
    // The consultant is given the record once the contractor's own check has passed it.
    await decided('checker', id, { outcome: 'approved' });

    const seen = await read('resident', id);

    expect(Object.values(states(seen))).toEqual([
      ['ready', null],
      ['ready', null],
    ]);
  });
});

describe('the work package a submittal names, as a response says it', () => {
  it('carries its code and names to whoever may read the record', async () => {
    // A project has one root, which an earlier test may have made.
    await run(
      `insert into wbs_nodes (id, tenant_id, project_id, node_type, code, name_en, path, depth,
         sort_order, created_by, updated_by)
       select $1, $2, $3, 'project', 'CEIL', 'Ceilings', '/CEIL', 0, 0, $4, $4
        where not exists (select 1 from wbs_nodes where project_id = $3 and parent_id is null)`,
      [randomUUID(), IDS.tenantA, IDS.projectA1, userOf('engineer')],
    );
    const trade = randomUUID();
    await run(
      `insert into wbs_nodes (id, tenant_id, project_id, parent_id, node_type, code, name_en,
         name_ar, path, depth, sort_order, created_by, updated_by)
       select $1, $2, $3, id, 'package', 'FLR', 'Flooring', 'الأرضيات', path || '/FLR', 1, 0, $4, $4
         from wbs_nodes where project_id = $3 and parent_id is null`,
      [trade, IDS.tenantA, IDS.projectA1, userOf('engineer')],
    );
    const id = await create({ wbsNodeId: trade });
    await addRequiredFiles(id);
    await commanded('engineer', id, 'submit');
    await decided('checker', id, { outcome: 'approved' });

    expect((await read('resident', id)).workPackage).toEqual({
      code: 'FLR',
      nameEn: 'Flooring',
      nameAr: 'الأرضيات',
    });
    expect((await read('engineer', await create())).workPackage).toBeNull();
  });
});
