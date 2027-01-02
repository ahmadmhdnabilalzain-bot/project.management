/**
 * A contractor, a consultant, a client and a second contractor with real sessions on one project,
 * and the steps a submittal goes through. Only the identity provider, the uploaded bytes and the
 * copy job are stand-ins.
 */
import { randomUUID } from 'node:crypto';
import { PDFDocument } from '@cantoo/pdf-lib';
import { createOverlayCompositor } from '../../src/platform/documents/overlay/sandbox.js';
import { SHEET_READER } from '../../src/modules/document-control/submittals/precheck/sheet-text.js';
import { buildCompositor } from '../support/overlay-build.js';
import { InMemoryObjectStorage, ObjectStorage } from '../../src/platform/storage/index.js';
import type { SubmittalDetail } from '@pm/contracts';
import { expect } from 'vitest';
import {
  SUBMITTAL_CHAIN_WITHOUT_SIGNATURE,
  SUBMITTAL_HSE_CHAIN_WITHOUT_SIGNATURE,
} from '../../src/modules/document-control/submittals/domain/review-chain.js';
import { TemplateRepository } from '../../src/modules/platform/workflow/index.js';
import { IDS, startGrantsFixture, type GrantsFixture } from '../grants/grants-fixture.js';
import {
  Browser,
  closeAuthApps,
  ISSUER,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from '../support/auth-session-harness.js';
import { makeCopy } from '../support/made-copies.js';

/** A second contractor on the project, which holds nothing of the first. */
const OTHER_CONTRACTOR = 'c6c6c6c6-c6c6-4c6c-8c6c-c6c6c6c6c6c6';

const PEOPLE = {
  engineer: { org: IDS.contractor, role: 'site_engineer' },
  checker: { org: IDS.contractor, role: 'contractor_document_controller' },
  manager: { org: IDS.contractor, role: 'project_manager' },
  resident: { org: IDS.consultant, role: 'resident_engineer' },
  developer: { org: IDS.client, role: 'developer_representative' },
  stranger: { org: OTHER_CONTRACTOR, role: 'project_manager' },
  // Not seated by `startStory`: a session that needs them calls `join`.
  librarian: { org: IDS.consultant, role: 'consultant_document_controller' },
  structural: { org: IDS.consultant, role: 'resident_engineer', disciplines: ['STR'] },
  outsider: { org: OTHER_CONTRACTOR, role: 'contractor_document_controller' },
  hse: { org: IDS.consultant, role: 'consultant_hse_adviser' },
  // A second consultant: the test that joins them adds the company to the project first.
  mepResident: { org: 'c7c7c7c7-c7c7-4c7c-8c7c-c7c7c7c7c7c7', role: 'resident_engineer' },
} as const;
const CAST = ['engineer', 'checker', 'manager', 'resident', 'developer', 'stranger'] as const;
export type Person = keyof typeof PEOPLE;

export const BASE = `/api/v1/projects/${IDS.projectA1}`;
export const COMMENT = 'Add the slip resistance test report and resubmit.';
export const DAY_MS = 86_400_000;

export let fixture: GrantsFixture;
/** The file store of the app: a submit reads the sheets of a drawing. */
export const storage = new InMemoryObjectStorage();
/** A sheet without text: what the checks cannot read never stops a submit. */
const BLANK_SHEET = await PDFDocument.create().then((document) => {
  document.addPage();
  return document.save();
});
let app: StartedAuthApp;
const users = new Map<string, string>();
const browsers = new Map<string, Browser>();

export const run = (text: string, values: unknown[]) =>
  fixture.postgres.adminPool.query(text, values);
export const userOf = (who: Person): string => users.get(who) ?? '';

interface Seat {
  readonly org: string;
  readonly role: string;
  readonly disciplines?: readonly string[];
}

async function seat(name: string, person: Seat): Promise<void> {
  const { org, role } = person;
  const conditions = { disciplines: person.disciplines ?? 'all', locations: 'all' };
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
     values ($1, $2, $3, $4)`,
    [IDS.tenantA, memberId, role, JSON.stringify(conditions)],
  );
}

/** Seats a person on the project and signs them in. */
export const join = (name: Person): Promise<void> => signedIn(name, PEOPLE[name]);

/** One more person with a session, for a story that needs a company the cast does not have. */
export const joinAs = (name: string, org: string, role: string): Promise<void> =>
  signedIn(name, { org, role });

async function signedIn(name: string, person: Seat): Promise<void> {
  await seat(name, person);
  const browser = new Browser(app);
  await browser.signIn(name);
  browsers.set(name, browser);
}

/** Takes no argument: `beforeAll(startStory)` would pass it the suite's context. */
export const startStory = (): Promise<void> => startStoryWith();

export async function startStoryWith(
  /** Providers a test stands in for. */
  override?: Parameters<typeof startAuthApp>[4],
): Promise<void> {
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
  // The tenant's own chains without a signature: these sessions are about the record's life,
  // and signing has its own story (`signature-decision-session`).
  for (const [templateKey, definition] of [
    ['02.submittal_review', SUBMITTAL_CHAIN_WITHOUT_SIGNATURE],
    ['02.submittal_review_hse', SUBMITTAL_HSE_CHAIN_WITHOUT_SIGNATURE],
  ] as const) {
    await fixture.asParty(IDS.contractor, (tx) =>
      new TemplateRepository().publish(tx, {
        tenantId: IDS.tenantA,
        templateKey,
        definition,
        publishedBy: randomUUID(),
      }),
    );
  }
  const reader = await buildCompositor('submittal-story');
  app = await startAuthApp({}, undefined, fixture.database, [], (builder) => {
    builder.overrideProvider(ObjectStorage).useValue(storage);
    // The same process production starts, from a build of its sources.
    builder.overrideProvider(SHEET_READER).useValue(createOverlayCompositor({ entry: reader }));
    override?.(builder);
  });
  for (const name of CAST) await join(name);
}

export async function stopStory(): Promise<void> {
  await closeAuthApps();
  await fixture.stop();
}

/** A service another module is given, taken from the running application. */
export function provided<T>(token: abstract new (...args: never[]) => T): T {
  return app.app.get<T>(token, { strict: false });
}

export interface Sent {
  readonly body?: object;
  readonly version?: number;
  readonly key?: string;
}

export function call(
  who: Person | (string & {}),
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  options: Sent = {},
) {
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

/** A read outside the project: the routes of the person themself. */
export function ownGet(who: Person | (string & {}), url: string) {
  const browser = browsers.get(who);
  if (browser === undefined) throw new Error(`${who} is not signed in`);
  return browser.request('GET', url);
}

export async function read(who: Person, id: string): Promise<SubmittalDetail> {
  const response = await call(who, 'GET', `/submittals/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<SubmittalDetail>();
}

export type Command = 'submit' | 'recall' | 'withdraw' | 'revisions';

/** Runs a command on the version this person reads now, unless another is given. */
export async function command(who: Person, id: string, verb: Command, options: Sent = {}) {
  const version = options.version ?? (await read(who, id)).rowVersion;
  return call(who, 'POST', `/submittals/${id}/${verb}`, { ...options, version });
}

export async function commanded(who: Person, id: string, verb: Command): Promise<SubmittalDetail> {
  const response = await command(who, id, verb);
  expect(response.statusCode, response.body).toBe(verb === 'revisions' ? 201 : 200);
  return response.json<SubmittalDetail>();
}

/** Where the copy of an upload is kept. */
export async function copyKeyOf(attachmentId: string): Promise<string> {
  const { rows } = await run(
    `select a.storage_key from grt_document_jobs j
       join grt_attachments a on a.id = j.result_attachment_id
      where j.attachment_id = $1`,
    [attachmentId],
  );
  return (rows[0] as { storage_key: string }).storage_key;
}

/** An upload and its clean scan; the copy only when `copied`. */
export async function uploaded(
  revisionId: string,
  copied = true,
  contentType = 'application/pdf',
): Promise<string> {
  const id = randomUUID();
  await run(
    `insert into grt_attachments (id, tenant_id, project_id, record_type, record_id,
       uploaded_org_id, uploaded_by, original_filename, declared_content_type, size_bytes,
       storage_key)
     values ($1, $2, $3, 'submittal_revision', $4, $5, $6, 'a.pdf', $8, 2048, $7)`,
    [
      id,
      IDS.tenantA,
      IDS.projectA1,
      revisionId,
      IDS.contractor,
      userOf('engineer'),
      `t/${IDS.tenantA}/${IDS.projectA1}/stored/protected-${id}`,
      contentType,
    ],
  );
  await run(`update grt_attachments set status = 'quarantined', sha256 = $2 where id = $1`, [
    id,
    'a'.repeat(64),
  ]);
  await run(`update grt_attachments set status = 'clean' where id = $1`, [id]);
  if (copied) {
    await makeCopy(fixture, { attachmentId: id, revisionId, userId: userOf('engineer') });
    await storage.put({
      key: await copyKeyOf(id),
      body: BLANK_SHEET,
      contentType: 'application/pdf',
    });
  }
  return id;
}

export async function addFile(
  id: string,
  role: string,
  copied = true,
  contentType?: string,
): Promise<string> {
  const { revisionId, rowVersion } = await read('engineer', id);
  const file = await uploaded(revisionId, copied, contentType);
  const named = await call('engineer', 'PUT', `/submittals/${id}/files/${file}`, {
    body: { role },
    version: rowVersion,
  });
  expect(named.statusCode, named.body).toBe(200);
  return file;
}

export async function create(body: object = {}): Promise<string> {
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

export async function addRequiredFiles(id: string): Promise<void> {
  await addFile(id, 'datasheet');
  await addFile(id, 'compliance_statement');
}

export async function sentForReview(sender: Person = 'engineer'): Promise<string> {
  const id = await create();
  await addRequiredFiles(id);
  await commanded(sender, id, 'submit');
  return id;
}

export async function openStep(who: Person, id: string) {
  const open = (await read(who, id)).reviewSteps.find((step) => step.status === 'open');
  if (open === undefined) throw new Error('No open step to decide.');
  return open;
}

export async function decide(
  who: Person,
  id: string,
  body: object,
  step?: Awaited<ReturnType<typeof openStep>>,
) {
  const open = step ?? (await openStep(who, id));
  return call(who, 'POST', `/workflow/steps/${open.stepId}/decisions`, {
    body,
    version: open.rowVersion,
  });
}

export async function decided(who: Person, id: string, body: object): Promise<void> {
  const response = await decide(who, id, body);
  expect(response.statusCode, response.body).toBe(200);
}

export async function sentBack(sender: Person = 'engineer'): Promise<string> {
  const id = await sentForReview(sender);
  await decided('checker', id, { outcome: 'approved' });
  await decided('resident', id, { outcome: 'revise_and_resubmit', comment: COMMENT });
  return id;
}

/** The answer each of the other parties gets to a command they have no business with. */
export const REFUSED = [
  ['resident', 403],
  ['developer', 403],
  ['stranger', 404],
] as const;

export async function refusesOthers(id: string, verb: Command) {
  const { rowVersion } = await read('engineer', id);
  for (const [who, status] of REFUSED) {
    const response = await call(who, 'POST', `/submittals/${id}/${verb}`, { version: rowVersion });
    expect(response.statusCode, `${who}: ${response.body}`).toBe(status);
  }
}

/** The same key answers with the first answer, and a stale or missing version does nothing. */
export async function guardsTheCommand(who: Person, id: string, verb: Command) {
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
