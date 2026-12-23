import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import {
  dsrSchema,
  PARTY_TYPE_CATALOGUE,
  problemDetailsSchema,
  type Dsr,
  type PartyType,
} from '@pm/contracts';
import type { Principal, RoleId } from '@pm/policy';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PrincipalRequest } from '../src/platform/authz/index.js';
import { AppModule } from '../src/app.module.js';
import { configureHttpApp, createFastifyAdapter } from '../src/bootstrap/configure-http-app.js';
import { Database } from '../src/platform/database/database.js';
import { testConfig } from './support/attachments-fixtures.js';
import { ISSUER } from './support/auth-session-harness.js';
import { type BlockerFixture, provisionBlockerFixture } from './support/blocker-fixture.js';
import { PROJECT_A1, TENANT_A } from './support/project-structure-fixture.js';

// Sending a daily report for the consultant's look, through the approval engine and its own
// decision route, with people the engine finds by their seats (design 03 sections 3.2 and 4).

interface Seated {
  readonly userId: string;
  readonly orgId: string;
  readonly participantId: string;
  readonly partyType: PartyType;
  readonly role: RoleId;
}

let f: BlockerFixture;
let engineer: Seated;
let manager: Seated;
let consultant: Seated;
let app: NestFastifyApplication;
let actor: Seated;

const BASE = `/api/v1/projects/${PROJECT_A1}`;
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(Date.now());

/** A person with a sign-in, a seat and one role, as the engine reads them. */
async function seat(partyType: PartyType, role: RoleId, company?: Seated): Promise<Seated> {
  const [identityId, userId, memberId] = [randomUUID(), randomUUID(), randomUUID()];
  const run = (text: string, values: unknown[]) => f.db.adminExec(text, values);
  let { orgId, participantId } = company ?? { orgId: '', participantId: '' };
  if (company === undefined) {
    [orgId, participantId] = [randomUUID(), randomUUID()];
    await run(
      `insert into organisations (id, tenant_id, legal_name_en, party_types) values ($1, $2, $3, $4)`,
      [orgId, TENANT_A, `Org ${orgId}`, [partyType]],
    );
    await run(
      `insert into participants (id, tenant_id, project_id, organisation_id, party_type, status)
       values ($1, $2, $3, $4, $5, 'active')`,
      [participantId, TENANT_A, PROJECT_A1, orgId, partyType],
    );
  }
  await run(`insert into identity (identity_id, issuer, subject) values ($1, $2, $3)`, [
    identityId,
    ISSUER,
    randomUUID(),
  ]);
  await run(
    `insert into users (id, tenant_id, identity_id, display_name) values ($1, $2, $3, 'P')`,
    [userId, TENANT_A, identityId],
  );
  await run(`insert into identity_tenant (identity_id, tenant_id) values ($1, $2)`, [
    identityId,
    TENANT_A,
  ]);
  await run(`insert into memberships (tenant_id, user_id, organisation_id) values ($1, $2, $3)`, [
    TENANT_A,
    userId,
    orgId,
  ]);
  await run(
    `insert into project_members (id, tenant_id, project_id, user_id, participant_id)
     values ($1, $2, $3, $4, $5)`,
    [memberId, TENANT_A, PROJECT_A1, userId, participantId],
  );
  await run(
    `insert into project_member_roles (tenant_id, project_member_id, role_key) values ($1, $2, $3)`,
    [TENANT_A, memberId, role],
  );
  return { userId, orgId, participantId, partyType, role };
}

const principalFor = ({ userId, orgId, partyType, role }: Seated): Principal => ({
  userId,
  tenantId: TENANT_A,
  orgId,
  partyType: PARTY_TYPE_CATALOGUE[partyType].class,
  partyTypeId: partyType,
  assignments: [{ roleId: role, scope: { level: 'project', projectId: PROJECT_A1 } }],
});

beforeAll(async () => {
  f = await provisionBlockerFixture();
  engineer = await seat('main_contractor', 'site_engineer');
  manager = await seat('main_contractor', 'project_manager', engineer);
  consultant = await seat('supervision_consultant', 'resident_engineer');
  const config = testConfig();
  const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(config)] })
    .overrideProvider(Database)
    .useValue(
      Object.assign(Object.create(f.db.database) as Database, {
        onApplicationShutdown: () => Promise.resolve(),
      }),
    )
    .compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(config));
  await configureHttpApp(app, config);
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request, _reply, done) => {
      // As the session does: the principal and the scope of its seat on the route's project.
      const target = request as PrincipalRequest;
      target.principal = principalFor(actor);
      target.scope = {
        tenantId: TENANT_A,
        projectId: PROJECT_A1,
        partyOrgId: actor.orgId,
        participantId: actor.participantId,
      };
      done();
    });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app.close();
  await f.db.postgres.stop();
});

const call = (
  method: 'GET' | 'POST' | 'PUT' | 'PATCH',
  path: string,
  payload?: object,
  version?: number,
) =>
  app.inject({
    method,
    url: `${BASE}${path}`,
    headers: {
      'idempotency-key': `"${randomUUID()}"`,
      ...(version === undefined ? {} : { 'if-match': `"${String(version)}"` }),
    },
    ...(payload === undefined ? {} : { payload }),
  });
const dsr = (response: { statusCode: number; body: string; json: () => unknown }): Dsr => {
  expect(response.statusCode, response.body).toBeLessThan(300);
  return dsrSchema.parse(response.json());
};

/** The open step of the report's instance and the people it asked. */
async function openStep(reportId: string) {
  const { rows } = await f.db.postgres.adminPool.query<{
    id: string;
    step_key: string;
    row_version: number;
    users: string[];
  }>(
    `select s.id, s.step_key, s.row_version,
            array(select w.owner_user_id::text from work_item w where w.step_id = s.id) as users
       from workflow_step s join workflow_instance i on i.id = s.instance_id
      where i.record_id = $1 and s.status = 'open'`,
    [reportId],
  );
  return rows;
}

const decide = (stepId: string, version: number, payload: object) =>
  call('POST', `/workflow/steps/${stepId}/decisions`, payload, version);

/** The engineer's report of today with one line, its status and weather, ready to send. */
async function ready(): Promise<Dsr> {
  actor = engineer;
  const opened = dsr(await call('PUT', `/daily-reports/by-key/${TODAY}`, {}));
  const [section] = opened.sections;
  if (section === undefined) throw new Error('No section.');
  dsr(
    await call('POST', `/dsr-sections/${section.id}/work-lines`, {
      locationId: f.towerA,
      workTypeText: 'Blockwork',
      description: 'Level 6 partitions',
    }),
  );
  return dsr(await call('GET', `/daily-reports/${opened.id}`));
}

describe('the demo story: send the day, the consultant counter-signs it', () => {
  it('goes to the project manager, then to the consultant, and ends counter-signed', async () => {
    const draft = await ready();
    const unstated = await call(
      'POST',
      `/daily-reports/${draft.id}/submit`,
      undefined,
      draft.rowVersion,
    );
    const stated = dsr(
      await call(
        'PATCH',
        `/daily-reports/${draft.id}`,
        { siteStatus: 'working' },
        draft.rowVersion,
      ),
    );
    const silent = await call(
      'POST',
      `/daily-reports/${draft.id}/submit`,
      undefined,
      stated.rowVersion,
    );
    const weathered = dsr(
      await call('PUT', `/daily-reports/${draft.id}/weather`, {
        typed: {
          minTempC: 22,
          maxTempC: 31,
          maxHumidityPct: null,
          maxWindKmh: null,
          rainMm: null,
          events: [],
          reason: 'Seen on site.',
        },
      }),
    );

    const sent = dsr(
      await call('POST', `/daily-reports/${draft.id}/submit`, undefined, weathered.rowVersion),
    );

    expect(problemDetailsSchema.parse(unstated.json()).code).toBe('DSR_SITE_STATUS_MISSING');
    expect(problemDetailsSchema.parse(silent.json()).code).toBe('DSR_WEATHER_MISSING');
    expect(sent).toMatchObject({ status: 'submitted', submissionNo: 1, lockedHash: null });
    expect(sent.lockDueAt).not.toBeNull();
    expect(sent.sections[0]?.status).toBe('submitted');

    const [review] = await openStep(draft.id);
    expect(review).toMatchObject({ step_key: 'contractorReview', users: [manager.userId] });
    actor = manager;
    if (review === undefined) throw new Error('No open step.');
    const reviewed = await decide(review.id, review.row_version, { outcome: 'approved' });
    expect(reviewed.statusCode, reviewed.body).toBe(200);

    const [sign] = await openStep(draft.id);
    expect(sign).toMatchObject({ step_key: 'countersign', users: [consultant.userId] });
    actor = consultant;
    if (sign === undefined) throw new Error('No open step.');
    const back = await decide(sign.id, sign.row_version, {
      outcome: 'revise_and_resubmit',
      comment: 'Name the grid lines.',
    });
    expect(back.statusCode, back.body).toBe(200);
    expect(dsr(await call('GET', `/daily-reports/${draft.id}`))).toMatchObject({
      status: 'returned',
      lockDueAt: null,
    });

    actor = manager;
    const returned = dsr(await call('GET', `/daily-reports/${draft.id}`));
    const again = dsr(
      await call('POST', `/daily-reports/${draft.id}/submit`, undefined, returned.rowVersion),
    );
    expect(again).toMatchObject({ status: 'submitted', submissionNo: 2 });
    // A project manager could have reviewed it, so it goes straight to the consultant.
    const [direct] = await openStep(draft.id);
    expect(direct).toMatchObject({ step_key: 'countersign', users: [consultant.userId] });
    actor = consultant;
    if (direct === undefined) throw new Error('No open step.');
    const signed = await decide(direct.id, direct.row_version, { outcome: 'approved' });
    expect(signed.statusCode, signed.body).toBe(200);

    const done = dsr(await call('GET', `/daily-reports/${draft.id}`));
    expect(done).toMatchObject({ status: 'countersigned' });
    expect(done.countersignedAt).not.toBeNull();
  });
});
