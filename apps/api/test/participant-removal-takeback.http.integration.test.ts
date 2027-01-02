/**
 * A lead consultant that hosts removes a contractor whose submittal is still in the contractor's
 * own check: real application, real sessions and the submittal module together.
 */
import { randomUUID } from 'node:crypto';
import type { SubmittalDetail } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  RemovalPreview,
  RemovalResult,
} from '../src/modules/tenancy/participant-removal.contract.js';
import { DEFAULT_SUBMITTAL_CHAIN } from '../src/modules/document-control/submittals/domain/review-chain.js';
import { TemplateRepository } from '../src/modules/platform/workflow/index.js';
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

const BASE = `/api/v1/projects/${IDS.projectA1}`;
const FILE_BYTES = 2048;

const PEOPLE = {
  engineer: { org: IDS.contractor, role: 'site_engineer' },
  checker: { org: IDS.contractor, role: 'contractor_document_controller' },
  host: { org: IDS.consultant, role: 'lead_consultant_design_manager' },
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
  await consultantHosts();
  app = await startAuthApp({}, undefined, fixture.database);
  for (const [name, who] of Object.entries(PEOPLE)) {
    await seat(name, who);
    const browser = new Browser(app);
    await browser.signIn(name);
    browsers.set(name, browser);
  }
});

afterAll(async () => {
  await closeAuthApps();
  await fixture.stop();
});

/** The database never moves the host mark once set, so the test does with triggers off. */
async function consultantHosts(): Promise<void> {
  const client = await fixture.postgres.adminPool.connect();
  try {
    await client.query(`set session_replication_role = replica`);
    await client.query(`update organisations set tenant_owned = (id = $1) where tenant_id = $2`, [
      IDS.consultant,
      IDS.tenantA,
    ]);
    await client.query(
      `update participants set is_host = (organisation_id = $1) where project_id = $2`,
      [IDS.consultant, IDS.projectA1],
    );
  } finally {
    await client.query(`set session_replication_role = origin`);
    client.release();
  }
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

describe('a lead consultant that hosts', () => {
  it('takes back the unsent check of the contractor it removes, and receives the draft', async () => {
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
    const { rows } = await run(
      `select id from participants where organisation_id = $1 and project_id = $2`,
      [IDS.contractor, IDS.projectA1],
    );
    const path = `/participants/${(rows[0] as { id: string }).id}/removal`;

    const preview = await call('host', 'GET', path);
    expect(preview.statusCode, preview.body).toBe(200);
    expect(preview.json<RemovalPreview>()).toMatchObject({
      takeBack: [{ recordType: 'submittal', recordId: id }],
      openSteps: 0,
      blockers: [],
    });

    // Suspended first, as a host does: the hand-over is then the first step of each removal.
    await run(`update participants set status = 'suspended' where organisation_id = $1`, [
      IDS.contractor,
    ]);

    // Two at the same moment, as from two open windows: one removes, the other is told it is done.
    const remove = () =>
      call('host', 'POST', path, { body: { reason: 'Left.', handOverTo: IDS.consultant } });
    const both = await Promise.all([remove(), remove()]);

    expect(
      both.map(({ statusCode }) => statusCode).sort(),
      both.map(({ body }) => body).join('\n'),
    ).toEqual([200, 409]);
    const done = both.find(({ statusCode }) => statusCode === 200);
    expect(done?.json<RemovalResult>().takenBack).toMatchObject([{ recordId: id }]);
    expect(done?.json<RemovalResult>().takenBackCount).toBe(1);
    expect(await read('host', id)).toMatchObject({ state: 'draft' });
    expect((await call('engineer', 'GET', `/submittals/${id}`)).statusCode).not.toBe(200);
  });
});
