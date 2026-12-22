import type { Principal, RoleId } from '@pm/policy';
import type pg from 'pg';

/**
 * One tenant, one project and the parties the progress tests need, inserted as the superuser:
 * a main contractor, a consultant, a client, a second contractor with a login and a record-only
 * subcontractor. Ids are fixed so a failure names its subject.
 */
export const TENANT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const OTHER_TENANT = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const PROJECT = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
export const OTHER_PROJECT = 'a2a2a2a2-a2a2-4a2a-8a2a-a2a2a2a2a2a2';

export const ORG = {
  main: '11111111-1111-4111-8111-111111111111',
  consultant: '22222222-2222-4222-8222-222222222222',
  client: '33333333-3333-4333-8333-333333333333',
  second: '44444444-4444-4444-8444-444444444444',
  recordOnly: '55555555-5555-4555-8555-555555555555',
} as const;

const PARTIES = [
  ['main', 'main_contractor', 'user'],
  ['consultant', 'supervision_consultant', 'user'],
  ['client', 'developer', 'user'],
  ['second', 'enabling_contractor', 'user'],
  ['recordOnly', 'domestic_subcontractor', 'record_only'],
] as const;

/** Roles that carry A3 and A4 need both lists (they fail closed). */
const SITE_LIMITS = { disciplines: ['civil'], locationPrefixes: ['/PLOT'] };

/** The class and type a session carries for each organisation, as its participation states them. */
const SEATS = {
  [ORG.main]: { partyType: 'contractor', partyTypeId: 'main_contractor' },
  [ORG.consultant]: { partyType: 'consultant', partyTypeId: 'supervision_consultant' },
  [ORG.client]: { partyType: 'developer', partyTypeId: 'developer' },
  [ORG.second]: { partyType: 'contractor', partyTypeId: 'enabling_contractor' },
} as const;

function principal(
  suffix: number,
  orgId: keyof typeof SEATS,
  roleId: RoleId,
  limits: Pick<Principal['assignments'][number], 'disciplines' | 'locationPrefixes'> = SITE_LIMITS,
): Principal {
  return {
    userId: `00000000-0000-4000-9000-${String(suffix).padStart(12, '0')}`,
    tenantId: TENANT,
    orgId,
    ...SEATS[orgId],
    assignments: [{ roleId, scope: { level: 'project', projectId: PROJECT }, ...limits }],
  };
}

export const PEOPLE = {
  engineer: principal(1, ORG.main, 'site_engineer'),
  manager: principal(2, ORG.main, 'project_manager', {}),
  resident: principal(3, ORG.consultant, 'resident_engineer'),
  secondResident: principal(4, ORG.consultant, 'resident_engineer'),
  client: principal(5, ORG.client, 'developer_representative', {}),
  secondEngineer: principal(6, ORG.second, 'site_engineer'),
  secondManager: principal(7, ORG.second, 'project_manager', {}),
  wholeResident: principal(8, ORG.consultant, 'resident_engineer', {
    disciplines: 'all',
    locationPrefixes: 'all',
  }),
} as const;
export type Person = keyof typeof PEOPLE;

export interface Leaf {
  readonly id: string;
  readonly code: string;
  readonly method: 'quantity_measured' | 'milestone_steps' | 'manual_percent';
  readonly responsibleOrg: string;
}

const node = (n: number): string => `c0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const ROOT_NODE = node(1);

export const LOCATION = 'd0000000-0000-4000-8000-000000000001';

export const LEAVES = {
  concrete: { id: node(2), code: 'CON', method: 'quantity_measured', responsibleOrg: ORG.main },
  steps: { id: node(3), code: 'STP', method: 'milestone_steps', responsibleOrg: ORG.main },
  subcontracted: {
    id: node(4),
    code: 'SUB',
    method: 'manual_percent',
    responsibleOrg: ORG.recordOnly,
  },
} as const satisfies Record<string, Leaf>;

/** A live node with no progress configuration yet. */
export const BARE_NODE = node(9);

export async function seedProgressScenario(admin: pg.Pool): Promise<void> {
  await seedProgressParties(admin);
  await seedNodes(admin);
}

/** The tenant, people, project, participants and plot, without any WBS. */
export async function seedProgressParties(admin: pg.Pool): Promise<void> {
  await admin.query(`insert into tenants (id, name) values ($1, 'Tenant A'), ($2, 'Tenant B')`, [
    TENANT,
    OTHER_TENANT,
  ]);
  for (const person of Object.values(PEOPLE)) {
    await admin.query(`insert into users (id, tenant_id, display_name) values ($1, $2, 'Person')`, [
      person.userId,
      TENANT,
    ]);
  }
  await admin.query(
    `insert into projects (id, tenant_id, name) values ($1, $3, 'P'), ($2, $3, 'Q')`,
    [PROJECT, OTHER_PROJECT, TENANT],
  );
  // Progress is recorded on site only, so both projects join at construction.
  await admin.query(
    `insert into project_stage_transitions
       (tenant_id, project_id, from_stage, to_stage, reason_code, reason, evidence_kind,
        evidence_id)
     select $3, id, 'appointment', 'construction', 'opening', 'Work under way', 'contract',
       gen_random_uuid()
       from projects where id in ($1, $2)`,
    [PROJECT, OTHER_PROJECT, TENANT],
  );
  for (const [key, partyType, accessMode] of PARTIES) {
    await admin.query(
      `insert into organisations (id, tenant_id, legal_name_en, party_types)
       values ($1, $2, $3, array[$4::text])`,
      [ORG[key], TENANT, `Org ${key}`, partyType],
    );
    await admin.query(
      `insert into participants
         (tenant_id, project_id, organisation_id, party_type, access_mode, status)
       values ($1, $2, $3, $4, $5, 'active')`,
      [TENANT, PROJECT, ORG[key], partyType, accessMode],
    );
  }
  await admin.query(
    `insert into location_nodes
       (id, tenant_id, project_id, node_type, code, name_en, path, depth, created_by, updated_by)
     values ($1, $2, $3, 'plot', 'PLOT', 'Plot', '/PLOT', 0, $4, $4)`,
    [LOCATION, TENANT, PROJECT, PEOPLE.manager.userId],
  );
}

/** One WBS node of the project, as the superuser. */
export function insertNode(
  admin: pg.Pool,
  node: { id: string; parentId: string | null; type: string; code: string; sortOrder?: number },
): Promise<unknown> {
  const { id, parentId, type, code, sortOrder = 0 } = node;
  return admin.query(
    `insert into wbs_nodes
       (id, tenant_id, project_id, parent_id, node_type, code, name_en, path, depth, sort_order,
        created_by, updated_by)
     values ($1, $2, $3, $4, $5, $6, $6, $7, $8, $9, $10, $10)`,
    [
      id,
      TENANT,
      PROJECT,
      parentId,
      type,
      code,
      parentId === null ? `/${code}` : `/ROOT/${code}`,
      parentId === null ? 0 : 1,
      sortOrder,
      PEOPLE.manager.userId,
    ],
  );
}

async function seedNodes(admin: pg.Pool): Promise<void> {
  const author = PEOPLE.manager.userId;
  const insert = (id: string, parentId: string | null, type: string, code: string) =>
    insertNode(admin, { id, parentId, type, code });
  await insert(ROOT_NODE, null, 'project', 'ROOT');
  await insert(BARE_NODE, ROOT_NODE, 'package', 'BARE');
  for (const leaf of Object.values(LEAVES)) {
    await insert(leaf.id, ROOT_NODE, 'package', leaf.code);
    await admin.query(
      `insert into wbs_progress_config
         (tenant_id, project_id, wbs_node_id, progress_method, uom, total_quantity_milli,
          is_sequential, responsible_org_id, created_by, discipline, lbs_node_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'civil', $10)`,
      [
        TENANT,
        PROJECT,
        leaf.id,
        leaf.method,
        leaf.method === 'quantity_measured' ? 'm3' : null,
        leaf.method === 'quantity_measured' ? 100_000 : null,
        leaf.method === 'milestone_steps',
        leaf.responsibleOrg,
        author,
        LOCATION,
      ],
    );
  }
  await admin.query(
    `insert into progress_method_step (tenant_id, project_id, wbs_node_id, ordinal, name_en, weight_bp)
     values ($1, $2, $3, 1, 'Fix', 4000), ($1, $2, $3, 2, 'Finish', 6000)`,
    [TENANT, PROJECT, LEAVES.steps.id],
  );
}
