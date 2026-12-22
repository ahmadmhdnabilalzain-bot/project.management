import { randomUUID } from 'node:crypto';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Principal, RoleAssignment } from '@pm/policy';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { startMigratedPostgres, type MigratedPostgres } from './support/migrated-postgres.js';
import { bootStageApp } from './support/stage-app.js';

// Who may open the stage and mark early works where a consultant hosts (tender design 2.1), and
// that what `GET .../stage` says this caller may do is what the commands then do.

const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER = 'e0e0e0e0-e0e0-4e0e-8e0e-e0e0e0e0e0e0';
const HOST_ORG = 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1';
const SECOND_ORG = 'c2c2c2c2-c2c2-4c2c-8c2c-c2c2c2c2c2c2';
const OWNER_ORG = 'c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3';
const EVIDENCE = { kind: 'contract', id: 'f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f0f0' };

interface Appointment {
  readonly org: string;
  readonly partyType: string;
  readonly isHost?: boolean;
  readonly status?: string;
}

const host: Appointment = { org: HOST_ORG, partyType: 'lead_consultant', isHost: true };
const owner = (status: string, partyType = 'developer'): Appointment => ({
  org: OWNER_ORG,
  partyType,
  status,
});

interface Caller {
  readonly org?: string;
  readonly partyType?: Principal['partyType'];
  readonly partyTypeId?: string;
  readonly roleId?: RoleAssignment['roleId'];
  readonly suspended?: boolean;
}

interface Scenario {
  readonly name: string;
  readonly appointments: readonly Appointment[];
  readonly caller?: Caller;
  readonly allowed: boolean;
}

const developerCaller: Caller = {
  org: OWNER_ORG,
  partyType: 'developer',
  partyTypeId: 'developer',
  roleId: 'tender_employer_representative',
};

const SCENARIOS: readonly Scenario[] = [
  { name: 'the host lead consultant, no developer side', appointments: [host], allowed: true },
  {
    name: 'the host lead consultant beside a cost consultant with a login',
    appointments: [host, owner('active', 'cost_consultant')],
    allowed: true,
  },
  {
    name: 'the host lead consultant after the developer is removed',
    appointments: [host, owner('removed')],
    allowed: true,
  },
  {
    name: 'a developer only invited',
    appointments: [host, owner('invited')],
    allowed: false,
  },
  { name: 'a suspended developer', appointments: [host, owner('suspended')], allowed: false },
  { name: 'a PMC', appointments: [host, owner('invited', 'pmc')], allowed: false },
  {
    name: 'a second lead consultant that is not the host',
    appointments: [host, { org: SECOND_ORG, partyType: 'lead_consultant' }],
    caller: { org: SECOND_ORG },
    allowed: false,
  },
  {
    name: 'a project with no host mark',
    appointments: [{ org: HOST_ORG, partyType: 'lead_consultant' }],
    allowed: false,
  },
  {
    name: 'the host firm with another role',
    appointments: [host],
    caller: { roleId: 'consultant_document_controller' },
    allowed: false,
  },
  {
    name: 'the host firm acting under another appointment',
    appointments: [host, { org: HOST_ORG, partyType: 'supervision_consultant' }],
    caller: { partyTypeId: 'supervision_consultant' },
    allowed: false,
  },
  { name: 'a suspended host', appointments: [{ ...host, status: 'suspended' }], allowed: false },
  {
    name: 'a caller whose participation is suspended',
    appointments: [host],
    caller: { suspended: true },
    allowed: false,
  },
  {
    name: 'an MEP consultant host',
    appointments: [{ ...host, partyType: 'mep_consultant' }],
    caller: { partyTypeId: 'mep_consultant' },
    allowed: false,
  },
  {
    name: 'the PMC, with the employer representative role',
    appointments: [host, owner('active', 'pmc')],
    caller: { ...developerCaller, partyTypeId: 'pmc' },
    allowed: true,
  },
  {
    // The policy lets it hold the permission: `project_stage` has no party ceiling row.
    name: 'a cost consultant, with the employer representative role',
    appointments: [host, owner('active', 'cost_consultant')],
    caller: { ...developerCaller, partyTypeId: 'cost_consultant' },
    allowed: false,
  },
  {
    name: 'the developer side on a consultant-hosted project',
    appointments: [host, owner('active')],
    caller: developerCaller,
    allowed: true,
  },
];

let postgres: MigratedPostgres;
let app: NestFastifyApplication;
let principal: Principal;

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  const { adminPool } = postgres;
  await adminPool.query(`insert into tenants (id, name) values ($1, 'Tenant')`, [TENANT]);
  await adminPool.query(
    `insert into users (id, tenant_id, display_name) values ($1, $2, 'Representative')`,
    [USER, TENANT],
  );
  for (const [id, name] of [
    [HOST_ORG, 'Host'],
    [SECOND_ORG, 'Second'],
    [OWNER_ORG, 'Owner'],
  ]) {
    await adminPool.query(
      `insert into organisations (id, tenant_id, legal_name_en, party_types)
       values ($1, $2, $3, '{lead_consultant,developer}')`,
      [id, TENANT, name],
    );
  }
  app = await bootStageApp(postgres, () => principal);
});

afterAll(async () => {
  await app.close();
  await postgres.stop();
});

const INSERT_PARTICIPANT = `insert into participants
    (tenant_id, project_id, organisation_id, party_type, access_mode, status, is_host)
  values ($1, $2, $3, $4, 'user', $5, $6)`;
const participantValues = (project: string, appointment: Appointment) => [
  TENANT,
  project,
  appointment.org,
  appointment.partyType,
  appointment.status ?? 'active',
  appointment.isHost ?? false,
];

async function newProject(appointments: readonly Appointment[]): Promise<string> {
  const id = randomUUID();
  await postgres.adminPool.query(
    `insert into projects (id, tenant_id, name, code) values ($1, $2, 'P', $3)`,
    [id, TENANT, id.slice(0, 8).toUpperCase()],
  );
  for (const appointment of appointments) {
    await postgres.adminPool.query(INSERT_PARTICIPANT, participantValues(id, appointment));
  }
  return id;
}

function actAs(project: string, caller: Caller = {}): void {
  principal = {
    userId: USER,
    tenantId: TENANT,
    orgId: caller.org ?? HOST_ORG,
    partyType: caller.partyType ?? 'consultant',
    partyTypeId: caller.partyTypeId ?? 'lead_consultant',
    ...(caller.suspended === true ? { suspended: true } : {}),
    assignments: [
      {
        roleId: caller.roleId ?? 'lead_consultant_design_manager',
        scope: { level: 'project', projectId: project },
        disciplines: 'all',
        locationPrefixes: 'all',
      },
    ],
  };
}

const url = (project: string, path = '') => `/api/v1/projects/${project}/stage${path}`;
const view = async (project: string) => {
  const response = await app.inject({ method: 'GET', url: url(project) });
  return response.json<{ stage: string; mayOpen: boolean; mayMarkEarlyWorks: boolean }>();
};
const post = (project: string, path: string, payload: object) =>
  app.inject({
    method: 'POST',
    url: url(project, path),
    payload,
    headers: { 'idempotency-key': `"key-${randomUUID()}"` },
  });
const open = (project: string, stage = 'construction') =>
  post(project, '/open', { stage, reason: 'Joined under way', evidence: EVIDENCE });
const mark = (project: string) => post(project, '/early-works', { evidence: EVIDENCE });

describe('who may move the stage', () => {
  it.each(SCENARIOS)('$name: allowed $allowed', async ({ appointments, caller, allowed }) => {
    const project = await newProject(appointments);
    actAs(project, caller);

    const before = await view(project);
    const marked = await mark(project);
    const opened = await open(project);

    expect({ mayOpen: before.mayOpen, mayMarkEarlyWorks: before.mayMarkEarlyWorks }).toEqual({
      mayOpen: allowed,
      mayMarkEarlyWorks: allowed,
    });
    expect([marked.statusCode, opened.statusCode]).toEqual(allowed ? [200, 200] : [403, 403]);
    // Nothing left to do either way: the offer and the state agree afterwards too.
    const after = await view(project);
    expect([after.mayOpen, after.mayMarkEarlyWorks]).toEqual([false, false]);
  });

  it('offers the opening after G1 once, and only until it is used', async () => {
    const project = await newProject([host]);
    await postgres.adminPool.query(
      `insert into project_stage_transitions
         (tenant_id, project_id, from_stage, to_stage, reason_code, evidence_kind, evidence_id)
       values ($1, $2, 'appointment', 'design', 'guard_met', 'participant', $3)`,
      [TENANT, project, EVIDENCE.id],
    );
    actAs(project);

    expect((await view(project)).mayOpen).toBe(true);
    expect((await open(project)).statusCode).toBe(200);
    expect(await view(project)).toMatchObject({ stage: 'construction', mayOpen: false });
    expect((await open(project, 'handover')).statusCode).toBe(422);
  });

  it('waits for a developer being appointed at the same moment, then refuses', async () => {
    const project = await newProject([host]);
    actAs(project);
    const client = await postgres.adminPool.connect();
    try {
      await client.query('begin');
      await client.query(INSERT_PARTICIPANT, participantValues(project, owner('invited')));
      const pending = mark(project);
      await vi.waitFor(async () => {
        const { rows } = await postgres.adminPool.query(
          `select 1 from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'`,
        );
        expect(rows).toHaveLength(1);
      });
      await client.query('commit');

      expect((await pending).statusCode).toBe(403);
    } finally {
      client.release();
    }
  });
});
