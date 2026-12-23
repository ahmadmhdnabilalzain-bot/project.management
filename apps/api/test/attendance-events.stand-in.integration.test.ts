import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CONSULTANT,
  CONSULTANT_APPROVER,
  AS_CONSULTANT,
  MAIN,
  SPECIALIST,
  WORKERS,
  activeDevice,
  callersOf,
  company,
  onRoster,
  post,
  startAttendanceScene,
  swipe,
} from './support/attendance-events-scene.js';
import { readableBy, refusalFor, storedEvents } from './support/attendance-events-read.js';
import { TENANT_A, type ProjectStructureFixture } from './support/project-structure-fixture.js';

/**
 * Who acts for a gate that nobody can act for, on a project with two main contractors, and what a
 * company that left still gets (M10-2a, RULINGS section 29).
 */
const OTHER = 'b0000000-0000-4000-8000-000000000005';
const OTHER_WORKER = 'c0000000-0000-4000-8000-000000000021';

let fixture: ProjectStructureFixture;

beforeAll(async () => {
  fixture = await startAttendanceScene();
  await company(OTHER, 'main_contractor');
  await onRoster(OTHER_WORKER, OTHER, OTHER, null);
});

afterAll(async () => {
  await fixture.postgres.stop();
});

const stored = (deviceId: string) => storedEvents(fixture, deviceId);
const readable = (orgId: string, deviceId: string) => readableBy(fixture, orgId, deviceId);

/** A gate owned by the record-only subcontractor, enrolled by one of the main contractors. */
const recordOnlyGate = (enroller: string) =>
  activeDevice(...callersOf(enroller), { ownerOrganisationId: SPECIALIST });

const set = (organisationId: string, assignment: string, value: string) =>
  fixture.adminExec(
    `update participants set ${assignment} = $2 where organisation_id = $1 and tenant_id = $3`,
    [organisationId, value, TENANT_A],
  );

const forgetEnroller = (deviceId: string) =>
  fixture.adminExec(`update attendance_devices set enrolled_by_org_id = null where id = $1`, [
    deviceId,
  ]);

/** A company added for one test, so that removing it disturbs no other test. */
let added = 0;
async function newCompany(partyType: string): Promise<{ org: string; worker: string }> {
  added += 1;
  const org = `b0000000-0000-4000-8000-0000000001${String(added).padStart(2, '0')}`;
  const worker = `c0000000-0000-4000-8000-0000000001${String(added).padStart(2, '0')}`;
  await company(org, partyType);
  await onRoster(worker, org, org, null);
  return { org, worker };
}

const remove = (orgId: string) => set(orgId, 'status', 'removed');

describe('a gate of a record-only company with two main contractors', () => {
  it.each([
    { enroller: MAIN, holder: OTHER, worker: OTHER_WORKER },
    { enroller: OTHER, holder: MAIN, worker: WORKERS.main },
  ])(
    'enrolled by $enroller: brings it no worker of the other, and its unknown cards',
    async ({ enroller, holder, worker }) => {
      const gate = await recordOnlyGate(enroller);

      await post(gate, [swipe(1, worker), swipe(2, 'BADGE-404')]);

      expect(await stored(gate.id)).toMatchObject([
        {
          holder,
          acting: null,
          noStandIn: 'OTHER_MAIN_CONTRACTOR',
          grants: [`${holder}:originator`],
        },
        { holder: null, acting: enroller, noStandIn: null, grants: [`${enroller}:originator`] },
      ]);
      expect(await readable(holder, gate.id)).toEqual([1]);
      expect(await readable(enroller, gate.id)).toEqual([2]);
    },
  );

  it('records the company that enrolled a gate from the database, not from the request', async () => {
    const gate = await recordOnlyGate(OTHER);

    const { rows } = await fixture.postgres.adminPool.query<{ org: string }>(
      `select enrolled_by_org_id as org from attendance_devices where id = $1`,
      [gate.id],
    );

    expect(rows).toEqual([{ org: OTHER }]);
  });

  it('acts for nobody when it cannot tell which main contractor, and says so', async () => {
    const gate = await recordOnlyGate(OTHER);
    await forgetEnroller(gate.id);

    await post(gate, [swipe(1, WORKERS.main), swipe(2, 'BADGE-404')]);

    expect(await stored(gate.id)).toMatchObject([
      { acting: null, noStandIn: 'SEVERAL_MAIN_CONTRACTORS', grants: [`${MAIN}:originator`] },
      { acting: null, noStandIn: 'SEVERAL_MAIN_CONTRACTORS', grants: [`${SPECIALIST}:originator`] },
    ]);
    expect(await readable(MAIN, gate.id)).toEqual([1]);
    expect(await readable(OTHER, gate.id)).toEqual([]);
  });

  it('passes to the next rule when the enroller has left', async () => {
    const third = await newCompany('main_contractor');
    const gate = await recordOnlyGate(third.org);
    await remove(third.org);

    await post(gate, [swipe(1, 'BADGE-404')]);

    expect(await stored(gate.id)).toMatchObject([
      { acting: null, noStandIn: 'SEVERAL_MAIN_CONTRACTORS' },
    ]);
    expect(await readable(third.org, gate.id)).toEqual([]);
  });

  it('keeps a suspended enroller acting', async () => {
    const gate = await recordOnlyGate(OTHER);
    await set(OTHER, 'status', 'suspended');
    try {
      await post(gate, [swipe(1, 'BADGE-404')]);

      expect(await stored(gate.id)).toMatchObject([{ acting: OTHER }]);
      expect(await readable(OTHER, gate.id)).toEqual([1]);
    } finally {
      await set(OTHER, 'status', 'active');
    }
  });

  it('takes the main contractor when exactly one participates, suspended or not', async () => {
    const gate = await recordOnlyGate(OTHER);
    await forgetEnroller(gate.id);
    await set(MAIN, 'status', 'suspended');
    await set(OTHER, 'party_type', 'enabling_contractor');
    try {
      await post(gate, [swipe(1, 'BADGE-404')]);

      expect(await stored(gate.id)).toMatchObject([
        { acting: MAIN, noStandIn: null, grants: [`${MAIN}:originator`] },
      ]);
    } finally {
      await set(MAIN, 'status', 'active');
      await set(OTHER, 'party_type', 'main_contractor');
    }
  });

  it('says there is no main contractor when the project has none', async () => {
    const gate = await recordOnlyGate(OTHER);
    await forgetEnroller(gate.id);
    await set(MAIN, 'party_type', 'enabling_contractor');
    await set(OTHER, 'party_type', 'enabling_contractor');
    try {
      await post(gate, [swipe(1, 'BADGE-404')]);

      expect(await stored(gate.id)).toMatchObject([
        { acting: null, noStandIn: 'NO_MAIN_CONTRACTOR' },
      ]);
    } finally {
      await set(MAIN, 'party_type', 'main_contractor');
      await set(OTHER, 'party_type', 'main_contractor');
    }
  });
});

describe('a gate its owner runs', () => {
  it('keeps receiving the events of a suspended main contractor', async () => {
    const gate = await activeDevice(...callersOf(OTHER));
    await set(OTHER, 'status', 'suspended');
    try {
      await post(gate, [swipe(1, WORKERS.consultant)]);

      expect((await stored(gate.id))[0]?.grants).toEqual([
        `${OTHER}:addressee`,
        `${CONSULTANT}:originator`,
      ]);
      expect(await readable(OTHER, gate.id)).toEqual([1]);
    } finally {
      await set(OTHER, 'status', 'active');
    }
  });

  it('gives a removed owner nothing new', async () => {
    const owner = await newCompany('enabling_contractor');
    const gate = await activeDevice(...callersOf(owner.org));
    await remove(owner.org);

    await post(gate, [swipe(1, WORKERS.main)]);

    expect(await stored(gate.id)).toMatchObject([
      { acting: null, noStandIn: 'SEVERAL_MAIN_CONTRACTORS', grants: [`${MAIN}:originator`] },
    ]);
    expect(await readable(owner.org, gate.id)).toEqual([]);
  });
});

describe('a worker whose holder has left', () => {
  it.each([
    { runner: MAIN, gate: () => activeDevice() },
    { runner: CONSULTANT, gate: () => activeDevice(AS_CONSULTANT, CONSULTANT_APPROVER) },
  ])(
    'goes to the company that runs the gate ($runner), without a person',
    async ({ runner, gate }) => {
      const held = await newCompany('enabling_contractor');
      const device = await gate();
      await remove(held.org);

      const response = await post(device, [swipe(1, held.worker)]);

      expect(response.results).toMatchObject([{ status: 'accepted' }]);
      expect(await stored(device.id)).toMatchObject([
        {
          worker: null,
          holder: null,
          reason: 'WORKER_NOT_DEPLOYED',
          grants: [`${runner}:originator`],
        },
      ]);
    },
  );
});

describe('an old appointment of a main contractor as a consultant', () => {
  it('neither blocks its batches nor keeps a record from it', async () => {
    await fixture.adminExec(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, status)
       select tenant_id, project_id, organisation_id, 'supervision_consultant', 'removed'
       from participants where organisation_id = $1`,
      [MAIN],
    );
    const contractorGate = await activeDevice();
    const consultantGate = await activeDevice(AS_CONSULTANT, CONSULTANT_APPROVER);

    await post(contractorGate, [swipe(1, WORKERS.consultant), swipe(2, 'BADGE-404')]);
    await post(consultantGate, [swipe(1, WORKERS.consultant)]);
    const eventId = (await stored(consultantGate.id))[0]?.id ?? '';
    const refused = await refusalFor(
      fixture,
      CONSULTANT,
      sql`select pm_grants.grant_record_access('attendance_event', ${eventId}::uuid, ${MAIN}::uuid, 'copy')`,
    );

    expect(await readable(MAIN, contractorGate.id)).toEqual([1, 2]);
    expect(refused).toBeUndefined();
    expect(await readable(MAIN, consultantGate.id)).toEqual([1]);
  });
});

describe('a main contractor that is also the consultant today', () => {
  it('still takes the unknown cards of a record-only gate it enrolled', async () => {
    const both = await newCompany('main_contractor');
    await fixture.adminExec(
      `insert into participants (tenant_id, project_id, organisation_id, party_type, status)
       select tenant_id, project_id, organisation_id, 'supervision_consultant', 'active'
       from participants where organisation_id = $1`,
      [both.org],
    );
    const gate = await recordOnlyGate(both.org);

    const response = await post(gate, [swipe(1, 'BADGE-404'), swipe(2, WORKERS.main)]);

    expect(response.results).toMatchObject([{ status: 'accepted' }, { status: 'accepted' }]);
    expect(await readable(both.org, gate.id)).toEqual([1]);
  });
});
