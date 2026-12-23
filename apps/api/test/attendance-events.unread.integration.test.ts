import { sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  MAIN,
  SPECIALIST,
  WORKERS,
  activeDevice,
  callersOf,
  company,
  ingestLog,
  onRoster,
  post,
  startAttendanceScene,
  swipe,
  ungrantedCounter,
} from './support/attendance-events-scene.js';
import { readableBy, refusalFor, storedEvents } from './support/attendance-events-read.js';
import {
  PROJECT_A1,
  TENANT_A,
  type ProjectStructureFixture,
} from './support/project-structure-fixture.js';

/**
 * An event with no holder and nobody acting for its gate: stored, read by nobody, counted
 * (M10-2a). Two main contractors, so that nobody can stand in once the enroller does not.
 */
const OTHER = 'b0000000-0000-4000-8000-000000000005';

let fixture: ProjectStructureFixture;

beforeAll(async () => {
  fixture = await startAttendanceScene();
  await company(OTHER, 'main_contractor');
});

afterAll(async () => {
  await fixture.postgres.stop();
});

const stored = (deviceId: string) => storedEvents(fixture, deviceId);
const readable = (orgId: string, deviceId: string) => readableBy(fixture, orgId, deviceId);

const set = (organisationId: string, status: string) =>
  fixture.adminExec(
    `update participants set status = $2 where organisation_id = $1 and tenant_id = $3`,
    [organisationId, status, TENANT_A],
  );

let added = 0;
async function newOwner(accessMode: 'user' | 'record_only' = 'user'): Promise<string> {
  added += 1;
  const org = `b0000000-0000-4000-8000-0000000002${String(added).padStart(2, '0')}`;
  await company(
    org,
    accessMode === 'user' ? 'enabling_contractor' : 'domestic_subcontractor',
    accessMode,
  );
  return org;
}

/** A gate whose owner does not act, on a project with two main contractors and no known enroller. */
async function unreadGate(owner: string, enrolledBy = owner) {
  const gate = await activeDevice(...callersOf(enrolledBy), { ownerOrganisationId: owner });
  await fixture.adminExec(`update attendance_devices set enrolled_by_org_id = null where id = $1`, [
    gate.id,
  ]);
  return gate;
}

const claim = (orgId: string, eventId: string) =>
  refusalFor(
    fixture,
    orgId,
    sql`select pm_grants.grant_record_access('attendance_event', ${eventId}::uuid, ${orgId}::uuid, 'originator')`,
  );

describe('an event of nobody at a gate nobody acts for', () => {
  it('is stored with no grant, says why, and is counted without a name of a company', async () => {
    const owner = await newOwner('record_only');
    const gate = await unreadGate(owner, MAIN);
    ungrantedCounter.add.mockClear();

    const response = await post(gate, [swipe(1, 'BADGE-404'), swipe(2, WORKERS.main)]);

    expect(response.results).toMatchObject([{ status: 'accepted' }, { status: 'accepted' }]);
    expect(await stored(gate.id)).toMatchObject([
      { acting: null, noStandIn: 'SEVERAL_MAIN_CONTRACTORS', grants: [] },
      { acting: null, grants: [`${MAIN}:originator`] },
    ]);
    expect(ungrantedCounter.add.mock.calls).toEqual([[1, {}]]);
    expect(ingestLog.info).toHaveBeenLastCalledWith(
      expect.objectContaining({ deviceId: gate.id, withoutGrant: 1 }),
      'attendance events ingested',
    );
  });

  it('counts nothing when every event has a reader', async () => {
    const gate = await activeDevice();
    ungrantedCounter.add.mockClear();

    await post(gate, [swipe(1, 'BADGE-404')]);

    expect(ungrantedCounter.add).not.toHaveBeenCalled();
  });

  it('is not read by a removed owner that comes back, and holds up no removal', async () => {
    const owner = await newOwner();
    const gate = await unreadGate(owner);
    await set(owner, 'removed');
    await post(gate, [swipe(1, 'BADGE-404')]);
    await set(owner, 'invited');
    await set(owner, 'active');

    expect(await stored(gate.id)).toMatchObject([{ grants: [] }]);
    expect(await readable(owner, gate.id)).toEqual([]);
    expect(await readable(MAIN, gate.id)).toEqual([]);
    await expect(set(owner, 'removed')).resolves.toBeUndefined();
  });

  it('lets a record-only owner be removed', async () => {
    const owner = await newOwner('record_only');
    const gate = await unreadGate(owner, MAIN);
    await post(gate, [swipe(1, 'BADGE-404')]);

    await expect(set(owner, 'removed')).resolves.toBeUndefined();
  });

  it('takes no grant later, from a company that claims it or from the database owner', async () => {
    const owner = await newOwner();
    const gate = await unreadGate(owner);
    await set(owner, 'invited');
    await post(gate, [swipe(1, 'BADGE-404')]);
    await set(owner, 'active');
    const [event] = await stored(gate.id);
    const eventId = event?.id ?? '';

    expect(await claim(owner, eventId)).toBe('GR004');
    expect(await claim(MAIN, eventId)).toBe('GR004');
    await expect(
      fixture.adminExec(
        `insert into record_party_grant
           (tenant_id, project_id, record_type, record_id, org_id, grant_role, granted_by_org_id)
         values ($1, $2, 'attendance_event', $3, $4, 'copy', $4)`,
        [TENANT_A, PROJECT_A1, eventId, MAIN],
      ),
    ).rejects.toMatchObject({ code: 'GR004' });
    expect(await stored(gate.id)).toMatchObject([{ grants: [] }]);
  });

  it('is the only kind of event the database stores without an originator', async () => {
    const gate = await activeDevice();
    const insert = (acting: string | null, reason: string | null, seq: number) =>
      fixture.adminExec(
        `insert into attendance_event (id, tenant_id, project_id, device_id, device_seq,
           device_owner_org_id, acting_org_id, no_stand_in_reason, worker_ref, direction,
           verification_method, device_time, received_at, skew_seconds, verification,
           unverified_reason)
         values (pm_grants.attendance_event_id(now()), $1, $2, $3, $4, $5, $6, $7, 'X', 'in',
           'card', now(), now(), 0, 'unverified', 'WORKER_UNMAPPED')`,
        [TENANT_A, PROJECT_A1, gate.id, seq, MAIN, acting, reason],
      );

    await expect(insert(MAIN, null, 900)).rejects.toMatchObject({ code: 'GR009' });
    await expect(insert(null, null, 901)).rejects.toMatchObject({
      constraint: 'attendance_event_stand_in_matches_actor',
    });
    await expect(insert(null, 'NO_MAIN_CONTRACTOR', 902)).resolves.toBeUndefined();
    // The list walks ids, so an id that does not start with the device time is refused.
    await expect(
      fixture.adminExec(
        `update attendance_event set device_time = device_time + interval '1 second'
          where device_id = $1 and device_seq = 902`,
        [gate.id],
      ),
    ).rejects.toMatchObject({ constraint: 'attendance_event_id_is_device_time' });

    const { rows } = await fixture.postgres.adminPool.query<{ privilege: string }>(
      `select privilege_type as privilege from information_schema.table_privileges
        where grantee = 'pm_app' and table_name = 'attendance_event' order by 1`,
    );
    // INSERT is for entries typed by hand, which have a holder: `attendance_hand_insert`.
    expect(rows).toEqual([{ privilege: 'INSERT' }, { privilege: 'SELECT' }]);
  });
});

describe('a gate whose owner is only invited', () => {
  it('does not act: its events go to the holder alone, or to nobody', async () => {
    const owner = await newOwner();
    const gate = await activeDevice(...callersOf(owner));
    await set(owner, 'invited');

    await post(gate, [swipe(1, WORKERS.main), swipe(2, 'BADGE-404')]);
    await set(owner, 'active');

    expect(await stored(gate.id)).toMatchObject([
      { acting: null, grants: [`${MAIN}:originator`] },
      { acting: null, grants: [] },
    ]);
    expect(await readable(owner, gate.id)).toEqual([]);
  });
});

describe('a worker whose holder is only invited again', () => {
  it('counts as nobody, so that the invitation can still be withdrawn', async () => {
    const holder = await newOwner();
    const gate = await activeDevice();
    const worker = 'c0000000-0000-4000-8000-000000000299';
    await onRoster(worker, holder, holder, null);
    await set(holder, 'invited');

    await post(gate, [swipe(1, worker)]);

    expect(await stored(gate.id)).toMatchObject([
      { holder: null, reason: 'WORKER_NOT_DEPLOYED', grants: [`${MAIN}:originator`] },
    ]);
    await expect(set(holder, 'removed')).resolves.toBeUndefined();
  });
});

describe('the company that enrolled a gate', () => {
  const insert = (orgId: string | undefined, gateId: string) => {
    const id = randomUUID();
    const statement = sql`insert into attendance_devices (id, tenant_id, project_id, location_id,
        kind, name, owner_org_id, client_id, enrol_fingerprint, enrolled_by, enrolled_by_org_id)
      select ${id}::uuid, tenant_id, project_id, location_id, kind, name, owner_org_id,
        ${randomUUID()}::uuid, enrol_fingerprint, enrolled_by, ${OTHER}::uuid
      from attendance_devices where id = ${gateId}`;
    return fixture.database
      .withScope(
        { tenantId: TENANT_A, projectId: PROJECT_A1, ...(orgId ? { partyOrgId: orgId } : {}) },
        (tx) => tx.execute(statement),
      )
      .then(async () => {
        const { rows } = await fixture.postgres.adminPool.query<{ org: string | null }>(
          `select enrolled_by_org_id as org from attendance_devices where id = $1`,
          [id],
        );
        return rows;
      });
  };

  it('is the acting company, whatever a statement of the application says', async () => {
    const gate = await activeDevice(...callersOf(SPECIALIST));

    expect(await insert(MAIN, gate.id)).toEqual([{ org: MAIN }]);
    await expect(insert(undefined, gate.id)).rejects.toMatchObject({ cause: { code: '42501' } });
  });

  it('survives a restore, which runs as another role with no company bound', async () => {
    const gate = await activeDevice(...callersOf(SPECIALIST));
    const id = randomUUID();

    await fixture.adminExec(
      `insert into attendance_devices (id, tenant_id, project_id, location_id, kind, name,
         owner_org_id, client_id, enrol_fingerprint, enrolled_by, enrolled_by_org_id)
       select $1, tenant_id, project_id, location_id, kind, name, owner_org_id, gen_random_uuid(),
         enrol_fingerprint, enrolled_by, enrolled_by_org_id
       from attendance_devices where id = $2`,
      [id, gate.id],
    );
    const { rows } = await fixture.postgres.adminPool.query<{ org: string | null }>(
      `select enrolled_by_org_id as org from attendance_devices where id = $1`,
      [id],
    );

    expect(rows).toEqual([{ org: SPECIALIST }]);
  });
});

describe('a swipe refused for a time before 2000', () => {
  it('leaves its number on the log line, and the next event says SEQ_GAP', async () => {
    const gate = await activeDevice();
    ingestLog.info.mockClear();

    await post(gate, [swipe(1, WORKERS.main, { deviceTime: '1999-12-31T00:00:00.000Z' })]);
    expect(ingestLog.info).toHaveBeenLastCalledWith(
      expect.objectContaining({ deviceId: gate.id, refusedForTime: 1, firstRefusedSeq: 1 }),
      'attendance events ingested',
    );
    await post(gate, [swipe(2, WORKERS.main)]);

    expect(await stored(gate.id)).toMatchObject([{ seq: 2, reason: 'SEQ_GAP' }]);
  });
});
