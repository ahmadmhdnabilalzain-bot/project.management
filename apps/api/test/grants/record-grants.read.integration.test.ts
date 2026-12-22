import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  accessModeOf,
  IDS,
  newId,
  startGrantsFixture,
  type GrantsFixture,
} from './grants-fixture.js';
import { grantHelpers } from './grants-helpers.js';
import { EITHER_MODE_TYPES } from '../../src/platform/database/schema/tenancy-enums.js';
import { SAMPLE_TABLE } from './sample-grt-table.js';

// Who may read a grant, and through it a GRT record (policy grant_live_reader): an organisation that
// takes part in the project as active or suspended, with a login.

const [EITHER] = EITHER_MODE_TYPES;

let fixture: GrantsFixture;
let helpers: ReturnType<typeof grantHelpers>;

beforeAll(async () => {
  fixture = await startGrantsFixture();
  helpers = grantHelpers(fixture);
});

afterAll(async () => {
  await fixture.stop();
});

const admin = () => fixture.postgres.adminPool;

async function addParticipation(org: string, partyType: string, status = 'active'): Promise<void> {
  await admin().query(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, status, access_mode)
     values ($1, $2, $3, $4, $5, $6)`,
    [IDS.tenantA, IDS.projectA1, org, partyType, status, accessModeOf(partyType)],
  );
}

/** A new organisation, active on project A1 in a type that allows both login modes, holding a copy. */
async function granted(): Promise<{ org: string; record: string }> {
  const org = newId();
  await admin().query(
    `insert into organisations (id, tenant_id, legal_name_en, party_types) values ($1, $2, 'Party', $3::text[])`,
    [org, IDS.tenantA, [EITHER, 'hotel_operator']],
  );
  await addParticipation(org, EITHER);
  const record = newId();
  await fixture.createNote(IDS.contractor, record);
  await helpers.grantAs(IDS.contractor, record, org, 'copy');
  return { org, record };
}

const change = (org: string, set: string, partyType: string = EITHER) =>
  admin().query(`update participants set ${set} where organisation_id = $1 and party_type = $2`, [
    org,
    partyType,
  ]);

/** What `org` reads of `record`: the record itself and the rows of the grant store. */
async function reads(org: string, record: string, projectId?: string) {
  const store = await fixture.asParty(
    org,
    (tx) => tx.execute(sql`select 1 from record_party_grant where record_id = ${record}`),
    projectId === undefined ? {} : { projectId },
  );
  return {
    record: (
      await fixture.visibleNotes(org, projectId === undefined ? {} : { projectId })
    ).includes(record),
    grants: store.rows.length,
  };
}

const EVERYTHING = { record: true, grants: 2 };
const NOTHING = { record: false, grants: 0 };

describe('reading by the state of the participation', () => {
  it.each([
    ['active', `status = 'active'`, EVERYTHING],
    ['suspended', `status = 'suspended'`, EVERYTHING],
    ['invited', `status = 'invited'`, NOTHING],
    ['removed', `status = 'removed'`, NOTHING],
    ['active but soft-deleted', `deleted_at = now()`, NOTHING],
    ['suspended and soft-deleted', `status = 'suspended', deleted_at = now()`, NOTHING],
    ['record-only', `access_mode = 'record_only'`, NOTHING],
  ])('%s', async (_name, set, expected) => {
    const { org, record } = await granted();

    await change(org, set);

    expect(await reads(org, record)).toEqual(expected);
  });

  it('keeps the grants of an invited party waiting until it accepts', async () => {
    const { org, record } = await granted();
    await change(org, `status = 'invited'`);
    expect(await reads(org, record)).toEqual(NOTHING);

    await change(org, `status = 'active'`);

    expect(await reads(org, record)).toEqual(EVERYTHING);
  });

  it.each([
    ['active', EVERYTHING],
    ['invited', NOTHING],
  ])('with a removed participation and a second one that is %s', async (second, expected) => {
    const { org, record } = await granted();
    await addParticipation(org, 'hotel_operator', second);
    await change(org, `status = 'removed'`);

    expect(await reads(org, record)).toEqual(expected);
  });

  it('takes effect in a transaction that is already open, at its next statement', async () => {
    const { org, record } = await granted();
    const visible = sql`select 1 from ${sql.identifier(SAMPLE_TABLE)} where id = ${record}`;

    await fixture.asParty(org, async (tx) => {
      expect((await tx.execute(visible)).rows).toHaveLength(1);
      await change(org, `status = 'removed'`);
      expect((await tx.execute(visible)).rows).toHaveLength(0);
    });
  });

  it('reads nothing on a transaction with no project bound, as a tenant-wide list has', async () => {
    const { org } = await granted();

    const rows = await fixture.database.withScope(
      { tenantId: IDS.tenantA, partyOrgId: org },
      async (tx) => [
        (await tx.execute(sql`select 1 from record_party_grant`)).rows,
        (await tx.execute(sql`select 1 from ${sql.identifier(SAMPLE_TABLE)}`)).rows,
      ],
    );

    expect(rows).toEqual([[], []]);
  });

  it('is checked once per statement, however many records are read', async () => {
    const { org } = await granted();
    for (let index = 0; index < 20; index += 1) {
      const record = newId();
      await fixture.createNote(IDS.contractor, record);
      await helpers.grantAs(IDS.contractor, record, org, 'copy');
    }

    const result = await fixture.asParty(org, (tx) =>
      tx.execute<{ 'QUERY PLAN': [{ Plan: PlanNode }] }>(
        sql`explain (analyze, format json) select id from ${sql.identifier(SAMPLE_TABLE)}`,
      ),
    );

    const scans = participantScans(result.rows[0]?.['QUERY PLAN'][0].Plan, false);
    expect(scans.length).toBeGreaterThan(0);
    expect(scans.filter((scan) => !scan.initPlan || scan.loops > 1)).toEqual([]);
  });
});

interface PlanNode {
  'Relation Name'?: string;
  'Parent Relationship'?: string;
  'Actual Loops': number;
  Plans?: PlanNode[];
}

/** Every scan of `participants` in the plan, with whether it sits under an InitPlan. */
function participantScans(
  node: PlanNode | undefined,
  underInitPlan: boolean,
): { initPlan: boolean; loops: number }[] {
  if (node === undefined) {
    return [];
  }
  const initPlan = underInitPlan || node['Parent Relationship'] === 'InitPlan';
  const own =
    node['Relation Name'] === 'participants' ? [{ initPlan, loops: node['Actual Loops'] }] : [];
  return [...own, ...(node.Plans ?? []).flatMap((child) => participantScans(child, initPlan))];
}
