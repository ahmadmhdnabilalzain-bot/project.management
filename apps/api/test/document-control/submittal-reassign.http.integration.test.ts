/**
 * A reviewer leaves while their step is open: the company's document controller reassigns it, and
 * whoever holds the role now decides. Real application, real sessions and the submittal module;
 * only the identity provider and the uploaded bytes are stand-ins.
 */
import { randomUUID } from 'node:crypto';
import type { SubmittalDetail } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SUBMITTAL_CHAIN_WITHOUT_SIGNATURE } from '../../src/modules/document-control/submittals/domain/review-chain.js';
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

const BASE = `/api/v1/projects/${IDS.projectA1}`;
/** A second contractor on the project: no company of the step and not the submitter. */
const RIVAL = 'c6c6c6c6-c6c6-4c6c-8c6c-c6c6c6c6c6c6';
const FILE_BYTES = 2048;

const PEOPLE = {
  engineer: { org: IDS.contractor, role: 'site_engineer' },
  checker: { org: IDS.contractor, role: 'contractor_document_controller' },
  resident: { org: IDS.consultant, role: 'resident_engineer' },
  controller: { org: IDS.consultant, role: 'consultant_document_controller' },
  inspector: { org: IDS.consultant, role: 'inspector' },
  manager: { org: IDS.contractor, role: 'project_manager' },
  rival: { org: RIVAL, role: 'project_manager' },
  admin: { org: IDS.client, role: 'developer_representative' },
} as const;
interface Seat {
  readonly org: string;
  readonly role: string;
}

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
      // The tenant's own chain without a signature: signing has its own story
      // (`signature-decision-session`).
      definition: SUBMITTAL_CHAIN_WITHOUT_SIGNATURE,
      publishedBy: randomUUID(),
    }),
  );
  await run(
    `insert into organisations (id, tenant_id, legal_name_en, party_types)
     values ($1, $2, 'Rival', '{main_contractor}')`,
    [RIVAL, IDS.tenantA],
  );
  await run(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, status, access_mode)
     values ($1, $2, $3, 'main_contractor', 'active', 'user')`,
    [IDS.tenantA, IDS.projectA1, RIVAL],
  );
  await hosts(IDS.client);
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
  await makeCopy(fixture, { attachmentId: id, revisionId, userId: users.get('engineer') ?? '' });
  return id;
}

const REASON = 'The resident engineer has left the site.';

/**
 * Which company hosts. The database never moves the mark once set, so the test moves it as a
 * superuser with triggers off.
 */
const hosts = async (organisationId: string) => {
  const client = await fixture.postgres.adminPool.connect();
  try {
    await client.query(`set session_replication_role = replica`);
    await client.query(`update organisations set tenant_owned = false where tenant_id = $1`, [
      IDS.tenantA,
    ]);
    await client.query(`update organisations set tenant_owned = true where id = $1`, [
      organisationId,
    ]);
  } finally {
    await client.query(`set session_replication_role = origin`);
    client.release();
  }
};

const makeAdmin = (name: string) =>
  run(
    `insert into organisation_member_roles (tenant_id, membership_id, role_key)
     select tenant_id, id, 'tenant_admin' from memberships where user_id = $1
     on conflict do nothing`,
    [users.get(name)],
  );

/** A company that holds the record beside the chain, so that only the reassign rule stops it. */
const shows = (organisationId: string, submittalId: string) =>
  run(
    `insert into record_party_grant
       (tenant_id, project_id, record_type, record_id, org_id, grant_role, granted_by_org_id)
     select tenant_id, project_id, record_type, record_id, $1, 'reviewer', org_id
       from record_party_grant
      where grant_role = 'originator'
        and record_id in (select $2::uuid union
                          select id from submittal_revisions where submittal_id = $2)
     on conflict (tenant_id, project_id, record_type, record_id, org_id)
       do update set grant_role = 'reviewer'`,
    [organisationId, submittalId],
  );

/** As `pm_grants.hand_over_records` does it, which alone may change these columns. */
async function handedTo(organisationId: string, submittalId: string): Promise<void> {
  const client = await fixture.postgres.adminPool.connect();
  try {
    await client.query(`set session_replication_role = replica`);
    for (const [table, column] of [
      ['submittals', 'id'],
      ['submittal_revisions', 'submittal_id'],
    ]) {
      await client.query(`update ${table} set owner_org_id = $1 where ${column} = $2`, [
        organisationId,
        submittalId,
      ]);
    }
    await client.query(
      `insert into record_party_grant
         (tenant_id, project_id, record_type, record_id, org_id, grant_role, granted_by_org_id)
       select tenant_id, project_id, record_type, record_id, $1, 'originator', org_id
         from record_party_grant
        where grant_role = 'originator'
          and record_id in (select $2::uuid union
                            select id from submittal_revisions where submittal_id = $2)
       on conflict (tenant_id, project_id, record_type, record_id, org_id)
         do update set grant_role = 'originator'`,
      [organisationId, submittalId],
    );
  } finally {
    await client.query(`set session_replication_role = origin`);
    client.release();
  }
}

const toldAnew = async (stepId: string): Promise<unknown[]> =>
  (
    await fixture.postgres.adminPool.query<{ added: unknown }>(
      `select payload->'new_user_ids' as added from outbox_event
        where event_type = 'workflow.step_opened.v1' and payload->>'step_id' = $1
        order by occurred_at, id`,
      [stepId],
    )
  ).rows.map((row) => row.added);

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
    expect((await reassign('inspector', step)).statusCode).toBe(403);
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

describe('who may reassign a step', () => {
  it('is never the company whose record is under review, nor a third one', async () => {
    const step = await atTheConsultant();
    await join('newcomer', { org: IDS.consultant, role: 'resident_engineer' });
    await shows(RIVAL, step.id);
    for (const who of ['manager', 'rival']) {
      const response = await reassign(who, step);
      expect(response.statusCode, `${who}: ${response.body}`).toBe(403);
    }
  });

  it.each(['resident_engineer', 'lead_consultant_design_manager'])(
    'is the lead of the reviewing company (%s), on its own steps alone',
    async (role) => {
      const step = await atTheConsultant();
      await join(`lead-${role}`, { org: IDS.consultant, role });
      await join(`joins-${role}`, { org: IDS.consultant, role: 'resident_engineer' });
      const response = await reassign(`lead-${role}`, step);
      expect(response.statusCode, response.body).toBe(200);
      expect(await toldAnew(step.stepId)).toContainEqual(
        expect.arrayContaining([users.get(`joins-${role}`)]),
      );
    },
  );
});

describe("the host's administrator", () => {
  it('is refused, and changes nothing, where its company only reads the record', async () => {
    await makeAdmin('admin');
    const step = await atTheConsultant();
    await join('later', { org: IDS.consultant, role: 'resident_engineer' });
    // The developer is given every submittal that reaches the consultant, to read.
    const held = await fixture.postgres.adminPool.query<{ grant_role: string }>(
      `select g.grant_role from record_party_grant g
         join grt_workflow_step s on s.record_id = g.record_id
        where s.id = $1 and g.org_id = $2`,
      [step.stepId, IDS.client],
    );
    expect(held.rows).toEqual([{ grant_role: 'copy' }]);

    const response = await reassign('admin', step);

    expect(response.statusCode, response.body).toBe(403);
    expect((await toldAnew(step.stepId)).flat()).not.toContain(users.get('later'));
  });

  it('restarts a step of another company and hears the same whatever happened', async () => {
    await makeAdmin('admin');
    const step = await atTheConsultant();
    await shows(IDS.client, step.id);
    await join('late', { org: IDS.consultant, role: 'resident_engineer' });

    const changed = await reassign('admin', step);
    expect(changed.statusCode, changed.body).toBe(200);
    const events = await toldAnew(step.stepId);
    expect(events.at(-1)).toEqual([users.get('late')]);
    const unchanged = await reassign('admin', { ...step, rowVersion: step.rowVersion + 1 });
    expect(unchanged.statusCode, unchanged.body).toBe(200);
    expect(unchanged.json()).toEqual({
      ...changed.json<object>(),
      rowVersion: step.rowVersion + 2,
    });
    expect(await toldAnew(step.stepId)).toHaveLength(events.length);
  });

  it('may not when the host holds the record now, whoever submitted it', async () => {
    await makeAdmin('admin');
    const step = await atTheConsultant();
    // What a hand-over to the host leaves: the record is the host's, the cycle names who sent it.
    await handedTo(IDS.client, step.id);
    await join('sinceHandOver', { org: IDS.consultant, role: 'resident_engineer' });

    const response = await reassign('admin', step);

    expect(response.statusCode, response.body).toBe(403);
    expect((await toldAnew(step.stepId)).flat()).not.toContain(users.get('sinceHandOver'));
  });

  it('may not when the host submitted the record', async () => {
    const step = await atTheConsultant();
    await hosts(IDS.contractor);
    await makeAdmin('manager');
    try {
      expect((await reassign('manager', step)).statusCode).toBe(403);
    } finally {
      await hosts(IDS.client);
    }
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
