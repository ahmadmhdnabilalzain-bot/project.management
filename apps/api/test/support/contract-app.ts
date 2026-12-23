/**
 * The application with the real contract routes, guard, role grants and database. Only sign-in is a
 * double: each person is a principal and a participant scope, as the session would build them.
 */
import { randomUUID } from 'node:crypto';
import type { Type } from '@nestjs/common';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type { Principal, RoleId } from '@pm/policy';
import { vi } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { configureHttpApp, createFastifyAdapter } from '../../src/bootstrap/configure-http-app.js';
import type { PrincipalRequest } from '../../src/platform/authz/index.js';
import { Database } from '../../src/platform/database/database.js';
import { testConfig } from './attachments-fixtures.js';
import {
  PARTY,
  type PartyKey,
  PROJECT,
  scopeOf,
  seedParties,
  TENANT,
} from './contract-fixtures.js';
import { startMigratedPostgres } from './migrated-postgres.js';

export const BASE = `/api/v1/projects/${PROJECT}/contracts`;

/** Name -> the party it works for, the party's class and its one role. */
const SEATS = {
  developer: ['developer', 'developer', 'developer_finance'],
  representative: ['developer', 'developer', 'developer_representative'],
  pmc: ['pmc', 'developer', 'developer_representative'],
  costConsultant: ['costConsultant', 'developer', 'consultant_quantity_surveyor'],
  leadConsultant: ['leadConsultant', 'consultant', 'consultant_quantity_surveyor'],
  subConsultant: ['subConsultant', 'consultant', 'consultant_quantity_surveyor'],
  mainContractor: ['mainContractor', 'contractor', 'commercial_manager'],
  mepContractor: ['mepContractor', 'contractor', 'commercial_manager'],
  // Reads the money of its company's contracts (`view_value`) and writes none of it.
  quantitySurveyor: ['mainContractor', 'contractor', 'quantity_surveyor'],
} as const satisfies Record<string, readonly [PartyKey, Principal['partyType'], RoleId]>;
export type Seat = keyof typeof SEATS;

const PARTY_TYPE_IDS: Partial<Record<PartyKey, string>> = {
  developer: 'developer',
  pmc: 'pmc',
  costConsultant: 'cost_consultant',
  leadConsultant: 'lead_consultant',
  subConsultant: 'design_subconsultant',
  mainContractor: 'main_contractor',
  mepContractor: 'main_contractor',
};

const userId = (seat: Seat): string =>
  `e0000000-0000-4000-8000-${String(Object.keys(SEATS).indexOf(seat) + 1).padStart(12, '0')}`;

export const USER = Object.fromEntries(
  Object.keys(SEATS).map((seat) => [seat, userId(seat as Seat)]),
) as Record<Seat, string>;

function seatRequest(seat: Seat, withoutRole: boolean, suspended: boolean) {
  const [party, partyType, roleId] = SEATS[seat];
  const principal: Principal = {
    userId: USER[seat],
    tenantId: TENANT,
    orgId: PARTY[party],
    partyType,
    partyTypeId: PARTY_TYPE_IDS[party] ?? '',
    suspended,
    assignments: withoutRole ? [] : [{ roleId, scope: { level: 'project', projectId: PROJECT } }],
  };
  return { principal, scope: { ...scopeOf(PARTY[party]), partyOrgId: PARTY[party] } };
}

/** `controllers` adds routes of a test's own, behind the application's real filter. */
export async function startContractApp(controllers: Type[] = []) {
  const postgres = await startMigratedPostgres();
  const database = postgres.createAppDatabase(6);
  await seedParties(postgres.adminPool);
  // Generated references carry the project's code.
  await postgres.adminPool.query(`update projects set code = 'LHT' where id = $1`, [PROJECT]);
  for (const seat of Object.keys(SEATS) as Seat[]) {
    await postgres.adminPool.query(
      `insert into users (id, tenant_id, display_name) values ($1, $2, 'Person')`,
      [USER[seat], TENANT],
    );
    await postgres.adminPool.query(
      `insert into project_members (tenant_id, project_id, user_id, participant_id)
       values ($1, $2, $3, $4)`,
      [TENANT, PROJECT, USER[seat], PARTY[SEATS[seat][0]]],
    );
  }
  const config = testConfig();
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.register(config)],
    controllers,
  })
    .overrideProvider(Database)
    .useValue(database)
    .compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter(config));
  await configureHttpApp(app, config);
  /** Seats whose role has since been taken away: the next request is built without it. */
  const withoutRole = new Set<Seat>();
  /** Seats whose company the session now holds as suspended. */
  const suspended = new Set<Seat>();
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', (request, _reply, done) => {
      const target: PrincipalRequest = request;
      const seat = request.headers['x-test-seat'] as Seat | undefined;
      if (seat !== undefined)
        Object.assign(target, seatRequest(seat, withoutRole.has(seat), suspended.has(seat)));
      done();
    });
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  async function stop(): Promise<void> {
    // The app and the harness share one pool: only the harness may end it.
    vi.spyOn(database, 'onApplicationShutdown').mockResolvedValueOnce(undefined);
    await app.close();
    await postgres.stop();
  }

  type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  function call(
    seat: Seat,
    method: Method,
    url: string,
    options: { payload?: object; ifMatch?: number; key?: string } = {},
  ) {
    const { payload, ifMatch, key } = options;
    return app.inject({
      method,
      url,
      headers: {
        'x-test-seat': seat,
        ...(method === 'POST' ? { 'idempotency-key': `"${key ?? randomUUID()}"` } : {}),
        ...(ifMatch === undefined ? {} : { 'if-match': `"${String(ifMatch)}"` }),
      },
      ...(payload === undefined ? {} : { payload }),
    });
  }

  async function rows<T extends Record<string, unknown>>(
    text: string,
    values: unknown[] = [],
  ): Promise<T[]> {
    return (await postgres.adminPool.query<T>(text, values)).rows;
  }

  /**
   * Puts the project in a stage without walking there: the triggers that guard the walk are off
   * for this one connection.
   */
  async function setStage(stage: string, { earlyWorks = false } = {}): Promise<void> {
    const client = await postgres.adminPool.connect();
    try {
      await client.query('begin');
      await client.query('set local session_replication_role = replica');
      await client.query('update projects set stage = $1 where id = $2', [stage, PROJECT]);
      await client.query('delete from project_early_works where project_id = $1', [PROJECT]);
      if (earlyWorks) {
        await client.query(
          `insert into project_early_works (tenant_id, project_id, evidence_kind, evidence_id, marked_by)
           values ($1, $2, 'contract', gen_random_uuid(), $3)`,
          [TENANT, PROJECT, USER.developer],
        );
      }
      await client.query('commit');
    } finally {
      client.release();
    }
  }

  return { postgres, database, app, stop, call, rows, setStage, withoutRole, suspended };
}
