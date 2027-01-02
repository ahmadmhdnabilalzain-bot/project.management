import { randomUUID } from 'node:crypto';
import type { Database } from '../../src/platform/database/database.js';
import { Browser, ORIGIN, startAuthApp, type StartedAuthApp } from './auth-session-harness.js';
import { type MigratedPostgres, startMigratedPostgres } from './migrated-postgres.js';
import { type Person, seatsOn } from './seats.js';

/**
 * One project with a WBS and the companies around its baseline programme, behind the real
 * application and real sessions: the principal of every request is built by
 * `SessionPrincipalSource` from these rows.
 */
export const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const PROJECT = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
export const OTHER_PROJECT = 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2';

const node = (n: number): string => `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/** ROOT, then package A with leaves A1 and A2, then the leaf package B. */
export const NODES = {
  root: node(1),
  a: node(2),
  a1: node(3),
  a2: node(4),
  b: node(5),
} as const;

const CAST = {
  planner: ['main_contractor', 'planner'],
  otherPlanner: ['enabling_contractor', 'planner'],
  consultantLead: ['lead_consultant', 'lead_consultant_design_manager'],
  resident: ['supervision_consultant', 'resident_engineer'],
  // A consultant company with the approving role that is not the approving party of the project.
  secondConsultant: ['supervision_consultant', 'lead_consultant_design_manager'],
  developer: ['developer', 'developer_representative'],
} as const;
export type CastKey = keyof typeof CAST;

export interface Member extends Person {
  readonly browser: Browser;
}

export interface Call {
  readonly key?: string;
  readonly ifMatch?: number;
  readonly body?: object;
}

export interface PlanWorld {
  readonly fixture: MigratedPostgres;
  readonly database: Database;
  readonly app: StartedAuthApp;
  readonly members: Readonly<Record<CastKey, Member>>;
  run<Row extends Record<string, unknown>>(text: string, values?: unknown[]): Promise<Row[]>;
  /** A request of a signed-in member under `/api/v1/projects/{PROJECT}/`. */
  call(
    who: CastKey,
    method: 'GET' | 'POST' | 'PUT' | 'PATCH',
    path: string,
    call?: Call,
  ): ReturnType<Browser['request']>;
  stop(): Promise<void>;
}

export async function startPlanWorld(
  extra?: (env: Record<string, string>) => Record<string, string>,
): Promise<PlanWorld> {
  const fixture = await startMigratedPostgres();
  const database = fixture.createAppDatabase(4);
  const run: PlanWorld['run'] = async <Row extends Record<string, unknown>>(
    text: string,
    values: unknown[] = [],
  ) => (await fixture.adminPool.query(text, values)).rows as Row[];
  await run(`insert into tenants (id, name) values ($1, 'Host')`, [TENANT]);
  await run(
    `insert into projects (id, tenant_id, name, code)
     values ($1, $3, 'Tower', 'TWR'), ($2, $3, 'Annex', 'ANX')`,
    [PROJECT, OTHER_PROJECT, TENANT],
  );
  await run(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     select $3, id, 'appointment', 'construction', 'opening', 'Work under way', 'contract',
       gen_random_uuid() from projects where id in ($1, $2)`,
    [PROJECT, OTHER_PROJECT, TENANT],
  );
  const app = await startAuthApp(extra?.({}) ?? {}, undefined, database);
  const people = seatsOn(run, TENANT);
  const members: Partial<Record<CastKey, Member>> = {};
  for (const [key, [partyType, roleKey]] of Object.entries(CAST) as [
    CastKey,
    (typeof CAST)[CastKey],
  ][]) {
    const person = await people.seat(PROJECT);
    await run(`update participants set party_type = $2 where id = $1`, [
      person.participantId,
      partyType,
    ]);
    await run(
      `update project_member_roles r set role_key = $2
         from project_members m
        where m.id = r.project_member_id and m.participant_id = $1`,
      [person.participantId, roleKey],
    );
    const browser = new Browser(app);
    await browser.signIn(person.subject);
    members[key] = { ...person, browser };
  }
  const cast = members as Record<CastKey, Member>;
  await seedWbs(run, cast.planner.userId);

  return {
    fixture,
    database,
    app,
    members: cast,
    run,
    call: (who, method, path, { key, ifMatch, body } = {}) =>
      cast[who].browser.request(
        method,
        `/api/v1/projects/${PROJECT}/${path}`,
        {
          ...(method === 'GET'
            ? {}
            : {
                'x-pm-csrf': '1',
                origin: ORIGIN,
                'idempotency-key': `"${key ?? randomUUID()}"`,
              }),
          ...(ifMatch === undefined ? {} : { 'if-match': `"${String(ifMatch)}"` }),
        },
        undefined,
        body,
      ),
    stop: () => fixture.stop(),
  };
}

async function seedWbs(run: PlanWorld['run'], author: string): Promise<void> {
  const rows = [
    [NODES.root, null, 'project', 'ROOT', '/ROOT', 0, 0],
    [NODES.a, NODES.root, 'package', 'A', '/ROOT/A', 1, 0],
    [NODES.a1, NODES.a, 'activity', 'A1', '/ROOT/A/A1', 2, 0],
    [NODES.a2, NODES.a, 'activity', 'A2', '/ROOT/A/A2', 2, 1],
    [NODES.b, NODES.root, 'package', 'B', '/ROOT/B', 1, 1],
  ] as const;
  for (const [id, parentId, type, code, path, depth, sortOrder] of rows) {
    await run(
      `insert into wbs_nodes
         (id, tenant_id, project_id, parent_id, node_type, code, name_en, path, depth, sort_order,
          created_by, updated_by)
       values ($1, $2, $3, $4, $5, $6, $6, $7, $8, $9, $10, $10)`,
      [id, TENANT, PROJECT, parentId, type, code, path, depth, sortOrder, author],
    );
  }
}
