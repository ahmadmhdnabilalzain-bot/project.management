/**
 * A project on which a consultant signs reviews through the real session: sign in, ask for a
 * challenge, sign in again, decide. Real application, sessions, decision route, submittal chain
 * and record port. Stand-ins: the identity provider and the uploaded bytes and their copies.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { SignatureChallengeResponse, SubmittalDetail } from '@pm/contracts';
import { expect } from 'vitest';
import {
  DEFAULT_SUBMITTAL_CHAIN,
  DEFAULT_SUBMITTAL_HSE_CHAIN,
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
} from './auth-session-harness.js';
import { makeCopy } from './made-copies.js';

/** A second contractor on the project, with no part in the first one's records. */
const RIVAL = randomUUID();
/** A second consultant, which reviews a discipline routed to it. */
export const MEP = randomUUID();
export const PEOPLE = {
  engineer: { org: IDS.contractor, role: 'site_engineer' },
  checker: { org: IDS.contractor, role: 'contractor_document_controller' },
  resident: { org: IDS.consultant, role: 'resident_engineer' },
  rival: { org: RIVAL, role: 'contractor_document_controller' },
  controller: { org: IDS.consultant, role: 'consultant_document_controller' },
  manager: { org: IDS.contractor, role: 'project_manager' },
  hse: { org: IDS.consultant, role: 'consultant_hse_adviser' },
  mepResident: { org: MEP, role: 'resident_engineer' },
} as const;
export type Person = keyof typeof PEOPLE;

export const BASE = `/api/v1/projects/${IDS.projectA1}`;
export const COMMENT = 'Add the slip resistance test report and resubmit.';
/** A date this many days on, moved past a weekend. */
const daysOn = (days: number): string => {
  const at = new Date(Date.now() + days * 86_400_000);
  return [0, 6].includes(at.getUTCDay()) ? daysOn(days + 1) : at.toISOString().slice(0, 10);
};
// Never the date the platform would propose (seven days on, past a weekend): one the person named.
export const DUE = daysOn(12);
export const LATER = daysOn(20);

export let fixture: GrantsFixture;
export let app: StartedAuthApp;
export const users = new Map<Person, string>();
const browsers = new Map<Person, Browser>();

export const run = (text: string, values: unknown[]) =>
  fixture.postgres.adminPool.query(text, values);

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

export async function startSignedReviewWorld(): Promise<void> {
  fixture = await startGrantsFixture({ poolMax: 6 });
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     values ($1, $2, 'appointment', 'construction', 'opening', 'On site', 'contract',
       gen_random_uuid())`,
    [IDS.tenantA, IDS.projectA1],
  );
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, 'Rival Contracting', '{enabling_contractor}')`,
    [RIVAL, IDS.tenantA],
  );
  await run(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, status,
       access_mode)
     values ($1, $2, $3, 'enabling_contractor', 'active', 'user')`,
    [IDS.tenantA, IDS.projectA1, RIVAL],
  );
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, 'MEP consultant', '{mep_consultant}')`,
    [MEP, IDS.tenantA],
  );
  await run(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, status,
       access_mode)
     values ($1, $2, $3, 'mep_consultant', 'active', 'user')`,
    [IDS.tenantA, IDS.projectA1, MEP],
  );
  for (const [templateKey, definition] of [
    ['02.submittal_review', DEFAULT_SUBMITTAL_CHAIN],
    ['02.submittal_review_hse', DEFAULT_SUBMITTAL_HSE_CHAIN],
  ] as const) {
    await fixture.asParty(IDS.contractor, (tx) =>
      new TemplateRepository().publish(tx, {
        tenantId: IDS.tenantA,
        templateKey,
        definition,
        publishedBy: null,
      }),
    );
  }
  app = await startAuthApp(
    {
      CRYPTO_KEY_PROVIDER: 'development',
      CRYPTO_DEV_ROOT_KEY: randomBytes(32).toString('base64'),
    },
    undefined,
    fixture.database,
  );
  for (const name of Object.keys(PEOPLE) as Person[]) {
    await seat(name);
    const browser = new Browser(app);
    // Signed in an hour ago: the signer must sign in again.
    await browser.signIn(name, '/', Math.floor(Date.now() / 1000) - 3_600);
    browsers.set(name, browser);
  }
}

export async function stopSignedReviewWorld(): Promise<void> {
  await closeAuthApps();
  await fixture.stop();
}

export const browserOf = (who: Person): Browser => {
  const browser = browsers.get(who);
  if (browser === undefined) throw new Error(`${who} is not signed in`);
  return browser;
};

export function call(
  who: Person,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  options: { body?: object; version?: number; key?: string } = {},
) {
  const headers = {
    'x-pm-csrf': '1',
    origin: ORIGIN,
    ...(method === 'POST' ? { 'idempotency-key': `"${options.key ?? randomUUID()}"` } : {}),
    ...(options.version === undefined ? {} : { 'if-match': `"${String(options.version)}"` }),
  };
  return browserOf(who).request(
    method,
    `${BASE}${path}`,
    method === 'GET' ? {} : headers,
    undefined,
    options.body,
  );
}

export async function read(who: Person, id: string): Promise<SubmittalDetail> {
  const response = await call(who, 'GET', `/submittals/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<SubmittalDetail>();
}

export async function uploaded(revisionId: string, sha256 = 'a'.repeat(64)): Promise<string> {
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
      users.get('engineer'),
      `test/protected-${id}`,
    ],
  );
  await run(`update grt_attachments set status = 'quarantined', sha256 = $2 where id = $1`, [
    id,
    sha256,
  ]);
  await run(`update grt_attachments set status = 'clean' where id = $1`, [id]);
  return id;
}

export const openStep = async (who: Person, id: string) => {
  const open = (await read(who, id)).reviewSteps.find((step) => step.status === 'open');
  if (open === undefined) throw new Error('No open step.');
  return open;
};

interface Drafted {
  /** The hash of one more file, named on the draft and removed again before it is sent. */
  readonly removedBeforeSending?: string;
  /** The system an offer is made against: one value, short of its one mandatory clause. */
  readonly offered?: string;
}

async function saveOffer(id: string, systemId: string): Promise<void> {
  const saved = await call('engineer', 'PUT', `/submittals/${id}/offer`, {
    body: {
      systemId,
      maker: 'Southgate Devices',
      model: null,
      origin: null,
      values: [{ clause: '2.1', number: 80, unit: 'dB' }],
      certificates: [],
    },
    version: (await read('engineer', id)).rowVersion,
  });
  expect(saved.statusCode, saved.body).toBe(200);
}

export async function nameFile(id: string, attachmentId: string, role: string): Promise<void> {
  const { rowVersion } = await read('engineer', id);
  const named = await call('engineer', 'PUT', `/submittals/${id}/files/${attachmentId}`, {
    body: { role },
    version: rowVersion,
  });
  expect(named.statusCode, named.body).toBe(200);
}

/** A submittal as sent, waiting for the contractor's own check. */
export async function sentToTheCheck(drafted: Drafted = {}): Promise<{
  id: string;
  revisionId: string;
}> {
  const created = await call('engineer', 'POST', '/submittals', {
    body: {
      kind: 'mas',
      titleEn: 'Lobby floor stone',
      disciplineCode: 'ARC',
      specSection: '09 30 00',
      countryOfOrigin: 'AE',
    },
  });
  expect(created.statusCode, created.body).toBe(201);
  const { id, revisionId } = created.json<SubmittalDetail>();
  await attachAndSend(id, revisionId, drafted);
  return { id, revisionId };
}

/** The next revision of a returned submittal, sent to the contractor's own check. */
export async function sendNextRevision(id: string): Promise<void> {
  const started = await call('engineer', 'POST', `/submittals/${id}/revisions`, {
    version: (await read('engineer', id)).rowVersion,
  });
  expect(started.statusCode, started.body).toBe(201);
  await attachAndSend(id, started.json<SubmittalDetail>().revisionId);
}

async function attachAndSend(
  id: string,
  revisionId: string,
  { removedBeforeSending, offered }: Drafted = {},
): Promise<void> {
  for (const role of ['datasheet', 'compliance_statement']) {
    await nameFile(id, await uploaded(revisionId), role);
  }
  const removed =
    removedBeforeSending === undefined
      ? undefined
      : await uploaded(revisionId, removedBeforeSending);
  if (removed !== undefined) await nameFile(id, removed, 'supporting');
  await makeCopies(revisionId);
  if (removed !== undefined) {
    const { rowVersion } = await read('engineer', id);
    const dropped = await call('engineer', 'DELETE', `/submittals/${id}/files/${removed}`, {
      version: rowVersion,
    });
    expect(dropped.statusCode, dropped.body).toBe(200);
  }
  if (offered !== undefined) await saveOffer(id, offered);
  const sent = await call('engineer', 'POST', `/submittals/${id}/submit`, {
    version: (await read('engineer', id)).rowVersion,
  });
  expect(sent.statusCode, sent.body).toBe(200);
}

/** A submittal that passed the contractor's check and waits for the consultant. */
export async function waitingForConsultant(
  drafted?: Drafted,
): Promise<{ id: string; revisionId: string }> {
  const { id, revisionId } = await sentToTheCheck(drafted);
  const open = await openStep('checker', id);
  const checked = await call('checker', 'POST', `/workflow/steps/${open.stepId}/decisions`, {
    body: { outcome: 'approved' },
    version: open.rowVersion,
  });
  expect(checked.statusCode, checked.body).toBe(200);
  return { id, revisionId };
}

/** Follows the step-up redirect through the fake provider, as the browser would. */
export async function stepUp(who: Person) {
  const browser = browserOf(who);
  const start = await browser.request('GET', '/api/auth/step-up?acr=pm-mfa&return_to=/sign');
  expect(start.statusCode, start.body).toBe(302);
  const target = new URL(String(start.headers.location));
  const code = app.idp.issueCode({
    sub: who,
    nonce: target.searchParams.get('nonce') ?? '',
    challenge: target.searchParams.get('code_challenge') ?? '',
    acr: 'pm-mfa',
  });
  const back = await browser.request(
    'GET',
    `/api/auth/callback?code=${code}&state=${target.searchParams.get('state') ?? ''}`,
  );
  expect(back.statusCode, back.body).toBe(302);
}

export const signatureBody = (challengeId: string) => ({
  challengeId,
  localeShown: 'en',
  mark: { kind: 'none', sha256: null },
  client: {
    appVersion: '1.0.0',
    platformClass: 'desktop',
    browserFamily: 'chromium',
    osFamily: 'linux',
    installId: 'install-1',
    deviceTime: new Date().toISOString(),
  },
});

export const CLOUD = {
  schema: 1,
  annotations: [{ page: 1, kind: 'cloud', geometry: { rect: [1000, 2000, 5000, 4000] } }],
};

export const COPY_SHA = 'cd'.repeat(32);

/** What the worker leaves behind once it has made the canonical copy of each uploaded PDF. */
export async function makeCopies(revisionId: string): Promise<void> {
  const { rows } = await run(
    `select id from grt_attachments where record_id = $1 and origin = 'uploaded'`,
    [revisionId],
  );
  for (const { id: attachmentId } of rows as { id: string }[]) {
    await makeCopy(fixture, { revisionId, attachmentId, userId: users.get('engineer') ?? '' });
  }
}

export const count = async (sql: string, values: unknown[]): Promise<number> => {
  const { rows } = await run(sql, values);
  return (rows[0] as { n: number }).n;
};

/** The consultant signs code C on a submittal that waits for them. */
export async function signedReturn(drafted?: Drafted): Promise<string> {
  const { id } = await waitingForConsultant(drafted);
  const open = await openStep('resident', id);
  await signAndDecide('resident', id, open, 'return_record', 'revise_and_resubmit');
  return id;
}

export async function signAndDecide(
  who: Person,
  id: string,
  open: { stepId: string; rowVersion: number },
  intentCode: string,
  outcome: string,
): Promise<void> {
  await stepUp(who);
  const issued = await call(who, 'POST', '/signatures/challenges', {
    body: {
      recordType: 'submittal',
      recordId: id,
      stepId: open.stepId,
      intentCode,
      outcome,
      comment: COMMENT,
      ...(who === 'resident' ? { resubmissionDueOn: DUE } : {}),
    },
    version: (await read(who, id)).rowVersion,
  });
  expect(issued.statusCode, issued.body).toBe(201);
  const { challengeId } = issued.json<SignatureChallengeResponse>();
  const decided = await call(who, 'POST', `/workflow/steps/${open.stepId}/decisions`, {
    body: {
      outcome,
      comment: COMMENT,
      signature: signatureBody(challengeId),
      ...(who === 'resident' ? { resubmissionDueOn: DUE } : {}),
    },
    version: open.rowVersion,
  });
  expect(decided.statusCode, decided.body).toBe(200);
}
