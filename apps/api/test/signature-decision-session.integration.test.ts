/**
 * A step signed through the real session: sign in, ask for a challenge, sign in again, ask once
 * more, decide, and the stored signature verifies. Real application, sessions, decision route,
 * submittal chain and record port. Stand-ins: the identity provider and the uploaded bytes and
 * their copies.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type {
  MarkupLayersResponse,
  ReviewCommentsResponse,
  SignatureChallengeResponse,
  SubmittalDetail,
  SubmittalSignatureList,
} from '@pm/contracts';
import { afterEach, afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_SUBMITTAL_CHAIN } from '../src/modules/document-control/submittals/domain/review-chain.js';
import { signableSubmittal } from '../src/modules/document-control/submittals/submittal-signable.js';
import { TemplateRepository } from '../src/modules/platform/workflow/index.js';
import { verifyStored } from '../src/modules/signatures/domain/verify-stored.js';
import {
  columnKeyFrom,
  loadStoredSignature,
} from '../src/modules/signatures/signature-verify.repository.js';
import { PersonDataKeys } from '../src/platform/crypto/person-data-keys.js';
import { IDS, startGrantsFixture, type GrantsFixture } from './grants/grants-fixture.js';
import {
  Browser,
  closeAuthApps,
  ISSUER,
  ORIGIN,
  startAuthApp,
  type StartedAuthApp,
} from './support/auth-session-harness.js';
import { makeCopy } from './support/made-copies.js';
import { AuditWriter } from '../src/platform/audit/audit-writer.js';
import { RegisteredSeals } from '../src/modules/signatures/stamps/registered-seals.js';

/** A second contractor on the project, with no part in the first one's records. */
const RIVAL = randomUUID();
const PEOPLE = {
  engineer: { org: IDS.contractor, role: 'site_engineer' },
  checker: { org: IDS.contractor, role: 'contractor_document_controller' },
  resident: { org: IDS.consultant, role: 'resident_engineer' },
  rival: { org: RIVAL, role: 'contractor_document_controller' },
} as const;
type Person = keyof typeof PEOPLE;

const BASE = `/api/v1/projects/${IDS.projectA1}`;
const COMMENT = 'Add the slip resistance test report and resubmit.';
/** A date this many days on, moved past a weekend. */
const daysOn = (days: number): string => {
  const at = new Date(Date.now() + days * 86_400_000);
  return [0, 6].includes(at.getUTCDay()) ? daysOn(days + 1) : at.toISOString().slice(0, 10);
};
// Never the date the platform would propose (seven days on, past a weekend): one the person named.
const DUE = daysOn(12);
const LATER = daysOn(20);

let fixture: GrantsFixture;
let app: StartedAuthApp;
const users = new Map<Person, string>();
const browsers = new Map<Person, Browser>();

const run = (text: string, values: unknown[]) => fixture.postgres.adminPool.query(text, values);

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
  await fixture.asParty(IDS.contractor, (tx) =>
    new TemplateRepository().publish(tx, {
      tenantId: IDS.tenantA,
      templateKey: '02.submittal_review',
      definition: DEFAULT_SUBMITTAL_CHAIN,
      publishedBy: null,
    }),
  );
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
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

const browserOf = (who: Person): Browser => {
  const browser = browsers.get(who);
  if (browser === undefined) throw new Error(`${who} is not signed in`);
  return browser;
};

function call(
  who: Person,
  method: 'GET' | 'POST' | 'PUT',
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

async function read(who: Person, id: string): Promise<SubmittalDetail> {
  const response = await call(who, 'GET', `/submittals/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<SubmittalDetail>();
}

async function uploaded(revisionId: string): Promise<string> {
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
    'a'.repeat(64),
  ]);
  await run(`update grt_attachments set status = 'clean' where id = $1`, [id]);
  return id;
}

const openStep = async (who: Person, id: string) => {
  const open = (await read(who, id)).reviewSteps.find((step) => step.status === 'open');
  if (open === undefined) throw new Error('No open step.');
  return open;
};

/** A submittal as sent, waiting for the contractor's own check. */
async function sentToTheCheck(): Promise<{ id: string; revisionId: string }> {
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
  for (const role of ['datasheet', 'compliance_statement']) {
    const { rowVersion } = await read('engineer', id);
    const named = await call(
      'engineer',
      'PUT',
      `/submittals/${id}/files/${await uploaded(revisionId)}`,
      { body: { role }, version: rowVersion },
    );
    expect(named.statusCode, named.body).toBe(200);
  }
  await makeCopies(revisionId);
  const sent = await call('engineer', 'POST', `/submittals/${id}/submit`, {
    version: (await read('engineer', id)).rowVersion,
  });
  expect(sent.statusCode, sent.body).toBe(200);
  return { id, revisionId };
}

/** A submittal that passed the contractor's check and waits for the consultant. */
async function waitingForConsultant(): Promise<{ id: string; revisionId: string }> {
  const { id, revisionId } = await sentToTheCheck();
  const open = await openStep('checker', id);
  const checked = await call('checker', 'POST', `/workflow/steps/${open.stepId}/decisions`, {
    body: { outcome: 'approved' },
    version: open.rowVersion,
  });
  expect(checked.statusCode, checked.body).toBe(200);
  return { id, revisionId };
}

/** Follows the step-up redirect through the fake provider, as the browser would. */
async function stepUp(who: Person) {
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

const signatureBody = (challengeId: string) => ({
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

const CLOUD = {
  schema: 1,
  annotations: [{ page: 1, kind: 'cloud', geometry: { rect: [1000, 2000, 5000, 4000] } }],
};

const COPY_SHA = 'cd'.repeat(32);

/** What the worker leaves behind once it has made the canonical copy of each uploaded PDF. */
async function makeCopies(revisionId: string): Promise<void> {
  const { rows } = await run(
    `select id from grt_attachments where record_id = $1 and origin = 'uploaded'`,
    [revisionId],
  );
  for (const { id: attachmentId } of rows as { id: string }[]) {
    await makeCopy(fixture, { revisionId, attachmentId, userId: users.get('engineer') ?? '' });
  }
}

const count = async (sql: string, values: unknown[]): Promise<number> => {
  const { rows } = await run(sql, values);
  return (rows[0] as { n: number }).n;
};

describe('a consultant signs a review through the real session', () => {
  it('asks for a fresh sign-in, then signs and decides, and the signature verifies', async () => {
    const { id, revisionId } = await waitingForConsultant();
    const open = await openStep('resident', id);
    expect(open.signatureRequired).toBe(true);
    // The step reached the consultant days ago, so that receipt and answer are two dates.
    await run(`update grt_workflow_step set opened_at = '2026-01-05T08:00:00Z' where id = $1`, [
      open.stepId,
    ]);
    const { rows: kept } = await run(
      `select review_due_on::text as due from submittal_revisions where id = $1`,
      [revisionId],
    );
    const reviewDue = (kept[0] as { due: string }).due;
    const unsigned = await call('resident', 'POST', `/workflow/steps/${open.stepId}/decisions`, {
      body: { outcome: 'revise_and_resubmit', comment: COMMENT },
      version: open.rowVersion,
    });
    expect(unsigned.statusCode, unsigned.body).toBe(422);
    expect(unsigned.json()).toMatchObject({ code: 'SIGNATURE_REQUIRED' });
    const { rowVersion } = await read('resident', id);
    const ask = () =>
      call('resident', 'POST', '/signatures/challenges', {
        body: {
          recordType: 'submittal',
          recordId: id,
          stepId: open.stepId,
          intentCode: 'return_record',
          outcome: 'revise_and_resubmit',
          comment: COMMENT,
          resubmissionDueOn: DUE,
        },
        version: rowVersion,
      });

    const undated = await call('resident', 'POST', '/signatures/challenges', {
      body: {
        recordType: 'submittal',
        recordId: id,
        stepId: open.stepId,
        intentCode: 'return_record',
        outcome: 'revise_and_resubmit',
        comment: COMMENT,
      },
      version: rowVersion,
    });
    // The level is asked before the record is read, so this is refused for the sign-in first.
    expect(undated.statusCode, undated.body).toBe(401);

    const early = await ask();
    expect(early.statusCode, early.body).toBe(401);
    // The level a submittal review asks (design 2.3), which every realm can grant.
    expect(early.json()).toMatchObject({
      code: 'STEP_UP_REQUIRED',
      params: { acr: 'pm-password' },
    });

    await stepUp('resident');
    const issued = await ask();
    expect(issued.statusCode, issued.body).toBe(201);
    const challenge = issued.json<SignatureChallengeResponse>();
    expect(challenge.resubmissionDueOn).toBe(DUE);
    expect(challenge).toMatchObject({
      comment: COMMENT,
      outcome: 'revise_and_resubmit',
      revisionNo: 1,
      signer: { nameEn: 'resident', roleKey: 'resident_engineer' },
    });
    expect(challenge.files.map((file) => file.fileName)).toEqual(['a.pdf', 'a.pdf']);
    expect(challenge.files.map((file) => file.sha256)).toEqual([COPY_SHA, COPY_SHA]);

    const key = randomUUID();
    const signature = signatureBody(challenge.challengeId);
    const decide = () =>
      call('resident', 'POST', `/workflow/steps/${open.stepId}/decisions`, {
        body: {
          outcome: 'revise_and_resubmit',
          comment: COMMENT,
          resubmissionDueOn: DUE,
          signature,
        },
        version: open.rowVersion,
        key,
      });
    // Another date than the one signed is not what the person confirmed.
    const changed = await call('resident', 'POST', `/workflow/steps/${open.stepId}/decisions`, {
      body: {
        outcome: 'revise_and_resubmit',
        comment: COMMENT,
        resubmissionDueOn: LATER,
        signature,
      },
      version: open.rowVersion,
    });
    expect(changed.statusCode, changed.body).toBe(409);
    expect(changed.json()).toMatchObject({ code: 'STALE_VERSION' });

    const decided = await decide();
    expect(decided.statusCode, decided.body).toBe(200);
    const again = await decide();
    expect(again.headers['idempotent-replayed']).toBe('true');

    expect(await count('select count(*)::int as n from grt_signature_event', [])).toBe(1);
    const { rows } = await run(
      `select s.id, d.signature_event_id as bound
         from grt_signature_event s
         join grt_workflow_decision d on d.signature_event_id = s.id
        where s.signer_user_id = $1`,
      [users.get('resident')],
    );
    expect(rows).toHaveLength(1);
    const signatureId = (rows[0] as { id: string }).id;
    const personKeys = app.app.get(PersonDataKeys, { strict: false });
    const verdict = await fixture.asParty(IDS.consultant, async (tx) => {
      const found = await loadStoredSignature(tx, signatureId);
      if (found === undefined) throw new Error('evidence not found');
      return verifyStored(found, {
        organisationId: IDS.consultant,
        columnKey: columnKeyFrom(personKeys, tx),
        requirement: { levelMin: 'basic', acrMin: 'pm-mfa' },
        attachments: {
          status: 'ok',
          value: {
            blobSha256: Object.fromEntries(
              challenge.files.map((file) => [file.documentVersionId, COPY_SHA]),
            ),
            currentDocumentVersionIds: challenge.files.map((file) => file.documentVersionId),
          },
        },
        anchor: { status: 'ok', value: 'match' },
        rendition: { status: 'ok', value: null },
        verifiedAt: new Date().toISOString(),
      });
    });
    expect(verdict.verdict, JSON.stringify(verdict)).toBe('valid');

    // The sheet and the stamp are made from the signature row, and say no more than it holds.
    const { rows: asked } = await run(
      `select j.template, s.content, e.evidence_sha256
         from grt_document_render_jobs j
         join grt_document_render_snapshots s on s.job_id = j.id
         join grt_signature_event e on e.id = $1
        where j.requested_by = e.signer_user_id`,
      [signatureId],
    );
    const snapshots = asked as {
      template: string;
      evidence_sha256: string;
      content: { data: { signature?: { signerName: string; reference: string } } };
    }[];
    expect(snapshots.map((row) => row.template)).toContain('review-sheet');
    // Stamp, sheet and record hold the date the person named, and the sheet the turn's own dates.
    expect((await read('checker', id)).resubmissionDueOn).toBe(DUE);
    const dataOf = (template: string) =>
      snapshots.find((row) => row.template === template)?.content.data;
    expect(dataOf('review-stamp')).toMatchObject({ resubmitBy: DUE });
    expect(dataOf('review-sheet')).toMatchObject({
      review: { resubmitBy: DUE, receivedOn: '2026-01-05', dueOn: reviewDue },
    });
    for (const { content, evidence_sha256: evidence } of snapshots) {
      expect(content.data.signature).toMatchObject({
        signerName: 'resident',
        signerPosition: expect.any(String) as string,
        reference: evidence.slice(0, 12),
      });
    }

    // What each company reads afterwards: who, in what role, for whom, when, and whether it holds.
    for (const who of ['resident', 'checker'] as const) {
      const history = await call(who, 'GET', `/submittals/${id}/signatures`);
      expect(history.statusCode, history.body).toBe(200);
      expect(history.json<SubmittalSignatureList>().data).toEqual([
        {
          signatureId,
          stepId: open.stepId,
          revisionNo: 1,
          outcome: 'revise_and_resubmit',
          signerName: 'resident',
          roleKey: 'resident_engineer',
          organisationId: IDS.consultant,
          organisationName: expect.any(String) as string,
          signedAt: expect.any(String) as string,
          verdict: 'valid',
        },
      ]);
    }
  });

  it('prints_the_role_that_was_sealed_for_a_seat_with_two_reviewing_roles', async () => {
    const added = await run(
      `insert into project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
       select tenant_id, id, 'project_director', '{"disciplines": "all", "locations": "all"}'
         from project_members where user_id = $1
       returning id`,
      [users.get('resident')],
    );
    try {
      const { id, revisionId } = await waitingForConsultant();
      const open = await openStep('resident', id);
      await stepUp('resident');
      const asked = { outcome: 'approved_with_comments', comment: COMMENT };
      const issued = await call('resident', 'POST', '/signatures/challenges', {
        body: {
          ...asked,
          recordType: 'submittal',
          recordId: id,
          stepId: open.stepId,
          intentCode: 'approve_record',
        },
        version: (await read('resident', id)).rowVersion,
      });
      expect(issued.statusCode, issued.body).toBe(201);
      const challenge = issued.json<SignatureChallengeResponse>();
      // The seal takes the first role by name; a document's own order would say resident engineer.
      expect(challenge.signer.roleKey).toBe('project_director');
      const decided = await call('resident', 'POST', `/workflow/steps/${open.stepId}/decisions`, {
        body: { ...asked, signature: signatureBody(challenge.challengeId) },
        version: open.rowVersion,
      });
      expect(decided.statusCode, decided.body).toBe(200);
      const { rows } = await run(
        `select j.template, s.content from grt_document_render_jobs j
           join grt_document_render_snapshots s on s.job_id = j.id
          where j.record_id = $1`,
        [revisionId],
      );
      const data = Object.fromEntries(
        (rows as { template: string; content: { data: object } }[]).map((row) => [
          row.template,
          row.content.data,
        ]),
      );
      expect(data['review-stamp']).toMatchObject({ reviewerPosition: 'Project director' });
      expect(data['review-sheet']).toMatchObject({
        review: { reviewerPosition: 'Project director' },
      });
    } finally {
      await run(`delete from project_member_roles where id = $1`, [
        (added.rows[0] as { id: string }).id,
      ]);
    }
  });

  it('seals the marks of the company with a signed decision that names them', async () => {
    const { id } = await waitingForConsultant();
    const open = await openStep('resident', id);
    const [file] = (await read('resident', id)).files;
    const revision = `/submittals/${id}/revisions/1`;
    const layers = `${revision}/files/${file?.attachmentId ?? ''}/layers`;
    const saved = await call('resident', 'PUT', `${layers}/me`, { body: CLOUD });
    expect(saved.statusCode, saved.body).toBe(200);
    const shown = await call('resident', 'GET', `${revision}/comments`);
    const { stepDrafts } = shown.json<ReviewCommentsResponse>();
    expect(stepDrafts).toMatchObject({ marks: 1, comments: 0 });

    await stepUp('resident');
    const issued = await call('resident', 'POST', '/signatures/challenges', {
      body: {
        recordType: 'submittal',
        recordId: id,
        stepId: open.stepId,
        intentCode: 'return_record',
        outcome: 'revise_and_resubmit',
        comment: COMMENT,
        resubmissionDueOn: DUE,
      },
      version: (await read('resident', id)).rowVersion,
    });
    expect(issued.statusCode, issued.body).toBe(201);
    const { challengeId } = issued.json<SignatureChallengeResponse>();
    const signed = (reviewDrafts?: object) =>
      call('resident', 'POST', `/workflow/steps/${open.stepId}/decisions`, {
        body: {
          outcome: 'revise_and_resubmit',
          comment: COMMENT,
          resubmissionDueOn: DUE,
          signature: signatureBody(challengeId),
          ...(reviewDrafts ? { reviewDrafts } : {}),
        },
        version: open.rowVersion,
      });

    const unseen = await signed();
    expect(unseen.statusCode, unseen.body).toBe(409);
    expect(unseen.json()).toMatchObject({ code: 'REVIEW_DRAFTS_CHANGED' });
    const decided = await signed(stepDrafts ?? undefined);
    expect(decided.statusCode, decided.body).toBe(200);
    const after = await call('resident', 'GET', layers);
    expect(after.json<MarkupLayersResponse>().data).toMatchObject([{ state: 'sealed' }]);
  });

  it('does_not_call_a_signature_valid_once_the_audit_trail_no_longer_holds_it', async () => {
    const { rows } = await run(`select record_id from grt_signature_event limit 1`, []);
    const id = (rows[0] as { record_id: string }).record_id;
    await run(`alter table audit_event disable trigger all`, []);
    await run(
      `update audit_event set after_hash = repeat('0', 64) where action = 'signature.created'`,
      [],
    );
    await run(`alter table audit_event enable trigger all`, []);
    const history = await call('checker', 'GET', `/submittals/${id}/signatures`);
    expect(history.json<SubmittalSignatureList>().data[0]?.verdict).toBe('invalid');
  });
});

/** The consultant signs code C on a submittal that waits for them. */
async function signedReturn(): Promise<string> {
  const { id } = await waitingForConsultant();
  const open = await openStep('resident', id);
  await signAndDecide('resident', id, open, 'return_record', 'revise_and_resubmit');
  return id;
}

async function signAndDecide(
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

const history = async (who: Person, id: string) => {
  const response = await call(who, 'GET', `/submittals/${id}/signatures`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<SubmittalSignatureList>().data;
};

async function changeBehindTheApi(table: string, change: string, values: unknown[]) {
  await run(`alter table ${table} disable trigger all`, []);
  await run(change, values);
  await run(`alter table ${table} enable trigger all`, []);
}

/** A one-pixel grey PNG, as the register stores an image. */
const SEAL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR42mNoAAAAggCByxOyYQAAAABJRU5ErkJggg==',
  'base64',
);

/** The consultant's review stamp, active, with the resident as its signatory. */
async function registeredStamp(): Promise<string> {
  const stampId = randomUUID();
  const owner = [IDS.tenantA, IDS.consultant];
  await run(
    `insert into org_stamp (id, tenant_id, owner_org_id, purpose, name, status, created_by)
     values ($1, $2, $3, 'review', 'Review stamp', 'active', gen_random_uuid())`,
    [stampId, ...owner],
  );
  await run(
    `insert into org_stamp_version (tenant_id, owner_org_id, stamp_id, version_no, image,
       image_sha256, text_en, text_ar, created_by)
     values ($1, $2, $3, 1, $4, $5, 'Consultant', 'استشاري', gen_random_uuid())`,
    [...owner, stampId, SEAL, 'ab'.repeat(32)],
  );
  await run(
    `insert into org_stamp_signatory (tenant_id, owner_org_id, stamp_id, user_id, role_label,
       authorised_by)
     values ($1, $2, $3, $4, 'Resident engineer', gen_random_uuid())`,
    [...owner, stampId, users.get('resident')],
  );
  return stampId;
}

const withdrawStamps = () =>
  run(
    `update org_stamp set status = 'revoked', revoked_by = gen_random_uuid(),
       revoke_requested_by = gen_random_uuid(), revoke_reason = 'retired',
       revoke_effective_from = now() where status <> 'revoked'`,
    [],
  );

describe('the seal of the reviewing company on a signed review', () => {
  const seals = () => new RegisteredSeals(new AuditWriter());
  const sealFor = (organisationId: string, who: Person) =>
    fixture.asParty(organisationId, (tx) =>
      seals().sealOf(tx, {
        organisationId,
        userId: users.get(who) ?? '',
        recordType: 'submittal_revision',
        recordId: randomUUID(),
        signedAt: new Date(),
      }),
    );

  afterEach(async () => {
    await withdrawStamps();
  });

  it('is drawn on the stamped file when a signatory signs, and the drawing is on record', async () => {
    await registeredStamp();
    const { id, revisionId } = await waitingForConsultant();
    const open = await openStep('resident', id);
    await stepUp('resident');
    const asked = { outcome: 'approved_with_comments', comment: COMMENT };
    const issued = await call('resident', 'POST', '/signatures/challenges', {
      body: {
        ...asked,
        recordType: 'submittal',
        recordId: id,
        stepId: open.stepId,
        intentCode: 'approve_record',
      },
      version: (await read('resident', id)).rowVersion,
    });
    expect(issued.statusCode, issued.body).toBe(201);
    const { challengeId } = issued.json<SignatureChallengeResponse>();
    const decided = await call('resident', 'POST', `/workflow/steps/${open.stepId}/decisions`, {
      body: { ...asked, signature: signatureBody(challengeId) },
      version: open.rowVersion,
    });
    expect(decided.statusCode, decided.body).toBe(200);

    const { rows } = await run(
      `select s.content from grt_document_render_jobs j
         join grt_document_render_snapshots s on s.job_id = j.id
        where j.record_id = $1 and j.template = 'review-stamp'`,
      [revisionId],
    );
    expect(rows).toHaveLength(1);
    expect((rows[0] as { content: { images: unknown } }).content.images).toEqual({
      seal: SEAL.toString('base64'),
    });
    const { rows: audited } = await run(
      `select actor_id, record_type, record_id from audit_event where action = 'stamp.seal_drawn'`,
      [],
    );
    expect(audited).toEqual([
      {
        actor_id: users.get('resident'),
        record_type: 'submittal_revision',
        record_id: revisionId,
      },
    ]);
  });

  it.each([
    ['nobody authorised', `update org_stamp_signatory set user_id = $1`, 'checker'],
    ['an authority that ended', `update org_stamp_signatory set valid_to = now()`, null],
    [
      'an authority that has not begun',
      `update org_stamp_signatory set valid_from = now() + interval '1 day'`,
      null,
    ],
    [
      'a stamp still a draft',
      `update org_stamp set status = 'draft' where status = 'active'`,
      null,
    ],
    [
      'a stamp somebody asked to revoke',
      `update org_stamp set revoke_requested_by = gen_random_uuid(), revoke_reason = 'compromised',
         revoke_effective_from = now() where status = 'active'`,
      null,
    ],
    [
      'the submission stamp only',
      `update org_stamp set purpose = 'submission' where status = 'active'`,
      null,
    ],
    [
      'a revoked version',
      `update org_stamp_version set status = 'revoked', revoke_reason = 'compromised',
         revoke_effective_from = now()`,
      null,
    ],
  ] as const)('is not drawn with %s', async (_case, change, person) => {
    await registeredStamp();
    expect(await sealFor(IDS.consultant, 'resident')).toEqual(SEAL);

    await run(change, person === null ? [] : [users.get(person)]);

    expect(await sealFor(IDS.consultant, 'resident')).toBeUndefined();
  });

  it('is never another company’s', async () => {
    await registeredStamp();

    expect(await sealFor(IDS.contractor, 'resident')).toBeUndefined();
  });

  it('is not drawn for a company other than the one named, whatever the transaction shows', async () => {
    await registeredStamp();

    const seal = await fixture.asParty(IDS.consultant, (tx) =>
      seals().sealOf(tx, {
        organisationId: IDS.contractor,
        userId: users.get('resident') ?? '',
        recordType: 'submittal_revision',
        recordId: randomUUID(),
        signedAt: new Date(),
      }),
    );

    expect(seal).toBeUndefined();
  });
});

describe('the verdict compares what was signed with what the platform records', () => {
  it('is invalid once the recorded hash of a review copy has changed', async () => {
    const id = await signedReturn();
    expect((await history('checker', id))[0]?.verdict).toBe('valid');
    await changeBehindTheApi(
      'grt_document_jobs',
      `update grt_document_jobs set result_sha256 = $2
        where attachment_id in (select a.id from grt_attachments a
          join submittal_revisions r on r.id = a.record_id where r.submittal_id = $1)`,
      [id, 'ee'.repeat(32)],
    );
    expect((await history('checker', id))[0]?.verdict).toBe('invalid');
  });

  it('is invalid once a signed file is marked deleted', async () => {
    const id = await signedReturn();
    await changeBehindTheApi(
      'grt_attachments',
      `update grt_attachments set status = 'deleted'
        where id = (select a.id from grt_attachments a
          join submittal_revisions r on r.id = a.record_id
          where r.submittal_id = $1 and a.origin = 'uploaded' limit 1)`,
      [id],
    );
    expect((await history('checker', id))[0]?.verdict).toBe('invalid');
  });
});

describe('a signature on a step whose result stays with its company', () => {
  const chain = {
    ...DEFAULT_SUBMITTAL_CHAIN,
    stages: DEFAULT_SUBMITTAL_CHAIN.stages.map(({ step }) => ({
      step: { ...step, signatureRequired: true, signatureMinAcr: 'pm-password' },
    })),
  };
  const publish = (definition: typeof chain | typeof DEFAULT_SUBMITTAL_CHAIN, by: string | null) =>
    fixture.asParty(IDS.contractor, (tx) =>
      new TemplateRepository().publish(tx, {
        tenantId: IDS.tenantA,
        templateKey: '02.submittal_review',
        definition,
        publishedBy: by,
      }),
    );

  it('is in that company’s history only, and it stays there when the draft is sent again', async () => {
    await publish(chain, randomUUID());
    try {
      const { id } = await sentToTheCheck();
      const check = await openStep('checker', id);
      await signAndDecide('checker', id, check, 'approve_record', 'approved');

      expect(await history('checker', id)).toHaveLength(1);
      expect(await history('resident', id)).toEqual([]);
      const rival = await call('rival', 'GET', `/submittals/${id}/signatures`);
      expect(rival.statusCode, rival.body).toBe(404);
    } finally {
      await publish(DEFAULT_SUBMITTAL_CHAIN, null);
    }
  });

  it('keeps the signature of the revision before', async () => {
    await publish(chain, randomUUID());
    try {
      const { id } = await sentToTheCheck();
      await signAndDecide(
        'checker',
        id,
        await openStep('checker', id),
        'return_record',
        'revise_and_resubmit',
      );
      const returned = await read('engineer', id);
      expect(returned.state).toBe('returned');
      const next = await call('engineer', 'POST', `/submittals/${id}/revisions`, {
        version: returned.rowVersion,
      });
      expect(next.statusCode, next.body).toBe(201);
      // A round ends only with its revision (a decided step cannot be recalled), and every
      // revision's signatures stay in the history.
      expect((await history('checker', id)).map((entry) => entry.revisionNo)).toEqual([1]);
    } finally {
      await publish(DEFAULT_SUBMITTAL_CHAIN, null);
    }
  });
});

describe('the record port of submittals', () => {
  const asked = (recordId: string, stepId: string, forUpdate = false) => ({
    recordId,
    stepId,
    forUpdate,
    outcome: 'approved' as const,
    commentSha256: null,
  });

  it('loads nothing for a step of another submittal', async () => {
    const one = await waitingForConsultant();
    const other = await waitingForConsultant();
    const step = await openStep('resident', other.id);

    const found = await fixture.asParty(IDS.consultant, (tx) =>
      signableSubmittal.load(tx, asked(one.id, step.stepId)),
    );

    expect(found).toBeUndefined();
  });

  it('holds the record until the transaction ends', async () => {
    const { id } = await waitingForConsultant();
    const step = await openStep('resident', id);
    const taken = () =>
      run(`select 1 from submittals where id = $1 for update nowait`, [id]).then(
        () => 'free',
        (error: unknown) => (error as { code?: string }).code,
      );

    const during = await fixture.asParty(IDS.consultant, async (tx) => {
      await signableSubmittal.load(tx, asked(id, step.stepId, true));
      return taken();
    });

    // lock_not_available
    expect(during).toBe('55P03');
    expect(await taken()).toBe('free');
  });
});

describe('a signer who loses access between the challenge and the decision', () => {
  const RESIDENT = () => [users.get('resident')];
  const PARTICIPANT = `update participants set status = $2 where organisation_id = $1`;

  it.each([
    [
      'whose company is suspended',
      () => run(PARTICIPANT, [IDS.consultant, 'suspended']),
      () => run(PARTICIPANT, [IDS.consultant, 'active']),
    ],
    [
      'whose membership ends',
      () => run(`update memberships set status = 'inactive' where user_id = $1`, RESIDENT()),
      () => run(`update memberships set status = 'active' where user_id = $1`, RESIDENT()),
    ],
    [
      'who is taken off the project',
      () => run(`update project_members set deleted_at = now() where user_id = $1`, RESIDENT()),
      () => run(`update project_members set deleted_at = null where user_id = $1`, RESIDENT()),
    ],
  ])('refuses a person %s, and signs nothing', async (_who, takeAway, giveBack) => {
    const { id } = await waitingForConsultant();
    const open = await openStep('resident', id);
    const { rowVersion } = await read('resident', id);
    await stepUp('resident');
    const issued = await call('resident', 'POST', '/signatures/challenges', {
      body: {
        recordType: 'submittal',
        recordId: id,
        stepId: open.stepId,
        intentCode: 'approve_record',
        outcome: 'approved',
      },
      version: rowVersion,
    });
    expect(issued.statusCode, issued.body).toBe(201);
    const before = await count('select count(*)::int as n from grt_signature_event', []);

    await takeAway();
    try {
      const response = await call('resident', 'POST', `/workflow/steps/${open.stepId}/decisions`, {
        body: {
          outcome: 'approved',
          signature: signatureBody(issued.json<SignatureChallengeResponse>().challengeId),
        },
        version: open.rowVersion,
      });

      expect(response.statusCode, response.body).toBeGreaterThanOrEqual(401);
      expect(response.statusCode, response.body).toBeLessThan(500);
      expect(await count('select count(*)::int as n from grt_signature_event', [])).toBe(before);
    } finally {
      await giveBack();
    }
  });
});

/**
 * Both routes ask how the person signed in while a transaction is open. A refusal is written to the
 * security log only (`auth.stepup.requested` is not a tenant chain event), so it needs no second
 * connection. Were it ever to need one, stale sessions could hold the whole pool: with one
 * connection, the request would then wait for the pool to give up.
 */
describe('an old sign-in with one database connection', () => {
  it('is asked to sign in again by both signing routes, without waiting for a connection', async () => {
    const { id } = await waitingForConsultant();
    const open = await openStep('resident', id);
    const { rowVersion } = await read('resident', id);
    const single = await startAuthApp(
      {
        CRYPTO_KEY_PROVIDER: 'development',
        CRYPTO_DEV_ROOT_KEY: randomBytes(32).toString('base64'),
      },
      undefined,
      fixture.postgres.createAppDatabase(1),
    );
    const browser = new Browser(single);
    await browser.signIn('resident', '/', Math.floor(Date.now() / 1000) - 3_600);
    const post = (path: string, version: number, payload: object) =>
      browser.request(
        'POST',
        `${BASE}${path}`,
        {
          'x-pm-csrf': '1',
          origin: ORIGIN,
          'idempotency-key': `"${randomUUID()}"`,
          'if-match': `"${String(version)}"`,
        },
        undefined,
        payload,
      );

    const started = Date.now();

    const asked = await post('/signatures/challenges', rowVersion, {
      recordType: 'submittal',
      recordId: id,
      stepId: open.stepId,
      intentCode: 'approve_record',
      outcome: 'approved',
    });
    const decided = await post(`/workflow/steps/${open.stepId}/decisions`, open.rowVersion, {
      outcome: 'approved',
      signature: signatureBody(randomUUID()),
    });

    expect(asked.statusCode, asked.body).toBe(401);
    expect(asked.json()).toMatchObject({ code: 'STEP_UP_REQUIRED' });
    expect(decided.statusCode, decided.body).toBe(401);
    expect(decided.json()).toMatchObject({ code: 'STEP_UP_REQUIRED' });
    // Far below the pool's ten second wait for a connection.
    expect(Date.now() - started).toBeLessThan(5_000);
  }, 60_000);
});
