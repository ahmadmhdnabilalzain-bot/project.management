/**
 * A reviewer leaves while their step is open: the company's document controller reassigns it, and
 * whoever holds the role now decides. Real application, real sessions and the submittal module;
 * only the identity provider and the uploaded bytes are stand-ins.
 */
import { randomUUID } from 'node:crypto';
import type { SubmittalDetail } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_SUBMITTAL_CHAIN } from '../../src/modules/document-control/submittals/domain/review-chain.js';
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

const PEOPLE = {
  engineer: { org: IDS.contractor, role: 'site_engineer' },
  checker: { org: IDS.contractor, role: 'contractor_document_controller' },
  resident: { org: IDS.consultant, role: 'resident_engineer' },
  controller: { org: IDS.consultant, role: 'consultant_document_controller' },
} as const;
interface Seat {
  readonly org: string;
  readonly role: string;
}

const BASE = `/api/v1/projects/${IDS.projectA1}`;
const FILE_BYTES = 2048;

let fixture: GrantsFixture;
let app: StartedAuthApp;
const users = new Map<string, string>();
const browsers = new Map<string, Browser>();

const run = (text: string, values: unknown[]) => fixture.postgres.adminPool.query(text, values);

/** A person of a company already on the project, with a sign-in and one role. */
async function seat(name: string, { org, role }: Seat): Promise<void> {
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
    // An engineer's rights reach the disciplines and places named on the seat; none means none.
    `insert into project_member_roles (tenant_id, project_member_id, role_key, abac_conditions)
     values ($1, $2, $3, '{"disciplines": "all", "locations": "all"}')`,
    [IDS.tenantA, memberId, role],
  );
}

beforeAll(async () => {
  fixture = await startGrantsFixture({ poolMax: 4 });
  // Submittals are construction work: the stage gate keeps them closed before the project is there.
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
  for (const [name, who] of Object.entries(PEOPLE)) {
    await join(name, who);
  }
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

async function join(name: string, who: Seat): Promise<void> {
  await seat(name, who);
  const browser = new Browser(app);
  await browser.signIn(name);
  browsers.set(name, browser);
}

function call(
  who: string,
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  options: { body?: object; version?: number; key?: string } = {},
) {
  const browser = browsers.get(who);
  if (browser === undefined) throw new Error(`${who} is not signed in`);
  const headers = {
    'x-pm-csrf': '1',
    origin: ORIGIN,
    // A key is a quoted string (conventions section 4).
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

async function read(who: string, id: string): Promise<SubmittalDetail> {
  const response = await call(who, 'GET', `/submittals/${id}`);
  expect(response.statusCode, response.body).toBe(200);
  return response.json<SubmittalDetail>();
}

/** What an upload and a clean scan leave behind, by the engineer. */
async function uploaded(revisionId: string): Promise<string> {
  const id = randomUUID();
  await run(
    `insert into grt_attachments (id, tenant_id, project_id, record_type, record_id,
       uploaded_org_id, uploaded_by, original_filename, declared_content_type, size_bytes,
       storage_key)
     values ($1, $2, $3, 'submittal_revision', $4, $5, $6, 'a.pdf', 'application/pdf', $7, $8)`,
    [
      id,
      IDS.tenantA,
      IDS.projectA1,
      revisionId,
      IDS.contractor,
      users.get('engineer'),
      FILE_BYTES,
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

const REASON = 'The resident engineer has left the site.';

/** A submittal the contractor has checked, so the consultant's step is open. */
async function atTheConsultant(): Promise<{ id: string; stepId: string; rowVersion: number }> {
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
    await call('engineer', 'PUT', `/submittals/${id}/files/${await uploaded(revisionId)}`, {
      body: { role },
      version: rowVersion,
    });
  }
  const sent = await call('engineer', 'POST', `/submittals/${id}/submit`, {
    version: (await read('engineer', id)).rowVersion,
  });
  expect(sent.statusCode, sent.body).toBe(200);
  await decided('checker', await openStep('checker', id), 200);
  return { id, ...(await openStep('engineer', id)) };
}

async function openStep(who: string, id: string): Promise<{ stepId: string; rowVersion: number }> {
  const open = (await read(who, id)).reviewSteps.find((step) => step.status === 'open');
  if (open === undefined) throw new Error('No open step.');
  return { stepId: open.stepId, rowVersion: open.rowVersion };
}

const decide = (who: string, step: { stepId: string; rowVersion: number }) =>
  call(who, 'POST', `/workflow/steps/${step.stepId}/decisions`, {
    body: { outcome: 'approved' },
    version: step.rowVersion,
  });

async function decided(who: string, step: { stepId: string; rowVersion: number }, status: number) {
  const response = await decide(who, step);
  expect(response.statusCode, response.body).toBe(status);
}

const reassign = (who: string, step: { stepId: string; rowVersion: number }, key?: string) =>
  call(who, 'POST', `/workflow/steps/${step.stepId}/reassign`, {
    body: { reason: REASON },
    version: step.rowVersion,
    ...(key === undefined ? {} : { key }),
  });

const leaves = (name: string) =>
  run(`update project_members set deleted_at = now() where project_id = $1 and user_id = $2`, [
    IDS.projectA1,
    users.get(name),
  ]);

const workItems = async (stepId: string) =>
  (
    await fixture.postgres.adminPool.query<{ userId: string; status: string }>(
      `select owner_user_id as "userId", status from work_item where step_id = $1
        order by created_at, status`,
      [stepId],
    )
  ).rows;

describe('the only reviewer leaves while the consultant step is open', () => {
  it('is reassigned by the consultant, and decided by whoever holds the role now', async () => {
    const step = await atTheConsultant();
    await leaves('resident');
    await join('successor', { org: IDS.consultant, role: 'resident_engineer' });
    await decided('successor', step, 403);

    // Nobody without the right, and not another company's controller.
    expect((await reassign('successor', step)).statusCode).toBe(403);
    expect((await reassign('checker', step)).statusCode).toBe(403);

    const key = randomUUID();
    const done = await reassign('controller', step, key);
    expect(done.statusCode, done.body).toBe(200);
    expect(done.json()).toMatchObject({ status: 'open', rowVersion: step.rowVersion + 1 });
    expect(done.body).not.toContain(users.get('successor'));
    const replayed = await reassign('controller', step, key);
    expect(replayed.headers['idempotent-replayed']).toBe('true');
    expect(replayed.json()).toEqual(done.json());

    expect(await workItems(step.stepId)).toEqual([
      { userId: users.get('resident'), status: 'cancelled' },
      { userId: users.get('successor'), status: 'open' },
    ]);
    const kept = await fixture.postgres.adminPool.query<{ reassignments: unknown }>(
      `select reassignments from grt_workflow_step where id = $1`,
      [step.stepId],
    );
    expect(kept.rows[0]?.reassignments).toEqual([
      {
        at: expect.any(String) as string,
        by: users.get('controller'),
        organisationId: IDS.consultant,
        reason: REASON,
        from: [users.get('resident')],
        to: [users.get('successor')],
      },
    ]);
    await expect(
      run(`update grt_workflow_step set reassignments = '[]' where id = $1`, [step.stepId]),
    ).rejects.toThrow(/append only/);
    const audit = await run(
      `select actor_id from audit_event where action = 'workflow.reassigned'`,
      [],
    );
    expect(audit.rows).toEqual([{ actor_id: users.get('controller') }]);

    await decided('successor', { ...step, rowVersion: step.rowVersion + 1 }, 200);
    expect((await read('engineer', step.id)).state).toBe('approved');
  });

  it('refuses when the role still resolves to the same people', async () => {
    const step = await atTheConsultant();
    const response = await reassign('controller', step);
    expect(response.statusCode, response.body).toBe(422);
    expect(response.json()).toMatchObject({ code: 'ASSIGNEES_UNCHANGED' });
  });
});

describe('a colleague joins while the step is open', () => {
  it('hands the step to both, the one who had it included', async () => {
    const step = await atTheConsultant();
    await join('colleague', { org: IDS.consultant, role: 'resident_engineer' });
    const response = await reassign('controller', step);
    expect(response.statusCode, response.body).toBe(200);
    const open = (await workItems(step.stepId)).filter((item) => item.status === 'open');
    expect(open.map((item) => item.userId).sort()).toEqual(
      [users.get('successor'), users.get('colleague')].sort(),
    );
  });
});

describe('a reassignment racing a decision', () => {
  it('lets exactly one of the two win', async () => {
    const step = await atTheConsultant();
    await join('second', { org: IDS.consultant, role: 'resident_engineer' });
    const both = await Promise.all([decide('successor', step), reassign('controller', step)]);
    expect(both.map((response) => response.statusCode).sort()).toEqual([200, 409]);
  });
});
