/**
 * A step signed through the real session: sign in, ask for a challenge, sign in again, ask once
 * more, decide, and the stored signature verifies. Real application, sessions, decision route and
 * submittal chain. Stand-ins: the identity provider, the uploaded bytes and the record port (the
 * submittals one comes with the canonical copies).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { Inject, Module, type OnModuleInit } from '@nestjs/common';
import type { SignatureChallengeResponse, SubmittalDetail } from '@pm/contracts';
import { canonicalBytes } from '@pm/signature-core';
import { and, desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_SUBMITTAL_CHAIN } from '../src/modules/document-control/submittals/domain/review-chain.js';
import {
  submittalRevisions,
  submittals,
} from '../src/modules/document-control/submittals/submittal.schema.js';
import { TemplateRepository } from '../src/modules/platform/workflow/index.js';
import { verifyStored } from '../src/modules/signatures/domain/verify-stored.js';
import { SignableRecords } from '../src/modules/signatures/services/signable-records.js';
import {
  columnKeyFrom,
  loadStoredSignature,
} from '../src/modules/signatures/signature-verify.repository.js';
import { SigningModule } from '../src/modules/signatures/signing.module.js';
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

/** The submittals' own port is a follow-up: this one signs the revision as it stands. */
@Module({ imports: [SigningModule] })
class SubmittalSigningStandIn implements OnModuleInit {
  constructor(@Inject(SignableRecords) private readonly records: SignableRecords) {}

  onModuleInit(): void {
    this.records.register({
      recordType: 'submittal',
      load: async (tx, request) => {
        const [row] = await tx
          .select({
            ref: submittals.ref,
            projectId: submittalRevisions.projectId,
            rowVersion: submittalRevisions.rowVersion,
            instanceId: submittalRevisions.workflowInstanceId,
            cycle: submittalRevisions.workflowCycle,
          })
          .from(submittalRevisions)
          .innerJoin(submittals, eq(submittals.id, submittalRevisions.submittalId))
          .where(and(eq(submittalRevisions.submittalId, request.recordId)))
          .orderBy(desc(submittalRevisions.revisionNo))
          .limit(1);
        if (row?.ref === null || row === undefined) return undefined;
        const { outcome, commentSha256 } = request;
        return {
          recordType: 'submittal',
          recordId: request.recordId,
          ref: row.ref,
          projectId: row.projectId,
          rowVersion: row.rowVersion,
          snapshot: canonicalBytes({ rowVersion: row.rowVersion, outcome, commentSha256 }),
          snapshotSchemaVersion: 1,
          attachments: [],
          fullyVisible: true,
          context: {
            workflowInstanceId: row.instanceId,
            stepId: request.stepId,
            cycle: row.cycle,
            outcome,
          },
          intents: ['approve_record', 'reject_record'],
        };
      },
    });
  }
}

const PEOPLE = {
  engineer: { org: IDS.contractor, role: 'site_engineer' },
  checker: { org: IDS.contractor, role: 'contractor_document_controller' },
  resident: { org: IDS.consultant, role: 'resident_engineer' },
} as const;
type Person = keyof typeof PEOPLE;

const BASE = `/api/v1/projects/${IDS.projectA1}`;
const COMMENT = 'Add the slip resistance test report and resubmit.';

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
    [SubmittalSigningStandIn],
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

/** A submittal that passed the contractor's check and waits for the consultant. */
async function waitingForConsultant(): Promise<string> {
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
  const sent = await call('engineer', 'POST', `/submittals/${id}/submit`, {
    version: (await read('engineer', id)).rowVersion,
  });
  expect(sent.statusCode, sent.body).toBe(200);
  const open = await openStep('checker', id);
  const checked = await call('checker', 'POST', `/workflow/steps/${open.stepId}/decisions`, {
    body: { outcome: 'approved' },
    version: open.rowVersion,
  });
  expect(checked.statusCode, checked.body).toBe(200);
  return id;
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

const count = async (sql: string, values: unknown[]): Promise<number> => {
  const { rows } = await run(sql, values);
  return (rows[0] as { n: number }).n;
};

describe('a consultant signs a review through the real session', () => {
  it('asks for a fresh sign-in, then signs and decides, and the signature verifies', async () => {
    const id = await waitingForConsultant();
    const open = await openStep('resident', id);
    const { rowVersion } = await read('resident', id);
    const ask = () =>
      call('resident', 'POST', '/signatures/challenges', {
        body: {
          recordType: 'submittal',
          recordId: id,
          stepId: open.stepId,
          intentCode: 'reject_record',
          outcome: 'revise_and_resubmit',
          comment: COMMENT,
        },
        version: rowVersion,
      });

    const early = await ask();
    expect(early.statusCode, early.body).toBe(401);
    expect(early.json()).toMatchObject({ code: 'STEP_UP_REQUIRED', params: { acr: 'pm-mfa' } });

    await stepUp('resident');
    const issued = await ask();
    expect(issued.statusCode, issued.body).toBe(201);
    const challenge = issued.json<SignatureChallengeResponse>();
    expect(challenge).toMatchObject({
      comment: COMMENT,
      outcome: 'revise_and_resubmit',
      signer: { nameEn: 'resident' },
    });

    const key = randomUUID();
    const signature = signatureBody(challenge.challengeId);
    const decide = () =>
      call('resident', 'POST', `/workflow/steps/${open.stepId}/decisions`, {
        body: {
          outcome: 'revise_and_resubmit',
          comment: COMMENT,
          signature,
        },
        version: open.rowVersion,
        key,
      });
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
        attachments: { status: 'ok', value: { blobSha256: {}, currentDocumentVersionIds: [] } },
        anchor: { status: 'ok', value: 'match' },
        rendition: { status: 'ok', value: null },
        verifiedAt: new Date().toISOString(),
      });
    });
    expect(verdict.verdict, JSON.stringify(verdict)).toBe('valid');
  });
});
