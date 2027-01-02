import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { projectPeople, workers } from '../src/platform/database/schema/index.js';
import { type RosterFixture, startRosterFixture } from './support/roster-fixture.js';

/**
 * Presence counts by company (named-people-privacy.md section 5, RULINGS section 27): numbers only,
 * NULL where one may not be shown, as of an instant the database chooses.
 */
let fixture: RosterFixture;
let trade: string;

beforeAll(async () => {
  fixture = await startRosterFixture();
  const { rows } = await fixture.postgres.adminPool.query<{ id: string }>(
    `select id from trade limit 1`,
  );
  trade = rows[0]?.id ?? '';
});

afterAll(async () => {
  await fixture.postgres.stop();
});

const admin = <Row extends Record<string, unknown>>(text: string, values: unknown[] = []) =>
  fixture.postgres.adminPool.query<Row>(text, values);

async function newProject(): Promise<string> {
  const { rows } = await admin<{ id: string }>(
    `insert into projects (tenant_id, code, name)
     values ($1, 'P' || substr(upper(md5(random()::text)), 1, 6), 'Site') returning id`,
    [fixture.tenantId],
  );
  return rows[0]?.id ?? '';
}

async function companyOn(projectId: string): Promise<string> {
  const orgId = await fixture.company();
  await admin(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode, status)
     values ($1, $2, $3, 'main_contractor', 'user', 'active')`,
    [fixture.tenantId, projectId, orgId],
  );
  return orgId;
}

/** An employer without a login, whose people a main contractor holds. */
async function recordOnlyOn(projectId: string): Promise<string> {
  const orgId = await fixture.company({
    partyType: 'domestic_subcontractor',
    accessMode: 'record_only',
  });
  await admin(
    `insert into participants (tenant_id, project_id, organisation_id, party_type, access_mode, status)
     values ($1, $2, $3, 'domestic_subcontractor', 'record_only', 'active')`,
    [fixture.tenantId, projectId, orgId],
  );
  return orgId;
}

async function deploy(
  projectId: string,
  holder: string,
  count: number,
  employer = holder,
): Promise<string[]> {
  const ids: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const holding = { tenantId: fixture.tenantId, ownerOrgId: holder, employerOrgId: employer };
    const [worker] = await fixture.admin
      .insert(workers)
      .values({ ...holding, fullName: 'Test Person' })
      .returning({ id: workers.id });
    const workerId = worker?.id ?? '';
    await fixture.admin.insert(projectPeople).values({
      ...holding,
      projectId,
      workerId,
      tradeId: trade,
      fromDate: '2026-01-05',
      status: 'active',
    });
    ids.push(workerId);
  }
  return ids;
}

/** One verified hand-typed swipe, written past the API: the guard under test is the counting. */
async function swiped(
  projectId: string,
  holder: string,
  workerId: string,
  direction: 'in' | 'out',
  at: string,
  receivedAt = at,
): Promise<void> {
  const client = await fixture.postgres.adminPool.connect();
  try {
    await client.query('begin');
    await client.query(`set local session_replication_role = replica`);
    await client.query(
      `insert into attendance_event (id, tenant_id, project_id, worker_ref, worker_id,
         holder_org_id, employer_org_id, direction, verification_method, device_time, received_at,
         skew_seconds, verification, entry_reason, entered_by)
       values (pm_grants.attendance_event_id($6), $1, $2, $4::text, $4::uuid, $3, $3, $5, 'manual', $6, $7,
         0, 'verified', 'FORGOT_TO_SWIPE', $4::uuid)`,
      [fixture.tenantId, projectId, holder, workerId, direction, at, receivedAt],
    );
    await client.query('commit');
  } finally {
    client.release();
  }
}

interface Row extends Record<string, unknown> {
  row_kind: string;
  organisation_id: string | null;
  on_site: number | null;
  present_today: number | null;
}

/** The counting at a chosen instant, which only a superuser may call. */
async function countsAt(projectId: string, asOf: string): Promise<Row[]> {
  const client = await fixture.postgres.adminPool.connect();
  try {
    await client.query('begin');
    await client.query(
      `select set_config('app.tenant_id', $1, true), set_config('app.project_id', $2, true)`,
      [fixture.tenantId, projectId],
    );
    await client.query('set local role pm_roster_definer');
    const { rows } = await client.query<Row>(
      'select * from attendance_presence_counts_at($1) order by row_kind, organisation_id',
      [asOf],
    );
    await client.query('commit');
    return rows;
  } finally {
    client.release();
  }
}

const line = (rows: Row[], orgId: string | null) => {
  const row = rows.find((each) => each.organisation_id === orgId);
  return row && { onSite: row.on_site, today: row.present_today };
};

const arrive = async (projectId: string, holder: string, ids: string[], at: string) => {
  for (const id of ids) await swiped(projectId, holder, id, 'in', at);
};

describe('presence counts by company', () => {
  it('gives a number only from five up, and null rather than zero', async () => {
    const projectId = await newProject();
    const [big, small] = [await companyOn(projectId), await companyOn(projectId)];
    const ofBig = await deploy(projectId, big, 7);
    const ofSmall = await deploy(projectId, small, 6);
    await arrive(projectId, big, ofBig, '2027-01-10T07:00:00+04:00');
    await arrive(projectId, small, ofSmall.slice(0, 4), '2027-01-10T07:00:00+04:00');

    const rows = await countsAt(projectId, '2027-01-10T08:00:00+04:00');

    expect(line(rows, big)).toEqual({ onSite: 7, today: 7 });
    expect(line(rows, small)).toEqual({ onSite: null, today: null });
    expect(line(await countsAt(projectId, '2027-01-11T08:00:00+04:00'), big)).toEqual({
      onSite: null,
      today: null,
    });
  });

  it('keeps a night shift inside past midnight, and starts the day again in Dubai', async () => {
    const projectId = await newProject();
    const orgId = await companyOn(projectId);
    const ids = await deploy(projectId, orgId, 5);
    await arrive(projectId, orgId, ids, '2027-01-10T22:00:00+04:00');

    expect(line(await countsAt(projectId, '2027-01-10T23:45:00+04:00'), orgId)).toEqual({
      onSite: 5,
      today: 5,
    });
    // Midnight in Dubai is 20:00 UTC: a new day nobody has arrived on yet.
    expect(line(await countsAt(projectId, '2027-01-10T20:00:00Z'), orgId)).toEqual({
      onSite: 5,
      today: null,
    });
    // Sixteen hours after arriving, the shift is over for the count.
    expect(line(await countsAt(projectId, '2027-01-11T14:15:00+04:00'), orgId)).toEqual({
      onSite: null,
      today: null,
    });
  });

  it('does not count what had not arrived at that instant, nor those who left', async () => {
    const projectId = await newProject();
    const orgId = await companyOn(projectId);
    const ids = await deploy(projectId, orgId, 6);
    await arrive(projectId, orgId, ids.slice(0, 5), '2027-01-10T07:00:00+04:00');
    await swiped(
      projectId,
      orgId,
      ids[5] ?? '',
      'in',
      '2027-01-10T07:00:00+04:00',
      '2027-01-10T08:05:00+04:00',
    );

    expect(line(await countsAt(projectId, '2027-01-10T08:00:00+04:00'), orgId)).toEqual({
      onSite: 5,
      today: 5,
    });

    await swiped(projectId, orgId, ids[0] ?? '', 'out', '2027-01-10T12:00:00+04:00');

    expect(line(await countsAt(projectId, '2027-01-10T13:00:00+04:00'), orgId)).toEqual({
      onSite: 5,
      today: 6,
    });
  });

  it('hides a number a holder could subtract its own part from', async () => {
    const projectId = await newProject();
    const [main, other] = [await companyOn(projectId), await companyOn(projectId)];
    const sub = await recordOnlyOn(projectId);
    const ofMain = await deploy(projectId, main, 6, sub);
    const ofOther = await deploy(projectId, other, 5, sub);
    await arrive(projectId, main, ofMain, '2027-01-10T07:00:00+04:00');
    await arrive(projectId, other, ofOther.slice(0, 2), '2027-01-10T07:00:00+04:00');

    // Eight present, of which the larger holder knows six: the other two stay hidden.
    expect(line(await countsAt(projectId, '2027-01-10T08:00:00+04:00'), sub)).toEqual({
      onSite: null,
      today: null,
    });
  });

  it('hides a number from a second holder who has nobody present', async () => {
    const projectId = await newProject();
    const [main, other] = [await companyOn(projectId), await companyOn(projectId)];
    const sub = await recordOnlyOn(projectId);
    const ofMain = await deploy(projectId, main, 6, sub);
    await deploy(projectId, other, 5, sub);
    await arrive(projectId, main, ofMain, '2027-01-10T07:00:00+04:00');

    expect(line(await countsAt(projectId, '2027-01-10T08:00:00+04:00'), sub)).toEqual({
      onSite: null,
      today: null,
    });
  });

  it('keeps a removed employer’s people out of the other employers’ line', async () => {
    const projectId = await newProject();
    const orgId = await companyOn(projectId);
    // Two employers too small for lines of their own, so there is a line for the others.
    const first = await deploy(projectId, orgId, 4, await recordOnlyOn(projectId));
    const second = await deploy(projectId, orgId, 4, await recordOnlyOn(projectId));
    const gone = await recordOnlyOn(projectId);
    const theirs = await deploy(projectId, orgId, 6, gone);
    await arrive(projectId, orgId, [...first, ...second, ...theirs], '2027-01-10T07:00:00+04:00');
    await admin(
      `update participants set status = 'removed' where project_id = $1 and organisation_id = $2`,
      [projectId, gone],
    );

    const rows = await countsAt(projectId, '2027-01-10T08:00:00+04:00');
    expect(line(rows, null)).toEqual({ onSite: 8, today: 8 });
  });

  it('leaves out the people of an employer that was removed from the project', async () => {
    const projectId = await newProject();
    const orgId = await companyOn(projectId);
    const gone = await recordOnlyOn(projectId);
    const ids = await deploy(projectId, orgId, 6, gone);
    await arrive(projectId, orgId, ids, '2027-01-10T07:00:00+04:00');
    await fixture.postgres.adminPool.query(
      `update participants set status = 'removed' where project_id = $1 and organisation_id = $2`,
      [projectId, gone],
    );

    expect(await countsAt(projectId, '2027-01-10T08:00:00+04:00')).toEqual([]);
  });

  const AT = '2027-01-10T08:00:00+04:00';
  const SEVEN = '2027-01-10T07:00:00+04:00';

  it.each([
    ['offboarded', "update worker set status = 'offboarded' where id = $1"],
    ['only planned', "update project_person set status = 'planned' where worker_id = $1"],
    ['gone', "update project_person set to_date = '2026-01-31' where worker_id = $1"],
  ])('does not count somebody who is %s', async (_name, change) => {
    const projectId = await newProject();
    const orgId = await companyOn(projectId);
    const ids = await deploy(projectId, orgId, 6);
    await arrive(projectId, orgId, ids, SEVEN);
    await admin(change, [ids[0]]);

    expect(line(await countsAt(projectId, AT), orgId)).toEqual({ onSite: 5, today: 5 });
  });

  /** Writes past the guards of the entry flow: what is under test is the counting. */
  const asReplica = async (text: string, values: unknown[]) => {
    const client = await fixture.postgres.adminPool.connect();
    try {
      await client.query('begin');
      await client.query(`set local session_replication_role = replica`);
      const result = await client.query<{ id: string }>(text, values);
      await client.query('commit');
      return result.rows;
    } finally {
      client.release();
    }
  };

  const confirm = (projectId: string, eventId: string | undefined, at: string) =>
    asReplica(
      `insert into attendance_event_decision (id, tenant_id, project_id, event_id, decision,
         decided_by, decided_at)
       values (gen_random_uuid(), $1, $2, $3, 'confirmed', gen_random_uuid(), $4)`,
      [fixture.tenantId, projectId, eventId, at],
    );

  /** An arrival waiting for a decision, confirmed at `decidedAt`. */
  const waiting = async (projectId: string, workerId: string, decidedAt: string) => {
    const rows = await asReplica(
      `update attendance_event set verification = 'unverified',
         unverified_reason = 'MANUAL_PENDING_COSIGN'
       where project_id = $1 and worker_id = $2 returning id`,
      [projectId, workerId],
    );
    await confirm(projectId, rows[0]?.id, decidedAt);
  };

  it('counts a confirmation from the instant it was given, not before', async () => {
    const projectId = await newProject();
    const orgId = await companyOn(projectId);
    const ids = await deploy(projectId, orgId, 5);
    await arrive(projectId, orgId, ids, SEVEN);
    await waiting(projectId, ids[0] ?? '', '2027-01-10T08:10:00+04:00');

    expect(line(await countsAt(projectId, AT), orgId)).toEqual({ onSite: null, today: null });
    expect(line(await countsAt(projectId, '2027-01-10T08:15:00+04:00'), orgId)).toEqual({
      onSite: 5,
      today: 5,
    });
  });

  it('stops counting a swipe that a confirmed correction replaced', async () => {
    const projectId = await newProject();
    const orgId = await companyOn(projectId);
    const ids = await deploy(projectId, orgId, 5);
    await arrive(projectId, orgId, ids, SEVEN);
    const moved = ids[0] ?? '';
    // The arrival was really the day before.
    await swiped(projectId, orgId, moved, 'in', '2027-01-09T07:00:00+04:00', SEVEN);
    const { rows } = await admin<{ id: string }>(
      `select id from attendance_event where project_id = $1 and worker_id = $2 order by device_time`,
      [projectId, moved],
    );
    await asReplica(
      `update attendance_event set corrects_event_id = $1, entry_reason = 'WRONG_RECORD'
       where id = $2`,
      [rows[1]?.id, rows[0]?.id],
    );
    await confirm(projectId, rows[0]?.id, SEVEN);

    expect(line(await countsAt(projectId, AT), orgId)).toEqual({ onSite: null, today: null });
  });

  it('has no line for the others where their deployment may not be published', async () => {
    const projectId = await newProject();
    const orgId = await companyOn(projectId);
    await deploy(projectId, orgId, 7);
    const ids = await deploy(projectId, orgId, 2, await recordOnlyOn(projectId));
    await arrive(projectId, orgId, ids, SEVEN);

    const rows = await countsAt(projectId, AT);

    expect(rows.map((row) => row.row_kind)).toEqual(['company']);
  });

  it('lets the application read the last quarter hour only, and choose no instant', async () => {
    const projectId = await newProject();
    const { database, tenantId } = fixture;
    const inScope = <T>(text: Parameters<typeof sql.raw>[0]) =>
      database.withScope({ tenantId, projectId }, async (tx) => {
        const result = await tx.execute(sql.raw(text));
        return result.rows as T;
      });

    const rows = await inScope<{ as_of: Date }[]>('select * from attendance_presence_counts()');
    const asOf = new Date(rows[0]?.as_of ?? 0);

    expect(asOf.getTime() % 900_000).toBe(0);
    expect(Date.now() - asOf.getTime()).toBeLessThan(900_000 + 60_000);
    await expect(
      inScope('select * from attendance_presence_counts_at(now())'),
    ).rejects.toMatchObject({ cause: { code: '42501' } });
  });
});
