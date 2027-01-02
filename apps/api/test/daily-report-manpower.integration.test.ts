import { randomUUID } from 'node:crypto';
import { dsrSchema, type Dsr } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type ReportWorld, startReportWorld } from './support/daily-report-world.js';
import { PROJECT_A1, TENANT_A } from './support/project-structure-fixture.js';

// The manpower of a report is that of its day, whenever it is sent: the roster as it stood and the
// attendance events of the day, under the small-count rule (RULINGS section 14).

let w: ReportWorld;

const DAY = 86_400_000;
const siteDay = (offset: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(Date.now() + offset * DAY);
const YESTERDAY = siteDay(-1);

beforeAll(async () => {
  w = await startReportWorld();
});

afterAll(async () => {
  await w.stop();
});

/**
 * Six masons of the main contractor on the roster, each with a confirmed entry typed at 08:00 on
 * `day`; one has left the project since. The roster's and the gate's own rules are tested where
 * they live, so the rows go in as they would stand.
 */
async function masonsOnSite(day: string): Promise<void> {
  const client = await w.f.db.postgres.adminPool.connect();
  const at = new Date(`${day}T04:00:00Z`);
  try {
    await client.query('set session_replication_role = replica');
    const { rows } = await client.query<{ id: string }>(
      `select id from trade where code = 'mason'`,
    );
    for (let n = 0; n < 6; n += 1) {
      const workerId = randomUUID();
      const time = at.getTime() + n;
      const hex = time.toString(16).padStart(12, '0');
      const eventId = `${hex.slice(0, 8)}-${hex.slice(8)}-7000-8000-${String(n).padStart(12, '0')}`;
      await client.query(
        `insert into worker (tenant_id, id, owner_org_id, employer_org_id, full_name, status)
         values ($1, $2, $3, $3, 'Worker', $4)`,
        [TENANT_A, workerId, w.engineer.orgId, n === 0 ? 'offboarded' : 'active'],
      );
      await client.query(
        `insert into project_person (tenant_id, project_id, id, owner_org_id, employer_org_id,
           worker_id, trade_id, from_date, to_date, status)
         values ($1, $2, gen_random_uuid(), $3, $3, $4, $5, $6, $7, $8)`,
        [
          TENANT_A,
          PROJECT_A1,
          w.engineer.orgId,
          workerId,
          rows[0]?.id,
          siteDay(-30),
          n === 0 ? day : null,
          n === 0 ? 'ended' : 'active',
        ],
      );
      await client.query(
        `insert into attendance_event (id, tenant_id, project_id, worker_ref, worker_id,
           holder_org_id, employer_org_id, direction, verification_method, device_time,
           received_at, skew_seconds, verification, unverified_reason, entry_reason, entered_by)
         values ($1, $2, $3, $4::uuid::text, $4::uuid, $5::uuid, $5::uuid, 'in', 'manual', $6, $6, 0, 'unverified',
           'MANUAL_PENDING_COSIGN', 'DEVICE_UNAVAILABLE', $7)`,
        [
          eventId,
          TENANT_A,
          PROJECT_A1,
          workerId,
          w.engineer.orgId,
          new Date(time),
          w.manager.userId,
        ],
      );
      await client.query(
        `insert into attendance_event_decision (id, tenant_id, project_id, event_id, decision,
           decided_by)
         values (gen_random_uuid(), $1, $2, $3, 'confirmed', $4)`,
        [TENANT_A, PROJECT_A1, eventId, w.engineer.userId],
      );
    }
    await client.query('set session_replication_role = origin');
  } finally {
    client.release();
  }
}

const dsr = (response: { statusCode: number; body: string; json: () => unknown }): Dsr => {
  expect(response.statusCode, response.body).toBeLessThan(300);
  return dsrSchema.parse(response.json());
};

/** Yesterday's report, with a line, its status and typed weather. */
async function yesterdays(): Promise<Dsr> {
  w.as(w.engineer);
  const opened = dsr(await w.call('PUT', `/daily-reports/by-key/${YESTERDAY}`, {}));
  const [section] = opened.sections;
  if (section === undefined) throw new Error('No section.');
  if (section.workLines.length === 0) {
    dsr(
      await w.call('POST', `/dsr-sections/${section.id}/work-lines`, {
        locationId: w.f.towerA,
        workTypeText: 'Blockwork',
        description: 'Level 5 partitions',
      }),
    );
  }
  const current = dsr(await w.call('GET', `/daily-reports/${opened.id}`));
  const stated = dsr(
    await w.call(
      'PATCH',
      `/daily-reports/${opened.id}`,
      { siteStatus: 'working', typedManpower: [{ tradeCode: 'mason', headcount: 2 }] },
      current.rowVersion,
    ),
  );
  return dsr(
    await w.call('PUT', `/daily-reports/${stated.id}/weather`, {
      typed: {
        minTempC: 22,
        maxTempC: 30,
        maxHumidityPct: null,
        maxWindKmh: null,
        rainMm: null,
        events: [],
        reason: 'Seen on site.',
      },
    }),
  );
}

describe('a report sent the next morning', () => {
  it('counts who was on site that day, not the typed numbers and not today', async () => {
    await masonsOnSite(YESTERDAY);
    const ready = await yesterdays();

    const sent = dsr(
      await w.call('POST', `/daily-reports/${ready.id}/submit`, undefined, ready.rowVersion),
    );

    expect(sent).toMatchObject({ manpowerSource: 'attendance', manpowerIncomplete: false });
    expect(sent.manpower).toEqual([
      { organisationId: w.engineer.orgId, tradeCode: 'mason', headcount: 6 },
    ]);
    expect(sent.manpowerCountedAt).not.toBeNull();
    const today = await w.f.db.postgres.adminPool.query(
      `select 1 from dsr_manpower_lines where report_id = $1`,
      [ready.id],
    );
    expect(today.rowCount).toBe(1);
  });
});
